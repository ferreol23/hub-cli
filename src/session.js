import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SESSIONS_DIR, ensureDir, readJson, writeJson, slug } from './util.js';

const BRAIN = 'C:/brain';

const CLAUDE_MD = `# Session hub-cli : lis le Brain avant d'agir

@${BRAIN}/AGENTS.md

Au tout premier message de la conversation, lis \`${BRAIN}/AGENTS.md\`, puis le \`ABOUT.md\` du projet concerné.
Si le message contient « Voici la conversation jusqu'ici », la conversation est déjà commencée : ne relis rien, réponds directement.
Jamais de clé ni de mot de passe dans un fichier.
`;

const AGENTS_MD = `# Session hub-cli : lis le Brain avant d'agir

Au tout premier message de la conversation, lis \`${BRAIN}/AGENTS.md\`, puis le \`ABOUT.md\` du projet concerné.
Si le message contient « Voici la conversation jusqu'ici », la conversation est déjà commencée : ne relis rien, réponds directement.
Jamais de clé ni de mot de passe dans un fichier.
`;

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function createSession({ title = 'session', model } = {}) {
  ensureDir(SESSIONS_DIR);
  const base = path.join(SESSIONS_DIR, `${stamp()}-${slug(title)}`);
  let dir = base;
  for (let i = 2; ; i++) {
    try { fs.mkdirSync(dir); break; }
    catch (err) { if (err.code !== 'EEXIST') throw err; dir = `${base}-${i}`; }
  }
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), CLAUDE_MD, 'utf8');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), AGENTS_MD, 'utf8');
  const meta = { title, model, created: new Date().toISOString(), messages: [] };
  writeJson(path.join(dir, 'session.json'), meta);
  return { dir, meta };
}

export function loadSession(dir) {
  return { dir, meta: readJson(path.join(dir, 'session.json'), null) };
}

export function saveSession(session) {
  const { dir, meta } = session;
  meta.updated = new Date().toISOString();
  const save = (name, text) => {
    const dest = path.join(dir, name);
    const tmp = `${dest}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, text, 'utf8');
      fs.renameSync(tmp, dest);
    } finally { fs.rmSync(tmp, { force: true }); }
  };
  save('session.json', JSON.stringify(meta, null, 2));
  const lines = [`# ${meta.title}`, '', `Modèle : ${meta.model || '?'}  `, `Créée : ${meta.created}`, ''];
  for (const m of meta.messages) {
    lines.push(m.role === 'user' ? '## Moi' : `## ${m.model || 'Assistant'}`, '', m.content, '');
  }
  save('transcript.md', lines.join('\n'));
}

// Local HH:MM of a recorded message; older sessions have no time and show none.
export function clockOf(at) {
  const date = at ? new Date(at) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export const workLabel = (ms) => `Travail : ${(ms / 1000).toFixed(1).replace('.', ',')} s`;

// Compaction may replace the request with a user-role summary. Only restore
// the original message objects; never mistake that summary for the question.
export function restoreChatMessages(result, expandedHistory, originalHistory, question) {
  const originals = new Map(expandedHistory.map((message, i) => [message, originalHistory[i]]));
  return result.messages.map((message) =>
    message === result.requestMessage ? question : originals.get(message) || message);
}

// One line per message: "❯ 10:31 · question", "● 10:31 · réponse", "◆ évènement",
// then "Travail : 5,9 s" when the answer's duration was recorded.
export function replaySession(meta) {
  const messages = meta.messages || [];
  const byIndex = new Map();
  for (const event of meta.events || []) {
    const index = Math.min(messages.length, event.after);
    if (!byIndex.has(index)) byIndex.set(index, []);
    byIndex.get(index).push(`◆ ${event.text}`);
  }
  const lines = [];
  for (let i = 0; i <= messages.length; i++) {
    lines.push(...(byIndex.get(i) || []));
    const message = messages[i];
    if (!message || (message.role === 'assistant' && !message.content)) continue;
    const time = message.role === 'tool' ? '' : clockOf(message.at);
    lines.push(`${message.role === 'user' ? '❯' : message.role === 'tool' ? '└' : '●'} ${time ? `${time} · ` : ''}${message.content || ''}`);
    if (message.role === 'assistant' && Number.isFinite(message.ms)) lines.push(workLabel(message.ms));
  }
  return lines.join('\n');
}

export function sortSessions(sessions) {
  return [...sessions].sort((a, b) => {
    const updatedA = Date.parse(a.meta.updated || a.meta.created || '') || 0;
    const updatedB = Date.parse(b.meta.updated || b.meta.created || '') || 0;
    return updatedB - updatedA || b.name.localeCompare(a.name);
  });
}

export function listSessions() {
  if (!fs.existsSync(SESSIONS_DIR)) return [];
  const sessions = fs
    .readdirSync(SESSIONS_DIR)
    .map((name) => {
      const dir = path.join(SESSIONS_DIR, name);
      const meta = readJson(path.join(dir, 'session.json'), null);
      return meta ? { name, dir, meta } : null;
    })
    .filter(Boolean);
  return sortSessions(sessions);
}

// Dossier vide pour les questions rapides : l'agent ne lit pas le Brain
export function scratchDir() {
  return ensureDir(path.join(SESSIONS_DIR, '_scratch'));
}
