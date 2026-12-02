import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, ensureDir, readJson, writeJson, run, slug } from '../util.js';
import { parseFrontmatter } from '../skills.js';
import { buildClassifier } from './classify.js';

export const CATALOG_DIR = path.join(DATA_DIR, 'catalog');
export const REPOS_DIR = path.join(CATALOG_DIR, 'repos');
const INDEX_FILE = path.join(CATALOG_DIR, 'index.json');
const USER_SOURCES = path.join(CATALOG_DIR, 'sources.user.json');
const BUILTIN_SOURCES = fileURLToPath(new URL('../../catalog/sources.json', import.meta.url));

const GIT_ENV = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
export const repoDir = (repo) => path.join(REPOS_DIR, repo.replace('/', '__'));

export function loadSources() {
  const builtin = readJson(BUILTIN_SOURCES, { sources: [] }).sources;
  const user = readJson(USER_SOURCES, { sources: [] }).sources;
  const seen = new Set();
  return [...builtin, ...user.map((s) => ({ kind: 'à moi', license: '?', ...s }))].filter((s) => (seen.has(s.repo.toLowerCase()) ? false : seen.add(s.repo.toLowerCase())));
}

export function addSource(repo) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Format attendu : owner/repo (ex. vercel-labs/agent-skills)');
  const cur = readJson(USER_SOURCES, { sources: [] });
  if (loadSources().some((s) => s.repo.toLowerCase() === repo.toLowerCase())) return false;
  cur.sources.push({ repo, kind: 'à moi', license: '?' });
  writeJson(USER_SOURCES, cur);
  return true;
}

async function git(args, cwd, timeoutMs = 900000) {
  return run('git', args, { cwd, env: GIT_ENV, timeoutMs });
}

// Clone partiel : on ne télécharge que les SKILL.md (l'index). Les dossiers complets viennent à l'installation.
async function syncOne(source) {
  const dir = repoDir(source.repo);
  const url = `https://github.com/${source.repo}.git`;
  if (!fs.existsSync(path.join(dir, '.git'))) {
    ensureDir(REPOS_DIR);
    const c = await git(['clone', '--depth', '1', '--filter=blob:none', '--no-checkout', '--quiet', url, dir]);
    if (c.code !== 0) throw new Error((c.stderr || 'clone impossible').trim().split('\n').pop());
    await git(['sparse-checkout', 'init', '--no-cone'], dir);
    await git(['sparse-checkout', 'set', '**/SKILL.md'], dir);
    const k = await git(['checkout', '--quiet'], dir);
    if (k.code !== 0) throw new Error((k.stderr || 'checkout impossible').trim().split('\n').pop());
  } else {
    const f = await git(['fetch', '--depth', '1', '--filter=blob:none', '--quiet', 'origin', 'HEAD'], dir);
    if (f.code !== 0) throw new Error((f.stderr || 'fetch impossible').trim().split('\n').pop());
    await git(['reset', '--hard', '--quiet', 'FETCH_HEAD'], dir);
  }
  const sha = (await git(['rev-parse', '--short', 'HEAD'], dir)).stdout.trim();
  return sha;
}

export async function syncCatalog({ only, concurrency = 4, onProgress = () => {} } = {}) {
  const all = loadSources();
  const list = only?.length ? all.filter((s) => only.some((o) => s.repo.toLowerCase() === o.toLowerCase())) : all;
  if (only?.length && !list.length) throw new Error(`Source inconnue : ${only.join(', ')} (voir : hub-cli skills catalog sources)`);
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const s = list[next++];
      const t0 = Date.now();
      try {
        const sha = await syncOne(s);
        results.push({ repo: s.repo, ok: true, sha, ms: Date.now() - t0 });
        onProgress({ repo: s.repo, ok: true, ms: Date.now() - t0, done: results.length, total: list.length });
      } catch (e) {
        results.push({ repo: s.repo, ok: false, error: e.message });
        onProgress({ repo: s.repo, ok: false, error: e.message, done: results.length, total: list.length });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return results;
}

function* walkSkills(root, rel = '') {
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name === '.git' || e.name === 'node_modules') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) yield* walkSkills(root, r);
    else if (e.name === 'SKILL.md') yield rel;
  }
}

// Les dépôts copient souvent leurs skills pour d'autres plateformes (plugins/, bundles/…) : on préfère l'original.
const MIRROR = /(^|\/)(plugins|bundles|\.claude|\.codex|\.cursor|\.agents|\.gemini|examples?|templates?|tests?|fixtures?|node_modules)(\/|$)/i;
const pathCost = (p) => p.split('/').length + (MIRROR.test(p) ? 20 : 0) + (/^skills\//.test(p) ? -5 : 0);

export function buildIndex() {
  const sources = loadSources();
  const byKey = new Map();
  const perSource = [];
  sources.forEach((s, rank) => {
    const root = repoDir(s.repo);
    if (!fs.existsSync(root)) return;
    let count = 0;
    for (const rel of walkSkills(root)) {
      let text;
      try {
        text = fs.readFileSync(path.join(root, rel, 'SKILL.md'), 'utf8');
      } catch {
        continue;
      }
      const { meta, body } = parseFrontmatter(text);
      const dirName = rel ? path.basename(rel) : path.basename(s.repo);
      const name = (meta.name || dirName).trim();
      // Certaines descriptions ne sont qu'un chemin de fichier ou un mot : on prend alors le premier paragraphe
      const fromBody = () => (body.split(/\n\s*\n/).find((p) => p.trim() && !/^[#>|`-]/.test(p.trim())) || '').replace(/\s+/g, ' ').trim();
      const rawDesc = (meta.description || '').replace(/\s+/g, ' ').trim();
      const description = rawDesc.length < 15 || /^[./\\]|\.md$/i.test(rawDesc) ? fromBody() || rawDesc : rawDesc;
      if (!description && body.trim().length < 80) continue;
      const id = slug(name, 64);
      if (!id) continue;
      count++;
      const cand = { id, name, description: description.slice(0, 260), repo: s.repo, path: rel, license: s.license, kind: s.kind, rank, cost: pathCost(rel) };
      const cur = byKey.get(id);
      if (!cur) byKey.set(id, { best: cand, variants: 1 });
      else {
        cur.variants++;
        if (cand.rank < cur.best.rank || (cand.rank === cur.best.rank && cand.cost < cur.best.cost)) cur.best = cand;
      }
    }
    perSource.push({ repo: s.repo, kind: s.kind, license: s.license, skills: count });
  });
  const raw = [...byKey.values()].map(({ best, variants }) => ({
    id: best.id,
    name: best.name,
    description: best.description,
    repo: best.repo,
    path: best.path,
    license: best.license,
    kind: best.kind,
    variants,
  }));
  const classifyAll = buildClassifier(raw);
  const entries = raw.map((e) => ({ ...e, group: classifyAll(e) })).sort((a, b) => a.id.localeCompare(b.id));
  const index = { generatedAt: new Date().toISOString(), total: entries.length, rawTotal: perSource.reduce((n, s) => n + s.skills, 0), sources: perSource, entries };
  ensureDir(CATALOG_DIR);
  fs.writeFileSync(INDEX_FILE, JSON.stringify(index) + '\n', 'utf8');
  cache = index;
  return index;
}

let cache = null;
export function loadIndex({ refresh = false } = {}) {
  if (refresh) cache = null;
  if (cache) return cache;
  cache = readJson(INDEX_FILE, null);
  return cache;
}

export const hasCatalog = () => Boolean(loadIndex()?.entries?.length);

export function groupCounts(index = loadIndex()) {
  const m = new Map();
  for (const e of index.entries) m.set(e.group, (m.get(e.group) || 0) + 1);
  return m;
}

export function searchCatalog(query, { group, limit = 50 } = {}) {
  const index = loadIndex();
  if (!index) return [];
  const q = (query || '').toLowerCase().trim();
  const tokens = q.split(/\s+/).filter(Boolean);
  let list = group ? index.entries.filter((e) => e.group === group) : index.entries;
  if (!tokens.length) return list.slice(0, limit);
  const scored = [];
  for (const e of list) {
    const n = e.name.toLowerCase();
    const d = e.description.toLowerCase();
    const p = e.path.toLowerCase();
    let s = 0;
    let all = true;
    for (const t of tokens) {
      const inN = n.includes(t);
      const inD = d.includes(t);
      const inP = p.includes(t) || e.id.includes(t);
      if (!inN && !inD && !inP) {
        all = false;
        break;
      }
      s += (inN ? 15 : 0) + (inD ? 5 : 0) + (inP ? 3 : 0);
    }
    if (!all) continue;
    if (n === q || e.id === q) s += 100;
    else if (n.startsWith(q) || e.id.startsWith(q)) s += 40;
    scored.push({ e, s: s - e.id.length / 100 });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.e);
}

export function getEntry(idOrPath) {
  const index = loadIndex();
  if (!index) return null;
  const k = idOrPath.toLowerCase();
  return index.entries.find((e) => e.id === k) || index.entries.find((e) => `${e.repo}/${e.id}`.toLowerCase() === k) || null;
}
