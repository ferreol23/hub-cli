import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { runAgent } from './agent/loop.js';
import { makeTools } from './agent/tools.js';
import { cmdMcp } from './mcp/cmd.js';
import { opencodeBin } from './providers/cli.js';
import { DATA_DIR, ensureDir } from './util.js';
import { spawn } from 'node:child_process';
import { color, OK, KO, WARN, pad, fmtMs, stripAnsi, IS_WIN, which } from './util.js';
import { PROVIDERS, provider, allModels, resolve, defaultModel, setConfig, getConfig } from './registry.js';
import { setKey, removeKey, promptSecret, hasKey, secretsFile } from './secrets.js';
import { createSession, loadSession, saveSession, listSessions, scratchDir } from './session.js';

import { scanAll, skillBlock, loadSkillBody, findMentions, sync as syncSkills, opencodeConfigPath, MANAGED_DIR } from './skills.js';

import { THEMES, ROLES, theme, setTheme, setColor, resetTheme, setAscii, swatch, parseColor, chip, gradient } from './ui/theme.js';
import { rule, box, glyph, cols } from './ui/layout.js';
import { MdStream, renderMarkdown } from './ui/markdown.js';
import { startSpinner } from './ui/spinner.js';
import { banner } from './ui/banner.js';
import { catalogCommand, libraryCommand } from './library/cmd.js';

const VERSION = '0.5.0';

let skillCache;
function skillIndex() {
  if (!skillCache) skillCache = new Map(scanAll().skills.map((s) => [s.id, s]));
  return skillCache;
}

// Un message de l'utilisateur : garde les @skill-id cités pour charger leur contenu
function userMessage(text) {
  const skills = findMentions(text, skillIndex());
  return skills.length ? { role: 'user', content: text, skills } : { role: 'user', content: text };
}

function expand(messages) {
  const idx = skillIndex();
  return messages.map((m) => (m.skills?.length ? { ...m, content: m.skills.map((id) => skillBlock(idx.get(id))).join('') + m.content } : m));
}
const API_IDS = ['anthropic', 'openai', 'google', 'xai', 'openrouter'];
const SEARCH_IDS = ['brave', 'tavily'];

const SYSTEM = 'Tu parles à Ferreol. Réponds en français simple et direct, sauf si on te demande une autre langue.';

function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') {
      out.rest = argv.slice(i + 1);
      break;
    }
    if (a === '--url') out.flags.url = argv[++i];
    else if (a === '--header') (out.flags.headers ||= []).push(argv[++i]);
    else if (a === '--env') (out.flags.envs ||= []).push(argv[++i]);
    else if (a === '-m' || a === '--model') out.flags.model = argv[++i];
    else if (a === '--all') out.flags.all = true;
    else if (a === '--no-reload') out.flags['no-reload'] = true;
    else if (a === '--global') out.flags.global = true;
    else if (a === '--for') out.flags.for = argv[++i];
    else if (a === '--auto') out.flags.auto = true;
    else if (a === '--yes' || a === '-y') out.flags.yes = true;
    else if (a === '--force') out.flags.force = true;
    else if (a === '--force-risky') out.flags['force-risky'] = true;
    else if (a === '--skill') (out.flags.skills ||= []).push(argv[++i]);
    else if (a === '--description') out.flags.description = argv[++i];
    else if (a === '--group') out.flags.group = argv[++i];
    else if (a === '--project') out.flags.project = argv[++i];
    else if (a === '--brain') out.flags.brain = true;
    else if (a === '--dry') out.flags.dry = true;
    else if (a === '--yolo') out.flags.yolo = true;
    else if (a === '--readonly') out.flags.readonly = true;
    else if (a === '--dir' || a === '-C') out.flags.dir = argv[++i];
    else if (a === '-h' || a === '--help') out.flags.help = true;
    else if (a === '-v' || a === '--version') out.flags.version = true;
    else out._.push(a);
  }
  return out;
}

function help() {
  const L = (cmd, txt) => `  ${color.accent(pad(cmd, 34))}${color.muted(txt)}`;
  console.log(`${banner({ version: VERSION, hint: 'tous tes modèles, un seul endroit' })}

${color.bold(color.accent('Commandes'))}
${L('hub-cli', 'état de tes comptes')}
${L('hub-cli models [fournisseur] [--all]', 'tous les modèles disponibles')}
${L('hub-cli accounts', 'état détaillé de chaque compte')}
${L('hub-cli login <fournisseur>', 'connecter un compte ou ajouter une clé')}
${L('hub-cli logout <fournisseur>', 'retirer une clé')}
${L('hub-cli ask "question" -m a,b,c', 'même question à un ou plusieurs modèles')}
${L('hub-cli chat [-m modèle]', 'conversation (un dossier par session)')}
${L('hub-cli resume [nom]', 'reprendre une session')}
${L('hub-cli sessions', 'liste des sessions')}
${L('hub-cli use <modèle>', 'modèle par défaut')}
${L('hub-cli skills [filtre|show <id>|sync]', 'tes skills ; /nom dans le chat (ou @nom) les charge')}
${L('hub-cli skills browse', 'bibliothèque de 9 600+ skills, par groupe (ou /add skills)')}
${L('hub-cli skills search|add|info|remove|new', 'chercher, installer (id, dossier, zip, lien, owner/repo)…')}
${L('hub-cli skills catalog [sync|sources]', 'mettre à jour / voir le catalogue')}
${L('hub-cli run "tâche" -m <modèle> --dir <dossier>', 'agent : lit, écrit, lance des commandes, cherche le web')}
${L('   (--readonly lecture seule · --yolo tout autorisé)', '')}
${L('hub-cli history [mot]', 'historique de toutes les sessions, avec recherche')}
${L('hub-cli mcp [list|tools|call|add|import|sync]', 'serveurs MCP (Blender, After Effects, Obsidian…)')}
${L('hub-cli theme [use <nom>|set <rôle> <couleur>]', 'couleurs de l\'interface (8 thèmes + les tiennes)')}

${color.bold(color.accent('Fournisseurs'))}  codex  claude  oc (OpenCode)  higgsfield  anthropic  openai  google  xai  openrouter
${color.bold(color.accent('Modèles'))}       fournisseur/modèle, par exemple ${color.accent2('codex/default')}, ${color.accent2('oc/opencode/big-pickle')}, ${color.accent2('claude/sonnet')}
${color.bold(color.accent('Dans le chat'))}  /aide  /model  /models  /skills  /theme  /clear  /exit
${color.bold(color.accent('Alias'))}         ${color.accent2('hub')} fait la même chose que ${color.accent2('hub-cli')}
`);
}

async function cmdAccounts() {
  const rows = await Promise.all(
    PROVIDERS.map(async (p) => {
      let s;
      try {
        s = await p.status();
      } catch (e) {
        s = { ok: false, detail: e.message };
      }
      return { p, s };
    }),
  );
  console.log(rule('comptes'));
  for (const { p, s } of rows) {
    console.log(`  ${s.ok ? OK : KO} ${pad(s.ok ? color.bold(color.text(p.id)) : color.muted(p.id), 22)} ${pad(s.ok ? color.text(p.label) : color.muted(p.label), 26)} ${color.muted(s.detail)}`);
  }
  const ready = rows.filter((r) => r.s.ok).length;
  console.log(`\n  ${color.bold(color.accent(`${ready}/${rows.length}`))} ${color.muted('prêts')}`);
}

async function cmdModels(args) {
  const only = args._[0];
  if (only && !provider(only)) throw new Error(`Fournisseur inconnu : ${only}`);
  const all = await allModels({ only });
  const byProv = new Map();
  for (const m of all) byProv.set(m.provider, [...(byProv.get(m.provider) || []), m]);
  const LIMIT = 15;
  for (const p of PROVIDERS.filter((x) => x.ask && (!only || x.id === only))) {
    const list = byProv.get(p.id) || [];
    const head = `${color.bold(p.id)} ${color.dim('· ' + p.label + ' · ' + p.auth)}`;
    if (!list.length) {
      console.log(`${head}\n  ${WARN} ${color.dim('rien (non connecté, voir : hub-cli login ' + p.id + ')')}\n`);
      continue;
    }
    console.log(head);
    const shown = args.flags.all || only ? list : list.slice(0, LIMIT);
    for (const m of shown) console.log(`  ${pad(m.id, 44)} ${color.dim(m.note || '')}`);
    if (shown.length < list.length) console.log(color.dim(`  … +${list.length - shown.length} (hub-cli models ${p.id})`));
    console.log();
  }
  console.log(color.dim('  claude/* peut aussi s\'appeler par un alias court : -m sonnet'));
}

function spawnInherit(cmd, args) {
  return new Promise((resolveP) => {
    const child = spawn(cmd, args, { stdio: 'inherit', windowsHide: false });
    child.on('error', (e) => {
      console.error(`${KO} ${e.message}`);
      resolveP(1);
    });
    child.on('close', (code) => resolveP(code ?? 0));
  });
}

async function cmdLogin(args) {
  const id = args._[0];
  if (!id) throw new Error('Quel fournisseur ? ' + PROVIDERS.map((p) => p.id).join(', '));
  if (API_IDS.includes(id) || SEARCH_IDS.includes(id)) {
    const key = await promptSecret(`Colle ta clé ${id} (rien ne s'affiche) : `);
    if (!key) throw new Error('Clé vide');
    setKey(id, key);
    let s;
    if (SEARCH_IDS.includes(id)) {
      // Une vraie recherche prouve que la clé marche
      const search = makeTools(process.cwd()).find((t) => t.name === 'web_search');
      try {
        await search.run({ query: 'test' });
        s = { ok: true, detail: 'recherche web active pour les agents' };
      } catch (e) {
        s = { ok: false, detail: e.message };
      }
    } else s = await provider(id).status();
    if (s.ok) console.log(`${OK} ${id} : ${s.detail}. Rangée dans ${secretsFile()}`);
    else {
      removeKey(id);
      console.log(`${KO} ${id} : clé refusée (${s.detail}). Rien n'a été enregistré.`);
      process.exitCode = 1;
    }
    return;
  }
  // Comptes : la connexion se fait avec l'outil officiel, hub-cli ne touche jamais aux jetons
  const official = {
    codex: ['codex', ['login']],
    claude: ['claude', ['auth', 'login']],
    oc: ['opencode', ['auth', 'login']],
    higgsfield: ['higgsfield', ['auth', 'login']],
  }[id];
  if (!official) throw new Error(`Fournisseur inconnu : ${id}`);
  console.log(color.dim(`Connexion avec l'outil officiel : ${official[0]} ${official[1].join(' ')}\n`));
  const [bin, a] = official;
  const code = IS_WIN
    ? await spawnInherit('powershell.exe', ['-NoProfile', '-Command', `& ${bin} ${a.join(' ')}`])
    : await spawnInherit(which(bin) || bin, a);
  process.exitCode = code;
}

function cmdLogout(args) {
  const id = args._[0];
  if (![...API_IDS, ...SEARCH_IDS].includes(id)) throw new Error('logout ne concerne que les clés : ' + [...API_IDS, ...SEARCH_IDS].join(', '));
  console.log(removeKey(id) ? `${OK} clé ${id} retirée` : `${WARN} aucune clé ${id} enregistrée`);
}

async function readStdin() {
  if (process.stdin.isTTY) return '';
  let buf = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) buf += chunk;
  return buf.trim();
}

async function callModel(spec, messages, { cwd, onToken } = {}) {
  const r = await resolve(spec);
  const t0 = Date.now();
  const text = await r.provider.ask(r.model, expand(messages), { cwd, onToken, system: SYSTEM });
  return { id: r.id, text, ms: Date.now() - t0 };
}

// Attente animée, puis la réponse en Markdown rendu (au fil de l'eau si le modèle le permet)
async function showAnswer(run) {
  const sp = startSpinner();
  const md = new MdStream((s) => process.stdout.write(s));
  let streamed = false;
  try {
    const r = await run((t) => {
      if (!streamed) {
        sp.stop();
        streamed = true;
      }
      md.write(t);
    });
    sp.stop();
    if (!streamed) md.write(r.text);
    md.end();
    return r;
  } catch (e) {
    sp.stop();
    throw e;
  }
}

async function cmdAsk(args) {
  let prompt = args._.join(' ').trim();
  const piped = await readStdin();
  if (piped) prompt = prompt ? `${prompt}\n\n${piped}` : piped;
  if (!prompt) throw new Error('Pose une question : hub-cli ask "ta question" -m codex/default');
  const specs = (args.flags.model || (await defaultModel())).split(/[,\s]+/).filter(Boolean);
  const cwd = args.flags.brain ? createSession({ title: 'ask ' + prompt }).dir : scratchDir();
  const first = userMessage(prompt);
  if (first.skills) console.error(color.dim(`Skills chargés : ${first.skills.join(', ')}`));
  const messages = [first];

  if (specs.length === 1) {
    const r = await showAnswer((onToken) => callModel(specs[0], messages, { cwd, onToken }));
    console.error(color.muted(`\n  ${r.id} · ${fmtMs(r.ms)}`));
    return;
  }

  console.error(color.muted(`  Question envoyée à ${specs.length} modèles…\n`));
  const sp = startSpinner('Comparaison');
  let failed = 0;
  await Promise.all(
    specs.map(async (spec) => {
      try {
        const r = await callModel(spec, messages, { cwd });
        sp.stop();
        console.log(`${rule(`${r.id} · ${fmtMs(r.ms)}`)}\n${renderMarkdown(r.text, { bullet: true })}\n`);
      } catch (e) {
        failed++;
        sp.stop();
        console.log(`${rule(spec, { labelPaint: color.err })}\n  ${KO} ${color.err(stripAnsi(e.message).split('\n').slice(0, 4).join('\n  '))}\n`);
      }
    }),
  );
  sp.stop();
  if (failed === specs.length) process.exitCode = 1;
}

const PROMPT_HISTORY = path.join(DATA_DIR, 'prompt-history.txt');

function loadPromptHistory() {
  try {
    return fs.readFileSync(PROMPT_HISTORY, 'utf8').split('\n').filter(Boolean).slice(-500).reverse();
  } catch {
    return [];
  }
}

function savePromptLine(line) {
  const t = line.trim();
  if (!t || t.startsWith('/')) return;
  ensureDir(DATA_DIR);
  fs.appendFileSync(PROMPT_HISTORY, t.replace(/\r?\n/g, ' ') + '\n', 'utf8');
}

let activeRl = null;

// La bibliothèque est une interface plein écran : on la lance dans un processus à part qui reprend le terminal,
// puis on rend la main au chat (et on relit les skills pour que les nouveaux aient leur slash).
async function openLibrary() {
  const rl = activeRl;
  rl?.pause();
  await new Promise((resolveP) => {
    const child = spawn(process.execPath, [process.argv[1], 'skills', 'browse'], { stdio: 'inherit' });
    child.on('close', resolveP);
    child.on('error', resolveP);
  });
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  rl?.resume();
  skillCache = undefined;
  console.log(color.muted(`  ${skillIndex().size} skills disponibles : tape / puis Tab pour les voir.`));
}

// Complétion par Tab des lignes qui commencent par « / » : commandes + tous les skills installés
const CHAT_COMMANDS = ['/aide', '/add skills', '/model', '/models', '/skills', '/theme', '/clear', '/exit'];
function chatCompleter(line) {
  if (!line.startsWith('/')) return [[], line];
  const all = [...CHAT_COMMANDS, ...[...skillIndex().keys()].map((id) => '/' + id)];
  const hits = all.filter((c) => c.startsWith(line));
  return [hits.length ? hits : all.filter((c) => c.includes(line.slice(1))).slice(0, 30), line];
}

// Un tour de conversation : commande /… ou message à envoyer au modèle
async function chatTurn(session, text, current) {
  const { meta } = session;
  if (text === '/aide' || text === '/help' || text === '/?') {
    const row = (c, d) => `${color.accent(pad(c, 24))}${color.muted(d)}`;
    console.log(
      box(
        [
          row('/model <nom>', 'changer de modèle (/model codex/default)'),
          row('/models', 'lister les modèles'),
          row('/add skills', 'ouvrir la bibliothèque (9 600+ skills par groupe)'),
          row('/<nom-du-skill> [texte]', 'utiliser un skill installé (Tab complète)'),
          row('/skills [mot]', 'chercher parmi tes skills installés'),
          row('/theme [nom]', 'changer de thème, ou les lister'),
          row('/theme set <rôle> <couleur>', 'ta couleur, ex. /theme set accent orange'),
          row('/clear', 'effacer l\'écran'),
          row('/exit', 'quitter (Ctrl+C marche aussi)'),
        ],
        { title: 'Commandes du chat', paint: color.muted },
      ),
    );
    return {};
  }
  if (/^\/(add|ajouter)\s+skills?$/i.test(text) || /^\/skills\s+(add|browse|catalog|catalogue)$/i.test(text) || text === '/library') {
    await openLibrary();
    return {};
  }
  if (/^\/theme(\s|$)/.test(text)) {
    const parts = text.slice(6).trim().split(/\s+/).filter(Boolean);
    try {
      if (!parts.length) cmdTheme({ _: ['list'], flags: {} });
      else if (parts[0] === 'set') {
        setColor(parts[1], parts[2]);
        console.log(`  ${OK} ${parts[1]} = ${parseColor(parts[2])}`);
      } else if (parts[0] === 'reset') {
        resetTheme();
        console.log(`  ${OK} thème par défaut`);
      } else {
        setTheme(parts[0]);
        console.log(`  ${OK} thème « ${parts[0]} »`);
      }
    } catch (e) {
      console.log(`  ${KO} ${e.message}`);
    }
    return {};
  }
  if (text === '/clear') {
    process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
    return {};
  }
  if (/^\/skills(\s|$)/.test(text)) {
    const f = text.slice(7).trim().toLowerCase();
    const list = [...skillIndex().values()].filter((s) => !f || s.id.includes(f) || s.description.toLowerCase().includes(f));
    console.log(list.slice(0, 40).map((s) => `  @${pad(s.id, 34)} ${color.dim(s.description.slice(0, 70))}`).join('\n') || '  aucun');
    console.log(color.dim('  écris @nom-du-skill dans ton message pour le charger'));
    return {};
  }
  if (text === '/models') {
    const all = await allModels();
    console.log(all.slice(0, 40).map((m) => '  ' + m.id).join('\n'));
    return {};
  }
  if (/^\/model(\s|$)/.test(text)) {
    const spec = text.slice(6).trim();
    if (!spec) {
      console.log(`  modèle actuel : ${current}`);
      return {};
    }
    try {
      const id = (await resolve(spec)).id;
      meta.model = id;
      console.log(`  ${OK} modèle : ${id}`);
      return { model: id };
    } catch (e) {
      console.log(`  ${KO} ${e.message}`);
      return {};
    }
  }
  // /nom-du-skill [texte] : chaque skill installé a son slash
  const sm = text.match(/^\/([\w.-]+)(?:\s+([\s\S]*))?$/);
  if (sm) {
    const id = sm[1].toLowerCase();
    if (!skillIndex().has(id)) {
      console.log(`  ${KO} « /${sm[1]} » n'est ni une commande ni un skill installé. /aide pour les commandes, /add skills pour en ajouter.`);
      return {};
    }
    text = `@${id} ${sm[2] || 'Applique ce skill à ma demande.'}`;
  }
  const msg = userMessage(text);
  if (msg.skills) console.log(color.dim(`  skills chargés : ${msg.skills.join(', ')}`));
  meta.messages.push(msg);
  try {
    const r = await showAnswer((onToken) => callModel(current, meta.messages, { cwd: session.dir, onToken }));
    console.log(color.muted(`  ${r.id} · ${fmtMs(r.ms)}\n`));
    meta.messages.push({ role: 'assistant', content: r.text, model: r.id });
  } catch (e) {
    meta.messages.pop();
    console.log(`  ${KO} ${color.err(stripAnsi(e.message).split('\n').slice(0, 5).join('\n  '))}\n`);
  }
  saveSession(session);
  return {};
}

async function chatLoop(session, startModel) {
  let current = startModel;
  const { meta } = session;
  console.log(banner({ version: VERSION, model: current, cwd: session.dir, hint: '/aide pour les commandes · Ctrl+C pour quitter' }));
  console.log();
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
    history: loadPromptHistory(),
    completer: chatCompleter,
  });
  activeRl = rl;
  // La couleur de l'invite est relue à chaque fois : /theme la change en direct
  const setPrompt = () => rl.setPrompt(color.accent(glyph().prompt) + ' ');
  setPrompt();
  const queue = [];
  let closed = false;
  let wake = null;
  rl.on('line', (l) => {
    savePromptLine(l);
    queue.push(l);
    wake?.();
  });
  rl.on('close', () => {
    closed = true;
    wake?.();
  });
  const showPrompt = () => {
    if (closed) return;
    setPrompt();
    console.log(rule(current));
    rl.prompt();
  };
  showPrompt();

  for (;;) {
    while (!queue.length && !closed) await new Promise((r) => (wake = r));
    if (!queue.length) break;
    const text = queue.shift().trim();
    if (text === '/exit' || text === '/quit') break;
    if (text) {
      const out = await chatTurn(session, text, current);
      if (out.model) current = out.model;
    }
    showPrompt();
  }
  rl.close();
  saveSession(session);
}
async function cmdChat(args) {
  const model = (await resolve(args.flags.model || (await defaultModel()))).id;
  const session = createSession({ title: args._.join(' ') || 'chat', model });
  await chatLoop(session, model);
}

async function cmdResume(args) {
  const all = listSessions().filter((s) => s.meta.messages?.length || s.meta.title);
  const want = args._[0];
  const found = want ? all.find((s) => s.name.includes(want)) : all[0];
  if (!found) throw new Error('Aucune session trouvée. Voir : hub-cli sessions');
  const session = loadSession(found.dir);
  const model = session.meta.model || (await defaultModel());
  console.log(color.dim(`Reprise de ${found.name} (${session.meta.messages.length} messages)`));
  await chatLoop(session, model);
}

// Demande un oui avant une écriture ou une commande ; « t » = tout autoriser jusqu'à la fin de la tâche
function makeConfirm() {
  let always = false;
  return async (tool, summary) => {
    if (always) return true;
    if (!process.stdin.isTTY) return false;
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ans = await new Promise((res) => rl.question(`  ${color.warn('?')} Autoriser ${color.bold(color.text(tool))} ${color.muted(String(summary).slice(0, 100))} ${color.muted('[o]ui / [N]on / [t]out')} `, res));
    rl.close();
    if (/^t/i.test(ans.trim())) always = true;
    return /^(o|y|t)/i.test(ans.trim());
  };
}

async function cmdRun(args) {
  let task = args._.join(' ').trim();
  const piped = await readStdin();
  if (piped) task = task ? `${task}\n\n${piped}` : piped;
  if (!task) throw new Error('Donne une tâche : hub-cli run "répare le bug du login" -m codex/default --dir C:\\projet');
  const r = await resolve(args.flags.model || (await defaultModel()));
  const cwd = path.resolve(args.flags.dir || process.cwd());
  if (!fs.existsSync(cwd)) throw new Error(`Dossier introuvable : ${cwd}`);
  const mode = args.flags.readonly ? 'readonly' : args.flags.yolo ? 'full' : 'write';

  const first = userMessage(task);
  if (first.skills) console.error(color.dim(`Skills chargés : ${first.skills.join(', ')}`));
  const expanded = expand([first])[0].content;
  const session = createSession({ title: 'run ' + task, model: r.id });
  Object.assign(session.meta, { kind: 'run', workdir: cwd, mode });
  session.meta.messages.push(first);
  const modeLabel = mode === 'readonly' ? 'lecture seule' : mode === 'full' ? 'accès complet' : 'écriture autorisée';
  console.error(`${chip(mode === 'full' ? 'warn' : mode === 'readonly' ? 'ok' : 'accent', modeLabel)} ${color.bold(color.text(r.id))} ${color.muted('· ' + (r.provider.agent ? r.provider.label : 'agent hub-cli') + ' · ' + cwd)}\n`);

  const t0 = Date.now();
  let text;
  try {
    if (r.provider.agent) {
      const sp = startSpinner('Travail en cours');
      try {
        text = await r.provider.agent(r.model, expanded, { cwd, mode, onOutput: () => {} });
      } finally {
        sp.stop();
      }
      console.log(renderMarkdown(text, { bullet: true }));
    } else {
      const out = await runAgent({
        provider: r.provider,
        model: r.model,
        task: expanded,
        cwd,
        permission: args.flags.readonly ? 'readonly' : args.flags.yolo ? 'yolo' : 'ask',
        confirm: makeConfirm(),
        log: (l) => console.log(l),
      });
      text = out.text;
    }
  } finally {
    if (text) session.meta.messages.push({ role: 'assistant', content: text, model: r.id });
    saveSession(session);
  }
  console.error(color.muted(`\n  ${r.id} · ${fmtMs(Date.now() - t0)} · session ${path.basename(session.dir)}`));
}

function cmdHistory(args) {
  const term = args._.join(' ').toLowerCase();
  const all = listSessions();
  const rows = [];
  for (const s of all) {
    const msgs = s.meta.messages || [];
    const text = msgs.map((m) => m.content).join('\n');
    if (term && !(text.toLowerCase().includes(term) || (s.meta.title || '').toLowerCase().includes(term))) continue;
    const firstUser = (msgs.find((m) => m.role === 'user')?.content || s.meta.title || '').replace(/\s+/g, ' ').slice(0, 70);
    rows.push({ s, firstUser, msgs });
  }
  if (!rows.length) return console.log(color.dim(term ? `  Rien trouvé pour « ${term} ».` : '  Aucune session pour l\'instant.'));
  for (const { s, firstUser, msgs } of rows.slice(0, args.flags.all ? 1000 : 25)) {
    console.log(`  ${color.cyan(pad(s.name.slice(0, 16), 17))}${pad(color.dim(s.meta.kind === 'run' ? 'agent' : 'chat'), 14)}${pad(color.dim(s.meta.model || '?'), 34)}${firstUser}`);
    if (term) {
      const hit = msgs.find((m) => m.content.toLowerCase().includes(term));
      if (hit) {
        const i = hit.content.toLowerCase().indexOf(term);
        console.log(color.dim(`      … ${hit.content.slice(Math.max(0, i - 50), i + 90).replace(/\s+/g, ' ')} …`));
      }
    }
  }
  console.log(color.dim(`\n  ${rows.length} session(s) · hub-cli resume <début du nom> pour reprendre · --all pour tout voir`));
}

function cmdSessions() {
  const all = listSessions().slice(0, 30);
  if (!all.length) return console.log(color.dim('  Aucune session pour l\'instant.'));
  for (const s of all) console.log(`  ${pad(s.name, 48)} ${color.dim(`${s.meta.messages.length} msg · ${s.meta.model || '?'}`)}`);
}

// Un faux échange pour juger les couleurs d'un coup d'œil
function themePreview() {
  const g = glyph();
  console.log(banner({ version: VERSION, model: 'codex/default', cwd: process.cwd(), hint: 'aperçu du thème « ' + theme.name + ' »' }));
  console.log();
  console.log(rule('codex/default'));
  console.log(`${color.accent(g.prompt)} ${color.text('explique-moi ce dossier')}`);
  console.log(renderMarkdown('## Résumé\nVoici ce que j\'ai trouvé :\n- le fichier **cli.js** est le point d\'entrée\n- la config est dans `mcp.json`\n\n```js\nconsole.log("bonjour");\n```\n> une citation discrète', { bullet: true }));
  console.log(`${color.accent(g.dot)} ${color.bold('read_file')} ${color.muted('src/cli.js')}`);
  console.log(`  ${color.muted(g.branch + ' 120 lignes lues')}`);
  console.log(`${OK} réussi   ${WARN} attention   ${KO} erreur   ${color.muted('discret')}   ${chip('accent', 'badge')}`);
  console.log(color.muted(`  codex/default · 2.1 s\n`));
}

function cmdTheme(args) {
  const sub = args._[0];
  if (!sub || sub === 'list') {
    const w = Math.max(...Object.keys(THEMES).map((n) => n.length)) + 2;
    for (const [name, colors] of Object.entries(THEMES)) {
      const on = name === theme.name;
      console.log(`  ${on ? color.accent(glyph().dot) : ' '} ${pad(on ? color.bold(name) : name, w)} ${swatch(colors)}  ${gradient('hub-cli', colors.accent, colors.accent2)}`);
    }
    const ov = Object.entries(theme.overrides);
    if (ov.length) console.log(color.muted(`\n  personnalisé : ${ov.map(([k, v]) => `${k} ${v}`).join(' · ')}`));
    console.log(color.muted('\n  hub-cli theme use <nom>            changer de thème'));
    console.log(color.muted('  hub-cli theme set <rôle> <couleur>  ex. theme set accent #ff6600  ou  theme set accent orange'));
    console.log(color.muted(`  rôles : ${Object.keys(ROLES).join(', ')}`));
    console.log(color.muted('  hub-cli theme preview · theme reset · theme ascii on|off'));
    return;
  }
  if (sub === 'use') {
    if (!args._[1]) throw new Error('Quel thème ? ' + Object.keys(THEMES).join(', '));
    setTheme(args._[1]);
    console.log(`${OK} thème « ${args._[1]} » enregistré`);
    return themePreview();
  }
  if (sub === 'set') {
    if (!args._[1] || !args._[2]) throw new Error('hub-cli theme set <rôle> <couleur>   rôles : ' + Object.keys(ROLES).join(', '));
    setColor(args._[1], args._[2]);
    console.log(`${OK} ${args._[1]} = ${parseColor(args._[2])}`);
    return themePreview();
  }
  if (sub === 'preview') return themePreview();
  if (sub === 'reset') {
    resetTheme();
    return console.log(`${OK} thème par défaut rétabli (${theme.name})`);
  }
  if (sub === 'ascii') {
    setAscii(args._[1] !== 'off');
    return console.log(`${OK} bordures ${theme.ascii ? 'en ASCII simple (+ - |)' : 'arrondies'}`);
  }
  throw new Error('Sous-commandes theme : list, use <nom>, set <rôle> <couleur>, preview, reset, ascii on|off');
}

async function cmdSkills(args) {
  const sub = args._[0];
  if (sub === 'catalog') return catalogCommand(args);
  if (['search', 'browse', 'add', 'info', 'remove', 'uninstall', 'installed', 'new'].includes(sub)) {
    await libraryCommand(args);
    skillCache = undefined;
    return;
  }
  if (sub === 'sync') {
    const r = syncSkills({ dry: Boolean(args.flags.dry) });
    const dry = args.flags.dry ? color.dim(' (simulation, rien écrit)') : '';
    console.log(`${OK} ${r.total} skills au total${dry}`);
    console.log(`  ajoutés pour OpenCode : ${r.added.length}   déjà présents : ${r.kept}   retirés : ${r.removed.length}`);
    for (const a of r.added) console.log(color.dim('    + ' + a));
    console.log(`  config OpenCode (${opencodeConfigPath()}) : ${r.config}`);
    return;
  }
  const idx = skillIndex();
  if (sub === 'show') {
    const s = idx.get(args._[1]);
    if (!s) throw new Error(`Skill inconnu : ${args._[1] || '(vide)'}`);
    console.log(`${color.bold(s.id)} ${color.dim('· ' + s.source + ' · ' + s.dir)}\n${color.dim(s.description)}\n\n${loadSkillBody(s)}`);
    return;
  }
  const f = (sub || '').toLowerCase();
  const { skills, duplicates } = scanAll();
  const list = skills.filter((s) => !f || s.id.includes(f) || s.description.toLowerCase().includes(f));
  const bySource = {};
  for (const s of skills) bySource[s.source] = (bySource[s.source] || 0) + 1;
  for (const s of list) console.log(`  ${pad(color.bold('@' + s.id), 40)} ${pad(color.dim(s.source), 22)} ${s.description.slice(0, 60)}`);
  console.log(`\n  ${list.length}/${skills.length} skills · ` + Object.entries(bySource).map(([k, v]) => `${k} ${v}`).join(' · '));
  if (duplicates.length) console.log(color.dim(`  ${duplicates.length} doublons ignorés (le premier gagne)`));
  console.log(color.dim(`  hub-cli skills show <id> · hub-cli skills sync (vers OpenCode) · écris @id dans un message`));
}

async function cmdUse(args) {
  const spec = args._[0];
  if (!spec) return console.log(`  modèle par défaut : ${await defaultModel()}`);
  const r = await resolve(spec);
  setConfig({ defaultModel: r.id });
  console.log(`${OK} modèle par défaut : ${r.id}`);
}

export async function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._.shift();
  if (args.flags.version) return console.log(VERSION);
  if (args.flags.help || cmd === 'help') return help();
  try {
    switch (cmd) {
      case undefined:
        console.log(banner({ version: VERSION, model: await defaultModel(), cwd: process.cwd(), hint: 'hub-cli chat pour discuter · hub-cli help pour tout voir' }));
        console.log();
        await cmdAccounts();
        break;
      case 'accounts':
      case 'status':
        await cmdAccounts();
        break;
      case 'models':
        await cmdModels(args);
        break;
      case 'login':
        await cmdLogin(args);
        break;
      case 'logout':
        cmdLogout(args);
        break;
      case 'ask':
        await cmdAsk(args);
        break;
      case 'chat':
        await cmdChat(args);
        break;
      case 'resume':
        await cmdResume(args);
        break;
      case 'sessions':
        cmdSessions();
        break;
      case 'use':
        await cmdUse(args);
        break;
      case 'skills':
        await cmdSkills(args);
        break;
      case 'theme':
      case 'couleurs':
        cmdTheme(args);
        break;
      case 'run':
      case 'agent':
        await cmdRun(args);
        break;
      case 'mcp':
        await cmdMcp(args, opencodeBin());
        break;
      case 'history':
      case 'historique':
        cmdHistory(args);
        break;
      default:
        console.error(`${KO} Commande inconnue : ${cmd}\n`);
        help();
        process.exitCode = 1;
    }
  } catch (e) {
    console.error(`${KO} ${stripAnsi(e.message)}`);
    process.exitCode = 1;
  }
}
