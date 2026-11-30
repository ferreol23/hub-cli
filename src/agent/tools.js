import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { IS_WIN, stripAnsi, DATA_DIR } from '../util.js';
import { getKey } from '../secrets.js';

const MAX_OUT = 30000;
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', '.cache', '__pycache__']);

// Fichiers que les agents ne lisent ni n'écrivent jamais (clés, secrets)
function isProtected(p) {
  const norm = path.resolve(p).toLowerCase().replace(/\\/g, '/');
  const base = path.basename(norm);
  return (
    norm.startsWith(path.resolve(DATA_DIR).toLowerCase().replace(/\\/g, '/') + '/secrets') ||
    base.startsWith('.env') ||
    /\/\.(ssh|aws|gnupg)\//.test(norm) ||
    /(^|\/)(id_rsa|id_ed25519)(\.pub)?$/.test(norm) ||
    base === 'credentials' ||
    base === '.credentials.json' ||
    base === 'auth.json'
  );
}

const cut = (s, n = MAX_OUT) => (s.length > n ? s.slice(0, n) + `\n… (tronqué, ${s.length - n} caractères de plus)` : s);

function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      if (end > 0) {
        re += '(' + glob.slice(i + 1, end).split(',').map((x) => x.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|') + ')';
        i = end;
      } else re += '\\{';
    } else re += /[.+^$()|[\]\\]/.test(c) ? '\\' + c : c;
  }
  return new RegExp('^' + re + '$', 'i');
}

function* walk(dir, depth = 12) {
  if (depth < 0) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, depth - 1);
    else yield p;
  }
}

function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|br)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function runShell(command, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const [cmd, args] = IS_WIN
      ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]]
      : ['bash', ['-lc', command]];
    const child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const add = (d) => {
      if (out.length < MAX_OUT * 2) out += d;
    };
    child.stdout.setEncoding('utf8').on('data', add);
    child.stderr.setEncoding('utf8').on('data', add);
    const timer = setTimeout(() => {
      child.kill();
      add(`\n[arrêté après ${timeoutMs} ms]`);
    }, timeoutMs);
    child.on('error', (e) => resolve(`Erreur : ${e.message}`));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(cut(stripAnsi(out)) + `\n[code de sortie : ${code}]`);
    });
  });
}

// risk : read (libre), net (réseau, libre), write et exec (demandent une confirmation)
export function makeTools(cwd) {
  const abs = (p) => path.resolve(cwd, p || '.');
  const guard = (p) => {
    if (isProtected(p)) throw new Error(`Accès refusé : ${p} est un fichier de secrets`);
    return p;
  };
  return [
    {
      name: 'read_file',
      risk: 'read',
      description: 'Lit un fichier texte. Renvoie les lignes numérotées. Utilise offset et limit pour les gros fichiers.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, offset: { type: 'integer', description: 'ligne de départ (1)' }, limit: { type: 'integer', description: 'nombre de lignes (2000 max)' } },
        required: ['path'],
      },
      summary: (a) => a.path,
      async run(a) {
        const p = guard(abs(a.path));
        const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
        const from = Math.max(1, a.offset || 1);
        const to = Math.min(lines.length, from - 1 + Math.min(a.limit || 2000, 2000));
        return cut(lines.slice(from - 1, to).map((l, i) => `${from + i}\t${l}`).join('\n')) + (to < lines.length ? `\n… ${lines.length - to} lignes de plus` : '');
      },
    },
    {
      name: 'list_dir',
      risk: 'read',
      description: 'Liste le contenu d\'un dossier (les dossiers finissent par /).',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
      summary: (a) => a.path || '.',
      async run(a) {
        const es = fs.readdirSync(guard(abs(a.path)), { withFileTypes: true });
        return es.map((e) => e.name + (e.isDirectory() ? '/' : '')).join('\n') || '(vide)';
      },
    },
    {
      name: 'glob',
      risk: 'read',
      description: 'Trouve des fichiers par motif, par exemple **/*.js ou src/**/*.{ts,tsx}.',
      parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] },
      summary: (a) => a.pattern,
      async run(a) {
        const root = abs(a.path);
        const re = globToRegex(a.pattern);
        const hits = [];
        for (const f of walk(root)) {
          if (re.test(path.relative(root, f).replace(/\\/g, '/'))) hits.push(f);
          if (hits.length >= 200) break;
        }
        return hits.join('\n') || 'aucun fichier';
      },
    },
    {
      name: 'grep',
      risk: 'read',
      description: 'Cherche une expression régulière dans les fichiers. Renvoie fichier:ligne:texte.',
      parameters: {
        type: 'object',
        properties: { pattern: { type: 'string' }, path: { type: 'string' }, include: { type: 'string', description: 'filtre glob, ex. *.js' } },
        required: ['pattern'],
      },
      summary: (a) => a.pattern,
      async run(a) {
        const root = abs(a.path);
        const re = new RegExp(a.pattern, 'i');
        const inc = a.include ? globToRegex('**/' + a.include) : null;
        const out = [];
        const files = fs.existsSync(root) && fs.statSync(root).isFile() ? [root] : walk(root);
        for (const f of files) {
          if (inc && !inc.test(path.relative(root, f).replace(/\\/g, '/'))) continue;
          if (isProtected(f)) continue;
          let text;
          try {
            if (fs.statSync(f).size > 1_500_000) continue;
            text = fs.readFileSync(f, 'utf8');
          } catch {
            continue;
          }
          if (text.includes('\u0000')) continue;
          text.split(/\r?\n/).forEach((l, i) => {
            if (out.length < 100 && re.test(l)) out.push(`${f}:${i + 1}:${l.slice(0, 200)}`);
          });
          if (out.length >= 100) break;
        }
        return out.join('\n') || 'aucun résultat';
      },
    },
    {
      name: 'write_file',
      risk: 'write',
      description: 'Écrit un fichier (le crée ou le remplace entièrement, crée les dossiers manquants).',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      summary: (a) => `${a.path} (${(a.content || '').length} caractères)`,
      async run(a) {
        const p = guard(abs(a.path));
        fs.mkdirSync(path.dirname(p), { recursive: true });
        const existed = fs.existsSync(p);
        fs.writeFileSync(p, a.content, 'utf8');
        return `${existed ? 'Remplacé' : 'Créé'} : ${p}`;
      },
    },
    {
      name: 'edit_file',
      risk: 'write',
      description: 'Remplace exactement old_string par new_string dans un fichier. old_string doit être unique, sauf si replace_all vaut true.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } },
        required: ['path', 'old_string', 'new_string'],
      },
      summary: (a) => a.path,
      async run(a) {
        const p = guard(abs(a.path));
        const text = fs.readFileSync(p, 'utf8');
        const n = text.split(a.old_string).length - 1;
        if (n === 0) throw new Error('old_string introuvable dans le fichier');
        if (n > 1 && !a.replace_all) throw new Error(`old_string apparaît ${n} fois : ajoute du contexte ou utilise replace_all`);
        fs.writeFileSync(p, text.split(a.old_string).join(a.new_string), 'utf8');
        return `Modifié : ${p} (${n} remplacement${n > 1 ? 's' : ''})`;
      },
    },
    {
      name: 'bash',
      risk: 'exec',
      description: IS_WIN ? 'Exécute une commande PowerShell et renvoie sa sortie.' : 'Exécute une commande shell et renvoie sa sortie.',
      parameters: { type: 'object', properties: { command: { type: 'string' }, timeout_ms: { type: 'integer' } }, required: ['command'] },
      summary: (a) => a.command,
      async run(a) {
        return runShell(a.command, cwd, Math.min(a.timeout_ms || 120000, 600000));
      },
    },
    {
      name: 'web_fetch',
      risk: 'net',
      description: 'Télécharge une page web (http ou https) et renvoie son texte.',
      parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
      summary: (a) => a.url,
      async run(a) {
        if (!/^https?:\/\//i.test(a.url)) throw new Error('URL http ou https attendue');
        const res = await fetch(a.url, { headers: { 'user-agent': 'Mozilla/5.0 hub-cli' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
        const type = res.headers.get('content-type') || '';
        const body = await res.text();
        return cut(`HTTP ${res.status} ${type}\n\n` + (/html/i.test(type) ? htmlToText(body) : body));
      },
    },
    {
      name: 'web_search',
      risk: 'net',
      description: 'Cherche sur le web (DuckDuckGo). Renvoie titres, liens et extraits.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      summary: (a) => a.query,
      async run(a) {
        const fmt = (r) => r.slice(0, 8).map((x, i) => `${i + 1}. ${x.title}\n   ${x.url}\n   ${(x.snippet || '').replace(/\s+/g, ' ').slice(0, 300)}`).join('\n\n') || 'aucun résultat';
        const brave = getKey('brave');
        if (brave) {
          const res = await fetch('https://api.search.brave.com/res/v1/web/search?count=8&q=' + encodeURIComponent(a.query), {
            headers: { 'X-Subscription-Token': brave, accept: 'application/json' },
            signal: AbortSignal.timeout(30000),
          });
          if (!res.ok) throw new Error(`Brave Search HTTP ${res.status}`);
          return fmt(((await res.json()).web?.results || []).map((r) => ({ title: r.title, url: r.url, snippet: r.description })));
        }
        const tavily = getKey('tavily');
        if (tavily) {
          const res = await fetch('https://api.tavily.com/search', {
            method: 'POST',
            headers: { 'content-type': 'application/json', Authorization: `Bearer ${tavily}` },
            body: JSON.stringify({ query: a.query, max_results: 8 }),
            signal: AbortSignal.timeout(30000),
          });
          if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
          return fmt(((await res.json()).results || []).map((r) => ({ title: r.title, url: r.url, snippet: r.content })));
        }
        const res = await fetch('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(a.query), {
          headers: { 'user-agent': 'Mozilla/5.0 hub-cli' },
          signal: AbortSignal.timeout(30000),
        });
        const html = await res.text();
        if (res.status === 202 || /anomaly|captcha|challenge/i.test(html) || !/result__a/.test(html)) {
          throw new Error('Recherche web non configurée : DuckDuckGo bloque les robots. Ajoute une clé gratuite avec « hub-cli login brave » (api.search.brave.com) ou « hub-cli login tavily ». En attendant, utilise web_fetch sur une URL précise.');
        }
        const items = [];
        const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
        for (const m of html.matchAll(re)) {
          let url = m[1].replace(/&amp;/g, '&');
          const u = url.match(/uddg=([^&]+)/);
          if (u) url = decodeURIComponent(u[1]);
          items.push(`${items.length + 1}. ${htmlToText(m[2])}\n   ${url}\n   ${htmlToText(m[3] || '')}`);
          if (items.length >= 8) break;
        }
        return items.join('\n\n') || 'aucun résultat (DuckDuckGo n\'a rien renvoyé)';
      },
    },
    {
      name: 'skill_search',
      risk: 'read',
      description: 'Cherche dans la bibliothèque de skills de Ferreol (environ 9 600 skills classés par groupe : SEO, design, vidéo, code…). Renvoie l\'id, le groupe et la description. À utiliser avant d\'installer.',
      parameters: { type: 'object', properties: { query: { type: 'string' }, group: { type: 'string', description: 'seo, marketing, design, video, code, devops, data, security, docs, writing, business, science, mobile-games, agents' } }, required: ['query'] },
      summary: (a) => a.query,
      async run(a) {
        const { searchCatalog, hasCatalog } = await import('../library/api.js');
        if (!hasCatalog()) return 'Le catalogue est vide : Ferreol doit lancer « hub-cli skills catalog sync » une fois.';
        const hits = searchCatalog(a.query, { group: a.group, limit: 15 });
        return hits.map((e) => `${e.id} [${e.group}] ${e.description.slice(0, 140)}`).join('\n') || 'aucun skill trouvé';
      },
    },
    {
      name: 'skill_install',
      risk: 'exec',
      description: 'Télécharge et installe un skill. source = id du catalogue (voir skill_search), dossier local, .zip, lien (archive ou SKILL.md) ou owner/repo[/chemin][@ref] GitHub. Un contrôle de sécurité est fait avant : un skill à risque moyen ou élevé est refusé et tu dois en parler à Ferreol. Une fois installé il a son slash /id.',
      parameters: { type: 'object', properties: { source: { type: 'string' }, skill: { type: 'string', description: 'nom du skill si la source en contient plusieurs' } }, required: ['source'] },
      summary: (a) => a.source + (a.skill ? ` (${a.skill})` : ''),
      async run(a) {
        const { installAny } = await import('../library/api.js');
        const refused = [];
        const results = await installAny(a.source, {
          skills: a.skill ? [a.skill] : undefined,
          all: !a.skill,
          targets: ['claude'],
          slashOnly: true,
          policy: {
            accept: async (scan, id) => {
              refused.push(`${id} : risque ${scan.level} — ${scan.findings.filter((f) => f.level !== 'low').slice(0, 3).map((f) => f.why).join('; ')}`);
              return false;
            },
          },
        });
        const lines = results.map((r) => (r.installed ? `installé : ${r.id} (/${r.id})` : `non installé : ${r.id} — ${r.reason}`));
        return [...lines, ...(refused.length ? ['Refusés par le contrôle de sécurité, demande l\'avis de Ferreol :', ...refused] : [])].join('\n');
      },
    },
  ];
}
