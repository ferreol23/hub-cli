import { makeTools } from '../agent/tools.js';
import { loadMcp } from '../mcp/config.js';

// Palette d'outils du chat : « @ » ouvre les outils natifs et les serveurs MCP
// déjà déclarés dans le registre local (%APPDATA%\hub-cli\mcp.json).
//
// Trois règles, valables aussi pour un nom d'outil inconnu :
//   1. sans arguments, on affiche le résumé des paramètres et on n'exécute rien ;
//   2. en lecture seule, aucun outil MCP ni outil natif d'écriture ne part ;
//   3. un appel MCP demande toujours confirmation, même si l'outil n'est pas trouvé.
//
// Rien ici n'active, n'installe ni n'enregistre un serveur : on lit le registre
// existant, on se connecte à la demande, et on referme la connexion ouverte.

const MAX_OUT = 12000;
const EXEC_RISK = new Set(['write', 'exec']);
const TYPES = { string: 'texte', integer: 'entier', number: 'nombre', boolean: 'booléen', array: 'liste', object: 'objet' };
const INVALID = Symbol('arguments invalides');

const cut = (s, n = MAX_OUT) => (s.length > n ? `${s.slice(0, n)}\n… (tronqué, ${s.length - n} caractères de plus)` : s);

function activeServers(registry) {
  return Object.entries(registry?.servers || {})
    .filter(([, server]) => server && !server.disabled)
    .map(([name]) => name)
    .sort((a, b) => a.localeCompare(b));
}

// « @lire {…} », « @blender », « @blender/get_scene_info {…} »
function parseEntry(text) {
  const raw = String(text ?? '').trim();
  if (!raw.startsWith('@')) return null;
  const match = /^@([^\s{]+)([\s\S]*)$/.exec(raw);
  if (!match) return null;
  const [, token, rest] = match;
  const slash = token.indexOf('/');
  const server = slash === -1 ? token : token.slice(0, slash);
  if (!server) return null;
  return { server, tool: slash === -1 ? '' : token.slice(slash + 1), args: parseArgs(rest) };
}

function parseArgs(rest) {
  const text = rest.trim();
  if (!text) return undefined;
  if (!text.startsWith('{')) return INVALID;
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // JSON incomplet ou suivi de texte libre : traité comme invalide.
  }
  return INVALID;
}

function sample(prop = {}) {
  if (prop.type === 'integer' || prop.type === 'number') return 0;
  if (prop.type === 'boolean') return false;
  if (prop.type === 'array') return [];
  if (prop.type === 'object') return {};
  return '…';
}

function exampleArgs(schema) {
  const props = schema?.properties || {};
  const keys = schema?.required?.length ? schema.required : Object.keys(props).slice(0, 1);
  const args = {};
  for (const key of keys) if (props[key]) args[key] = sample(props[key]);
  return JSON.stringify(args);
}

function paramsBlock(schema) {
  const props = schema?.properties || {};
  const required = new Set(schema?.required || []);
  const names = Object.keys(props);
  if (!names.length) return ['  (aucun paramètre)'];
  return names.map((name) => {
    const prop = props[name] || {};
    const kind = TYPES[prop.type] || prop.type || 'valeur';
    const note = (prop.description || '').replace(/\s+/g, ' ').trim();
    return `  ${name} (${kind}${required.has(name) ? ', requis' : ', facultatif'})${note ? ' : ' + note : ''}`;
  });
}

function summary(name, description, schema, hint) {
  return [
    `@${name}${description ? ' — ' + description : ''}`,
    'Paramètres :',
    ...paramsBlock(schema),
    `Exemple : @${name} ${exampleArgs(schema)}`,
    hint,
  ].filter(Boolean).join('\n');
}

async function askConfirm(confirm, name, detail) {
  if (typeof confirm !== 'function') return false;
  try {
    return Boolean(await confirm(name, detail));
  } catch {
    return false;
  }
}

async function runNative(tool, parsed, { confirm, readonly }) {
  const name = tool.name;
  const risk = tool.risk || 'read';
  if (parsed.args === undefined) {
    return { handled: true, output: summary(name, tool.description, tool.parameters, 'Aucune exécution : ajoute les arguments JSON.') };
  }
  if (parsed.args === INVALID) {
    return { handled: true, output: summary(name, tool.description, tool.parameters, 'Arguments JSON invalides : rien n’a été exécuté.') };
  }
  const detail = typeof tool.summary === 'function' ? String(tool.summary(parsed.args)) : name;
  if (EXEC_RISK.has(risk)) {
    if (readonly) return { handled: true, output: `Refusé : @${name} écrit ou lance une commande, et la session est en lecture seule.` };
    if (!(await askConfirm(confirm, name, detail))) return { handled: true, output: `Refusé : @${name} n’a pas été confirmé (${detail}).` };
  }
  try {
    return { handled: true, output: cut(String(await tool.run(parsed.args))) };
  } catch (e) {
    return { handled: true, output: `Erreur : ${e.message}` };
  }
}

function unknown(manager, server, tool, tools) {
  const error = manager?.errors?.[server];
  const names = tools.map((item) => item.name);
  return [
    `Outil inconnu : ${server}/${tool}.`,
    names.length ? `Outils de ${server} : ${names.slice(0, 20).join(', ')}${names.length > 20 ? ` … +${names.length - 20}` : ''}` : '',
    error ? `⚠ ${server} : ${error}` : '',
  ].filter(Boolean).join('\n');
}

async function listServer(manager, server) {
  const tools = await manager.tools({ only: server });
  const error = manager?.errors?.[server];
  if (!tools.length) {
    return error ? `@${server} — connexion impossible : ${error}` : `@${server} — aucun outil annoncé.`;
  }
  const shown = tools.slice(0, 40);
  return [
    `@${server} — ${tools.length} outil${tools.length > 1 ? 's' : ''}`,
    ...shown.map((item) => `  ${item.name} : ${(item.description || '').slice(0, 160) || '(sans description)'}`),
    tools.length > shown.length ? `  … +${tools.length - shown.length} autres` : '',
    `Appelle : @${server}/${tools[0].name} ${exampleArgs(tools[0].schema)}`,
  ].filter(Boolean).join('\n');
}

async function mcpSummary(manager, server, toolName, hint) {
  const tools = await manager.tools({ only: server });
  const tool = tools.find((item) => item.name === toolName);
  if (!tool) return unknown(manager, server, toolName, tools);
  return summary(`${server}/${tool.name}`, tool.description, tool.schema, hint);
}

async function resolveManager(registry, provided) {
  if (provided) return typeof provided === 'function' ? provided(registry) : provided;
  const { McpManager } = await import('../mcp/manager.js');
  return new McpManager(registry);
}

async function runMcp(parsed, { confirm, readonly, registry, mcp }) {
  const server = parsed.server;
  const manager = await resolveManager(registry, mcp);
  const owned = !mcp || typeof mcp === 'function';
  try {
    // @serveur : lister est une lecture, autorisée même en lecture seule.
    if (!parsed.tool) return { handled: true, output: await listServer(manager, server) };

    if (parsed.args === INVALID) {
      return { handled: true, output: await mcpSummary(manager, server, parsed.tool, 'Arguments JSON invalides : rien n’a été exécuté.') };
    }
    if (parsed.args === undefined) {
      return { handled: true, output: await mcpSummary(manager, server, parsed.tool, 'Aucune exécution : ajoute les arguments JSON.') };
    }

    // Les deux gardes passent avant la découverte : un outil inconnu ne peut
    // contourner ni la lecture seule ni la confirmation.
    if (readonly) {
      return { handled: true, output: `Refusé : la session est en lecture seule, et un outil MCP peut agir sur le système.` };
    }
    const detail = `${server}/${parsed.tool} ${JSON.stringify(parsed.args).slice(0, 120)}`;
    if (!(await askConfirm(confirm, `${server}/${parsed.tool}`, detail))) {
      return { handled: true, output: `Refusé : ${server}/${parsed.tool} n’a pas été confirmé.` };
    }

    const tools = await manager.tools({ only: server });
    const tool = tools.find((item) => item.name === parsed.tool);
    if (!tool) return { handled: true, output: unknown(manager, server, parsed.tool, tools) };
    return { handled: true, output: cut(String(await manager.call(server, tool.name, parsed.args))) };
  } catch (e) {
    return { handled: true, output: `Erreur MCP : ${e.message}` };
  } finally {
    if (owned) {
      try {
        await manager.closeAll?.();
      } catch {
        // La connexion est peut-être déjà perdue : rien à signaler.
      }
    }
  }
}

// Liste pour la complétion : synchrone, sans connexion ni appel réseau.
export function toolEntries(cwd, options = {}) {
  const tools = options.tools || makeTools(cwd || process.cwd());
  const registry = options.registry || loadMcp();
  const entries = tools.map((tool) => ({
    name: `@${tool.name}`,
    description: tool.description,
    kind: 'tool',
    risk: tool.risk || 'read',
  }));
  for (const name of activeServers(registry)) {
    entries.push({
      name: `@${name}`,
      description: `Serveur MCP — tape @${name} pour lister ses outils à la demande.`,
      kind: 'server',
      risk: 'exec',
    });
  }
  return entries;
}

// Exécute une entrée « @… » du chat. handled: false laisse la main aux @fichiers.
export async function runToolEntry(text, cwd, options = {}) {
  const parsed = parseEntry(text);
  if (!parsed) return { handled: false, output: '' };

  const tools = options.tools || makeTools(cwd || process.cwd());
  if (!parsed.tool) {
    const native = tools.find((tool) => tool.name === parsed.server);
    if (native) return runNative(native, parsed, options);
  }

  const registry = options.registry || loadMcp();
  if (!activeServers(registry).includes(parsed.server)) return { handled: false, output: '' };
  return runMcp(parsed, { ...options, registry });
}
