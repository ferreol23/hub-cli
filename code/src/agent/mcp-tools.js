import vm from 'node:vm';

const cut = (s, n = 8000) => (s.length > n ? s.slice(0, n) + `\n… (tronqué, ${s.length - n} caractères de plus)` : s);

// Au lieu d'envoyer le schéma de centaines d'outils MCP à chaque tour (très cher en tokens),
// l'agent cherche, lit la description d'un seul outil, puis l'appelle. Le « code mode » enchaîne plusieurs
// appels dans un script : seuls les console.log reviennent dans la conversation.
export function makeMcpTools(mcp) {
  if (!mcp.names().length) return [];
  const find = async (full) => {
    const tools = await mcp.tools();
    return tools.find((t) => `${t.server}.${t.name}` === full || `${t.server}__${t.name}` === full);
  };
  return [
    {
      name: 'mcp_search',
      risk: 'read',
      description: `Cherche parmi les outils MCP branchés (${mcp.names().join(', ')}). Renvoie « serveur.outil : description ». Cherche toujours ici avant de dire qu'un outil n'existe pas.`,
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'mots-clés, ou vide pour tout lister' }, server: { type: 'string' } } },
      summary: (a) => a.query || '(tout)',
      async run(a) {
        const q = (a.query || '').toLowerCase().split(/\s+/).filter(Boolean);
        const tools = (await mcp.tools({ only: a.server })).filter((t) => q.every((w) => `${t.server} ${t.name} ${t.description}`.toLowerCase().includes(w)));
        const errs = Object.entries(mcp.errors).map(([n, e]) => `⚠ ${n} : ${e}`);
        return cut([...tools.slice(0, 40).map((t) => `${t.server}.${t.name} : ${t.description.slice(0, 160)}`), tools.length > 40 ? `… +${tools.length - 40} autres, précise ta recherche` : '', ...errs].filter(Boolean).join('\n') || 'aucun outil trouvé');
      },
    },
    {
      name: 'mcp_describe',
      risk: 'read',
      description: 'Donne la description complète et le schéma des arguments d\'un outil MCP (nom au format serveur.outil).',
      parameters: { type: 'object', properties: { tool: { type: 'string' } }, required: ['tool'] },
      summary: (a) => a.tool,
      async run(a) {
        const t = await find(a.tool);
        if (!t) throw new Error(`Outil inconnu : ${a.tool}. Utilise mcp_search.`);
        return JSON.stringify({ tool: `${t.server}.${t.name}`, description: t.description, arguments: t.schema }, null, 1);
      },
    },
    {
      name: 'mcp_call',
      risk: 'exec',
      description: 'Appelle un outil MCP (nom au format serveur.outil) avec ses arguments en objet JSON.',
      parameters: { type: 'object', properties: { tool: { type: 'string' }, arguments: { type: 'object' } }, required: ['tool'] },
      summary: (a) => `${a.tool} ${JSON.stringify(a.arguments || {}).slice(0, 80)}`,
      async run(a) {
        const t = await find(a.tool);
        if (!t) throw new Error(`Outil inconnu : ${a.tool}. Utilise mcp_search.`);
        return cut(await mcp.call(t.server, t.name, a.arguments || {}));
      },
    },
    {
      name: 'execute',
      risk: 'exec',
      description:
        'Code mode : exécute du JavaScript asynchrone qui appelle plusieurs outils MCP à la suite, par exemple `const r = await mcp.blender.get_scene_info({}); console.log(r)`. ' +
        'Seuls les console.log et la valeur retournée te reviennent : utilise-le dès qu\'il faut enchaîner plusieurs appels ou trier un gros résultat, ça économise du contexte. ' +
        'Pas de require, de fetch ni de fichiers ici : uniquement `mcp.<serveur>.<outil>(args)`, JSON, Math, Date.',
      parameters: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
      summary: (a) => (a.code || '').replace(/\s+/g, ' ').slice(0, 100),
      async run(a) {
        await mcp.tools();
        const logs = [];
        const fmt = (x) => (typeof x === 'string' ? x : JSON.stringify(x, null, 1));
        const sandbox = { mcp: mcp.proxy(), console: { log: (...x) => logs.push(x.map(fmt).join(' ')), error: (...x) => logs.push('[erreur] ' + x.map(fmt).join(' ')) }, JSON, Math, Date, Promise, setTimeout };
        const ctx = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
        let value;
        try {
          const run = new vm.Script(`(async () => {\n${a.code}\n})()`, { filename: 'code-mode.js' }).runInContext(ctx, { timeout: 5000 });
          value = await Promise.race([run, new Promise((_, rej) => setTimeout(() => rej(new Error('code mode arrêté après 120 s')), 120000))]);
        } catch (e) {
          logs.push(`[erreur] ${e.message}`);
        }
        if (value !== undefined) logs.push('→ ' + fmt(value));
        return cut(logs.join('\n') || '(aucune sortie : utilise console.log ou return)');
      },
    },
  ];
}
