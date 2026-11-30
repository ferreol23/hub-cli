import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DATA_DIR, IS_WIN, ensureDir, run, slug, readJson, writeJson } from '../util.js';
import { parseFrontmatter } from '../skills.js';
import { repoDir, REPOS_DIR } from './catalog.js';
import { scanSkillDir, riskRank } from './scan.js';

const home = () => process.env.HUB_SKILLS_HOME || os.homedir();
export const agentsDir = () => path.join(home(), '.agents', 'skills');
const LINK_DIRS = () => ({
  claude: path.join(home(), '.claude', 'skills'),
  codex: path.join(home(), '.codex', 'skills'),
  cursor: path.join(home(), '.cursor', 'skills'),
});
export const TARGETS = ['claude', 'codex', 'cursor'];
const TMP = () => ensureDir(path.join(DATA_DIR, 'catalog', 'tmp'));
const GIT_ENV = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
const git = (args, cwd, timeoutMs = 900000) => run('git', args, { cwd, env: GIT_ENV, timeoutMs });

const metaFile = (dir) => path.join(dir, '.hub-skill.json');
export const installedMeta = (id) => readJson(metaFile(path.join(agentsDir(), id)), null);

export function listInstalled() {
  const root = agentsDir();
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ id: e.name, dir: path.join(root, e.name), meta: readJson(metaFile(path.join(root, e.name)), null) }))
    .filter((s) => s.meta);
}

function linkDir(target, link) {
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(target, link, IS_WIN ? 'junction' : 'dir');
}

const sameReal = (a, b) => {
  try {
    return fs.realpathSync(a).toLowerCase() === fs.realpathSync(b).toLowerCase();
  } catch {
    return false;
  }
};

export function moveToRecycleBin(p) {
  if (IS_WIN) {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${p.replace(/'/g, "''")}','OnlyErrorDialogs','SendToRecycleBin')`], { windowsHide: true });
    if (r.status === 0 && !fs.existsSync(p)) return 'corbeille';
  }
  fs.rmSync(p, { recursive: true, force: true });
  return 'supprimé';
}

// Mode « slash seulement » : le skill reste appelable par /nom mais n'est pas annoncé au modèle à chaque message
// (Claude Code et OpenCode listent la description de TOUS les skills installés : des centaines = beaucoup de tokens).
function hideFromModel(text) {
  const m = text.match(/^(---\r?\n)([\s\S]*?)(\r?\n---)/);
  if (!m) return text;
  if (/^(disable-model-invocation|metadata)\s*:/m.test(m[2]) && /^disable-model-invocation\s*:/m.test(m[2])) return text;
  return text.replace(m[0], `${m[1]}${m[2]}\ndisable-model-invocation: true${m[3]}`);
}

// ---------- sources ----------

async function ensureRepo(repo) {
  const dir = repoDir(repo);
  if (fs.existsSync(path.join(dir, '.git'))) return dir;
  ensureDir(REPOS_DIR);
  const c = await git(['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', '--quiet', `https://github.com/${repo}.git`, dir]);
  if (c.code !== 0) throw new Error(`Dépôt introuvable ou privé : ${repo} (${(c.stderr || '').trim().split('\n').pop()})`);
  await git(['sparse-checkout', 'init', '--no-cone'], dir);
  await git(['sparse-checkout', 'set', '**/SKILL.md'], dir);
  await git(['checkout', '--quiet'], dir);
  return dir;
}

function* findSkillDirs(root, rel = '') {
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  if (entries.some((e) => e.isFile() && e.name === 'SKILL.md')) yield rel;
  for (const e of entries) {
    if (e.isDirectory() && e.name !== '.git' && e.name !== 'node_modules') yield* findSkillDirs(root, rel ? `${rel}/${e.name}` : e.name);
  }
}

function describeDir(dir) {
  const { meta } = parseFrontmatter(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'));
  return { name: meta.name || path.basename(dir), description: (meta.description || '').replace(/\s+/g, ' ').trim().slice(0, 200) };
}

// Copie un dossier de skill dans un dossier temporaire (sans .git)
function stage(srcDir) {
  const dest = fs.mkdtempSync(path.join(TMP(), 'stage-'));
  fs.cpSync(srcDir, dest, { recursive: true, filter: (s) => !/[\\/](\.git|node_modules)([\\/]|$)/.test(s) });
  return dest;
}

async function fetchRepoSkillDir(repo, rel) {
  const dir = await ensureRepo(repo);
  const pattern = rel ? `/${rel}/` : '/*';
  const a = await git(['sparse-checkout', 'add', pattern], dir);
  if (a.code !== 0) throw new Error(`Impossible de récupérer ${rel || repo} : ${(a.stderr || '').trim().split('\n').pop()}`);
  const sha = (await git(['rev-parse', '--short', 'HEAD'], dir)).stdout.trim();
  return { dir: path.join(dir, rel || ''), sha };
}

// Skill du catalogue : { id, name, repo, path, license, group }
export async function stageCatalogEntry(entry) {
  const { dir, sha } = await fetchRepoSkillDir(entry.repo, entry.path);
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new Error(`SKILL.md introuvable pour ${entry.id}`);
  return { id: entry.id, name: entry.name, stageDir: stage(dir), meta: { source: `github:${entry.repo}/${entry.path}`, repo: entry.repo, path: entry.path, sha, license: entry.license, group: entry.group } };
}

export function parseGithub(src) {
  let m = src.match(/^(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)\/?(.*))?\/?$/i);
  if (m) return { repo: `${m[1]}/${m[2]}`, ref: m[3], sub: (m[4] || '').replace(/\/SKILL\.md$/i, '').replace(/\/$/, '') };
  m = src.match(/^(?:github:)?([\w.-]+)\/([\w.-]+)((?:\/[^@]+)?)(?:@(.+))?$/);
  if (m && !/^[a-z]:/i.test(src) && !fs.existsSync(src)) return { repo: `${m[1]}/${m[2]}`, ref: m[4], sub: m[3].replace(/^\//, '') };
  return null;
}

async function extractArchive(file) {
  const out = fs.mkdtempSync(path.join(TMP(), 'extract-'));
  const r = await run('tar', ['-xf', file, '-C', out], { timeoutMs: 300000 });
  if (r.code !== 0) throw new Error(`Archive illisible : ${(r.stderr || '').trim().split('\n')[0]}`);
  return out;
}

// Transforme n'importe quelle source en liste de skills prêts à installer
// source : dossier, .zip/.tar.gz, lien vers une archive ou un SKILL.md, github:owner/repo[/chemin][@ref]
export async function resolveSource(source) {
  const gh = parseGithub(source);
  if (gh && !/^https?:\/\/(?!github\.com)/i.test(source)) {
    const dir = await ensureRepo(gh.repo);
    const found = [...findSkillDirs(dir)].filter((rel) => !gh.sub || rel === gh.sub || rel.startsWith(gh.sub + '/'));
    if (!found.length) throw new Error(`Aucun SKILL.md dans ${gh.repo}${gh.sub ? '/' + gh.sub : ''}`);
    return found.map((rel) => ({ rel, repo: gh.repo, ...describeDir(path.join(dir, rel)), kind: 'github', fetch: async () => {
      const { dir: d, sha } = await fetchRepoSkillDir(gh.repo, rel);
      return { stageDir: stage(d), meta: { source: `github:${gh.repo}/${rel}`, repo: gh.repo, path: rel, sha } };
    } }));
  }
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { redirect: 'follow', signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`Téléchargement impossible (HTTP ${res.status}) : ${source}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (/\.(zip|tar|tgz|tar\.gz)(\?|$)/i.test(source)) {
      const file = path.join(TMP(), `dl-${Date.now()}${/\.zip/i.test(source) ? '.zip' : '.tgz'}`);
      fs.writeFileSync(file, buf);
      const out = await extractArchive(file);
      fs.rmSync(file, { force: true });
      return candidatesFromDir(out, source);
    }
    const text = buf.toString('utf8');
    const { meta } = parseFrontmatter(text);
    const dir = fs.mkdtempSync(path.join(TMP(), 'raw-'));
    fs.writeFileSync(path.join(dir, 'SKILL.md'), text, 'utf8');
    return [{ rel: '', name: meta.name || slug(path.basename(new URL(source).pathname, '.md'), 64) || 'skill', description: (meta.description || '').slice(0, 200), kind: 'lien', fetch: async () => ({ stageDir: stage(dir), meta: { source } }) }];
  }
  const p = path.resolve(source);
  if (!fs.existsSync(p)) throw new Error(`Source introuvable : ${source}. Attendu : dossier, .zip, lien, ou owner/repo[/chemin][@ref]`);
  if (fs.statSync(p).isFile()) {
    if (/\.(zip|tar|tgz|tar\.gz)$/i.test(p)) return candidatesFromDir(await extractArchive(p), p);
    if (/SKILL\.md$/i.test(p)) return candidatesFromDir(path.dirname(p), p);
    throw new Error('Fichier non reconnu : donne un .zip, un .tar.gz, un SKILL.md ou un dossier');
  }
  return candidatesFromDir(p, p);
}

function candidatesFromDir(root, label) {
  const found = [...findSkillDirs(root)];
  if (!found.length) throw new Error(`Aucun SKILL.md trouvé dans ${label}`);
  return found.map((rel) => {
    const dir = path.join(root, rel);
    return { rel, ...describeDir(dir), kind: 'local', fetch: async () => ({ stageDir: stage(dir), meta: { source: label } }) };
  });
}

// ---------- installation ----------

// policy.accept(scan, id) -> true/false (ou promesse) est appelée si le risque est moyen ou élevé
export async function installStaged({ id, stageDir, meta, targets = ['claude'], slashOnly = true, force = false, policy = {} }) {
  const scan = scanSkillDir(stageDir);
  const rank = riskRank(scan.level);
  if (rank >= 2) {
    const ok = policy.accept ? await policy.accept(scan, id) : false;
    if (!ok) return { id, installed: false, scan, reason: rank >= 3 ? 'risque élevé refusé' : 'risque moyen non validé' };
  }
  const dest = path.join(agentsDir(), id);
  const prev = fs.existsSync(dest);
  if (prev && !installedMeta(id)) return { id, installed: false, scan, reason: `« ${id} » existe déjà et n'a pas été installé par hub-cli : je n'y touche pas (renomme-le ou supprime-le toi-même)` };
  if (prev && !force && installedMeta(id)) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    return { id, installed: false, scan, reason: 'déjà installé (utilise --force pour le mettre à jour)', already: true };
  }
  if (prev) moveToRecycleBin(dest);
  ensureDir(agentsDir());
  fs.cpSync(stageDir, dest, { recursive: true });
  fs.rmSync(stageDir, { recursive: true, force: true });
  const skillFile = path.join(dest, 'SKILL.md');
  const original = fs.readFileSync(skillFile, 'utf8');
  if (slashOnly) fs.writeFileSync(skillFile, hideFromModel(original), 'utf8');
  writeJson(metaFile(dest), { id, ...meta, installedAt: new Date().toISOString(), mode: slashOnly ? 'slash' : 'auto', risk: scan.level, targets });
  const links = [];
  for (const t of targets) {
    const link = path.join(LINK_DIRS()[t], id);
    if (fs.existsSync(link)) {
      if (sameReal(link, dest)) {
        links.push(t);
        continue;
      }
      continue; // un skill du même nom existe déjà chez cet agent : on ne le remplace pas
    }
    linkDir(dest, link);
    links.push(t);
  }
  return { id, installed: true, dest, scan, links, updated: prev };
}

export async function installCatalogEntry(entry, opts = {}) {
  const s = await stageCatalogEntry(entry);
  return installStaged({ ...opts, id: entry.id, stageDir: s.stageDir, meta: s.meta });
}

export function uninstall(id) {
  const dest = path.join(agentsDir(), id);
  const meta = installedMeta(id);
  if (!meta) throw new Error(`« ${id} » n'a pas été installé par hub-cli : je ne le supprime pas`);
  const removed = [];
  for (const [t, dir] of Object.entries(LINK_DIRS())) {
    const link = path.join(dir, id);
    if (fs.existsSync(link) && sameReal(link, dest)) {
      fs.rmdirSync(link);
      removed.push(t);
    }
  }
  const how = moveToRecycleBin(dest);
  return { id, links: removed, how };
}

export function scaffoldSkill({ id, description, body, targets = ['claude'] }) {
  const clean = slug(id, 64);
  if (!clean) throw new Error('Nom de skill invalide');
  const dest = path.join(agentsDir(), clean);
  if (fs.existsSync(dest)) throw new Error(`« ${clean} » existe déjà dans ${agentsDir()}`);
  fs.mkdirSync(dest, { recursive: true });
  const text = `---\nname: ${clean}\ndescription: ${(description || 'À compléter : quand utiliser ce skill').replace(/\n/g, ' ')}\ndisable-model-invocation: true\n---\n\n${body || `# ${clean}\n\nÉcris ici les instructions que l'agent doit suivre quand on tape /${clean}.\n\n## Étapes\n1. …\n`}\n`;
  fs.writeFileSync(path.join(dest, 'SKILL.md'), text, 'utf8');
  writeJson(metaFile(dest), { id: clean, source: 'perso', installedAt: new Date().toISOString(), mode: 'slash', risk: 'none', targets });
  const links = [];
  for (const t of targets) {
    const link = path.join(LINK_DIRS()[t], clean);
    if (!fs.existsSync(link)) {
      linkDir(dest, link);
      links.push(t);
    }
  }
  return { id: clean, dest, links };
}
