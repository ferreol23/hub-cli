import fs from 'node:fs';
import path from 'node:path';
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
  let dir = path.join(SESSIONS_DIR, `${stamp()}-${slug(title)}`);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(SESSIONS_DIR, `${stamp()}-${slug(title)}-${i}`);
  ensureDir(dir);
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
  writeJson(path.join(dir, 'session.json'), meta);
  const lines = [`# ${meta.title}`, '', `Modèle : ${meta.model || '?'}  `, `Créée : ${meta.created}`, ''];
  for (const m of meta.messages) {
    lines.push(m.role === 'user' ? '## Moi' : `## ${m.model || 'Assistant'}`, '', m.content, '');
  }
  fs.writeFileSync(path.join(dir, 'transcript.md'), lines.join('\n'), 'utf8');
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
