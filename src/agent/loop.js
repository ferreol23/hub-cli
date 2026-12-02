import { makeTools } from './tools.js';
import { makeMcpTools } from './mcp-tools.js';
import { McpManager } from '../mcp/manager.js';
import { color, stripAnsi } from '../util.js';
import { glyph } from '../ui/layout.js';
import { renderMarkdown } from '../ui/markdown.js';

const size = (msgs) => msgs.reduce((n, m) => n + (m.content?.length || 0) + JSON.stringify(m.toolCalls || '').length, 0);

// Économie de tokens 1 : les vieux résultats d'outils sont raccourcis (le modèle a déjà agi dessus)
function trimOldResults(msgs, keep = 10, max = 1200) {
  return msgs.map((m, i) => (m.role === 'tool' && i < msgs.length - keep && m.content.length > max ? { ...m, content: m.content.slice(0, max) + `\n[… ${m.content.length - max} caractères retirés pour économiser du contexte]` } : m));
}

// Économie de tokens 2 : au-delà d'un seuil, l'ancien échange est résumé par le modèle lui-même
async function compact(provider, model, msgs, log) {
  const head = msgs[0];
  const tail = msgs.slice(-8);
  const middle = msgs.slice(1, -8);
  if (middle.length < 4) return msgs;
  const transcript = middle.map((m) => (m.role === 'tool' ? `[résultat ${m.name}] ${m.content.slice(0, 400)}` : `[${m.role}] ${m.content || ''} ${(m.toolCalls || []).map((t) => `${t.name}(${JSON.stringify(t.args).slice(0, 150)})`).join(' ')}`)).join('\n');
  try {
    const r = await provider.chat(model, [{ role: 'user', content: `Résume en 15 lignes maximum ce qu'un agent a fait jusqu'ici : fichiers lus ou modifiés, décisions, erreurs, ce qui reste à faire. Rien d'autre.\n\n${transcript.slice(0, 60000)}` }], { tools: [] });
    log(color.dim(`  contexte compacté : ${middle.length} messages → 1 résumé`));
    return [head, { role: 'user', content: `Résumé du travail déjà fait :\n${r.text}` }, ...tail];
  } catch {
    return msgs;
  }
}

export const AGENT_SYSTEM = (cwd) =>
  `Tu es un agent qui travaille sur le PC de Ferreol (Windows). Dossier de travail : ${cwd}.
Tu as des outils pour lire, chercher, écrire, modifier des fichiers, lancer des commandes et chercher sur le web. Utilise-les au lieu de deviner.
Règles : lis un fichier avant de le modifier ; fais des changements petits et précis ; ne mets jamais de clé, mot de passe ou jeton dans un fichier ;
vérifie ton travail (relis, lance un test) avant de dire que c'est fini. Réponds en français simple et court.
Skills : Ferreol a une bibliothèque d'environ 9 600 skills. Si une tâche pourrait être aidée par un skill, utilise skill_search ; si Ferreol te donne un lien, un zip ou un dépôt de skill, installe-le avec skill_install.`;

// permission : 'ask' (écriture et commandes demandent un oui), 'yolo' (tout est autorisé), 'readonly' (lecture et web seulement)
export async function runAgent({ provider, model, task, cwd, permission = 'ask', confirm, maxSteps = 30, history = [], log = console.log, signal, onUsage, system = '', reasoningEffort }) {
  if (!provider.chat) throw new Error(`${provider.id} ne gère pas encore les outils : utilise anthropic, openai, xai ou openrouter`);
  const mcp = new McpManager();
  const tools = [...makeTools(cwd), ...makeMcpTools(mcp)];
  const byName = new Map(tools.map((t) => [t.name, t]));
  const requestMessage = { role: 'user', content: task };
  let msgs = [...history, requestMessage];
  let finalText = '';

  try {
    return await loop();
  } finally {
    await mcp.closeAll();
  }

  async function loop() {
  for (let step = 1; step <= maxSteps; step++) {
    signal?.throwIfAborted();
    msgs = trimOldResults(msgs);
    if (size(msgs) > 120000) msgs = await compact(provider, model, msgs, log);
    const available = permission === 'readonly' ? tools.filter((t) => !['write', 'exec'].includes(t.risk)) : tools;
    const reply = await provider.chat(model, msgs, { tools: available, system: [AGENT_SYSTEM(cwd), system].filter(Boolean).join('\n\n'), signal, reasoningEffort });
    onUsage?.(reply.usage);
    msgs.push({ role: 'assistant', content: reply.text, toolCalls: reply.toolCalls });
    if (reply.text) log(renderMarkdown(reply.text, { bullet: true }));
    if (!reply.toolCalls.length) {
      finalText = reply.text;
      break;
    }
    for (const call of reply.toolCalls) {
      signal?.throwIfAborted();
      const tool = byName.get(call.name);
      let result;
      if (!tool) result = `Erreur : l'outil « ${call.name} » n'existe pas. Outils : ${[...byName.keys()].join(', ')}`;
      else {
        const g = glyph();
        log(`${color.accent(g.dot)} ${color.bold(color.text(call.name))} ${color.muted(stripAnsi(tool.summary(call.args)).slice(0, 110))}`);
        let allowed = true;
        if (tool.risk === 'write' || tool.risk === 'exec') {
          if (permission === 'readonly') {
            allowed = false;
            result = 'Refusé : mode lecture seule (--readonly).';
          } else if (permission === 'ask') {
            allowed = confirm ? await confirm(call.name, tool.summary(call.args)) : false;
            if (!allowed) result = 'Refusé par Ferreol. Propose une autre approche ou demande-lui.';
          }
        }
        if (!allowed) log(`  ${color.err(g.branch + ' refusé')}`);
        else {
          let failed = false;
          try {
            result = await tool.run(call.args);
          } catch (e) {
            result = `Erreur : ${e.message}`;
            failed = true;
          }
          const first = stripAnsi(String(result)).split('\n').find((l) => l.trim()) || '(vide)';
          log(`  ${(failed ? color.err : color.muted)(`${g.branch} ${first.slice(0, 100)}`)}`);
        }
      }
      msgs.push({ role: 'tool', id: call.id, name: call.name, content: String(result) });
    }
    if (step === maxSteps) finalText = `(arrêté après ${maxSteps} étapes)`;
  }
  return { text: finalText, messages: msgs, requestMessage };
  }
}
