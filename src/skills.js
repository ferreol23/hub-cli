import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, IS_WIN, ensureDir, readJson, writeJson, slug } from './util.js';

const HOME = os.homedir();
export const MANAGED_DIR = path.join(DATA_DIR, 'skills');
const OPENCODE_CONFIG = path.join(HOME, '.config', 'opencode', 'opencode.json');

export function parseFrontmatter(text) {
  const m = text.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const km = lines[i].match(/^([A-Za-z0-9_.\/-]+):\s*(.*)$/);
    if (!km) continue;
    const key = km[1];
    let val = km[2].trim();
    const block = /^[>|][+-]?$/.test(val);
    if (block || val === '') {
      const buf = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || (block && lines[i + 1].trim() === ''))) buf.push(lines[++i].trim());
      if (block || buf.length) val = buf.join(' ').trim();
    } else {
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]) && !/^\s+[\w./-]+:\s/.test(lines[i + 1])) val += ' ' + lines[++i].trim();
    }
    meta[key] = val.replace(/^(['"])([\s\S]*)\1$/, '$2');
  }
  return { meta, body: m[2] };
}

function readSkill(file, id, source) {
  try {
    const { meta } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
    return {
      id,
      name: meta.name || id,
      description: (meta.description || '').replace(/\s+/g, ' ').trim(),
      dir: path.dirname(file),
      file,
      source,
    };
  } catch {
    return null;
  }
}

// Un dossier de skills : chaque sous-dossier qui contient SKILL.md est un skill
function scanFlat(root, source) {
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const file = path.join(root, e.name, 'SKILL.md');
    if (fs.existsSync(file)) {
      const s = readSkill(file, e.name, source);
      if (s) out.push(s);
    }
  }
  return out;
}

function findSkillFiles(dir, depth, acc = []) {
  if (depth < 0) return acc;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) findSkillFiles(p, depth - 1, acc);
    else if (e.name === 'SKILL.md') acc.push(p);
  }
  return acc;
}

// Skills apportés par les plugins Claude (hors ~/.claude/skills)
function scanPlugins() {
  const inst = readJson(path.join(HOME, '.claude', 'plugins', 'installed_plugins.json'), { plugins: {} });
  const out = [];
  for (const [plugin, installs] of Object.entries(inst.plugins || {})) {
    for (const i of installs) {
      const root = i.installPath;
      if (!root || !fs.existsSync(root)) continue;
      for (const file of findSkillFiles(root, 6)) {
        const rel = path.relative(root, file);
        const inSkills = rel.split(path.sep)[0] === 'skills';
        const atRoot = rel === 'SKILL.md';
        if (!inSkills && !atRoot) continue;
        let id = path.basename(path.dirname(file));
        if (atRoot) {
          const { meta } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
          id = slug(meta.name || plugin.split('@')[0], 64);
        }
        const s = readSkill(file, id, `plugin:${plugin.split('@')[0]}`);
        if (s) out.push(s);
      }
    }
  }
  return out;
}

// Toutes les sources. L'ordre = priorité (le premier qui a un identifiant le garde),
// comme OpenCode : ses propres dossiers d'abord, ensuite ce qui manque.
export function scanAll() {
  const sources = [
    ...scanFlat(path.join(HOME, '.claude', 'skills'), 'claude'),
    ...scanFlat(path.join(HOME, '.agents', 'skills'), 'agents'),
    ...scanFlat(path.join(HOME, '.codex', 'skills'), 'codex'),
    ...scanPlugins(),
  ];
  const byId = new Map();
  const duplicates = [];
  for (const s of sources) {
    if (byId.has(s.id)) {
      const kept = byId.get(s.id);
      if (path.resolve(kept.dir).toLowerCase() !== path.resolve(s.dir).toLowerCase() && !isSameReal(kept.dir, s.dir)) duplicates.push({ id: s.id, kept: kept.source, skipped: s.source });
      continue;
    }
    byId.set(s.id, s);
  }
  return { skills: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)), duplicates };
}

function isSameReal(a, b) {
  try {
    return fs.realpathSync(a).toLowerCase() === fs.realpathSync(b).toLowerCase();
  } catch {
    return false;
  }
}

export function loadSkillBody(skill) {
  const { body } = parseFrontmatter(fs.readFileSync(skill.file, 'utf8'));
  return body.trim();
}

// Bloc injecté dans le message quand on écrit @id-du-skill
export function skillBlock(skill) {
  return `<skill id="${skill.id}">\n${loadSkillBody(skill)}\n\nDossier du skill : ${skill.dir}\n(les fichiers cités dans le skill sont relatifs à ce dossier)\n</skill>\n\n`;
}

export function findMentions(text, index) {
  const ids = new Set();
  for (const m of text.matchAll(/(?:^|\s)@([a-z0-9][a-z0-9-]*)/g)) if (index.has(m[1])) ids.add(m[1]);
  return [...ids];
}

function linkDir(target, link) {
  fs.symlinkSync(target, link, IS_WIN ? 'junction' : 'dir');
}

// Ce que OpenCode ne voit pas tout seul = tout ce qui n'est pas dans ~/.claude/skills ni ~/.agents/skills
export function planSync() {
  const { skills } = scanAll();
  const native = new Set(['claude', 'agents']);
  const missing = skills.filter((s) => !native.has(s.source) && s.source !== 'hub-cli');
  return { missing, all: skills };
}

export function sync({ dry = false } = {}) {
  const { missing, all } = planSync();
  const wanted = new Map(missing.map((s) => [s.id, s]));
  const report = { added: [], removed: [], kept: 0, config: null };

  ensureDir(MANAGED_DIR);
  // Retire seulement les jonctions que hub-cli a créées et qui ne servent plus (jamais le contenu visé)
  for (const e of fs.readdirSync(MANAGED_DIR, { withFileTypes: true })) {
    const p = path.join(MANAGED_DIR, e.name);
    const st = fs.lstatSync(p);
    if (!st.isSymbolicLink()) continue;
    const want = wanted.get(e.name);
    if (want && isSameReal(p, want.dir)) {
      report.kept++;
      wanted.delete(e.name);
      continue;
    }
    report.removed.push(e.name);
    if (!dry) fs.rmdirSync(p);
  }
  for (const s of wanted.values()) {
    report.added.push(`${s.id} (${s.source})`);
    if (!dry) linkDir(s.dir, path.join(MANAGED_DIR, s.id));
  }

  // Déclare le dossier géré dans la config globale d'OpenCode (en gardant le reste intact)
  const cfg = readJson(OPENCODE_CONFIG, null);
  if (cfg === null && fs.existsSync(OPENCODE_CONFIG)) throw new Error(`${OPENCODE_CONFIG} est illisible : je n'y touche pas`);
  const next = cfg || { $schema: 'https://opencode.ai/config.json' };
  const list = Array.isArray(next.skills) ? next.skills : [];
  const has = list.some((x) => typeof x === 'string' && path.resolve(x.replace(/^~/, HOME)).toLowerCase() === path.resolve(MANAGED_DIR).toLowerCase());
  report.config = has ? 'déjà déclaré' : 'ajouté';
  if (!has && !dry) {
    next.skills = [...list, MANAGED_DIR];
    ensureDir(path.dirname(OPENCODE_CONFIG));
    writeJson(OPENCODE_CONFIG, next);
  }
  report.total = all.length;
  return report;
}

export const opencodeConfigPath = () => OPENCODE_CONFIG;
