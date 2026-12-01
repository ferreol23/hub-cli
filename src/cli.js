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
import { chatPrint, chatPrompt, toolCall, toolResult } from './ui/chat.js';
import { runSessionPicker } from './ui/sessions.js';
import { catalogCommand, libraryCommand } from './library/cmd.js';
import { isCustomCommand, expandCommand } from './features/custom-commands.js';
import { expandMentions } from './features/mentions.js';
import { runBang } from './features/shell-bang.js';
import { compactMessages, statusReport, costReport, estimateTokens } from './features/context.js';
import { buildInitPrompt, loadProjectMemory } from './features/init.js';
import { cycleMode, PLAN_SYSTEM_PROMPT } from './features/plan-mode.js';
import { listAgents, runSubagent } from './features/subagents.js';

const VERSION = '0.6.0';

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
${L('hub-cli', 'ouvrir l’app interactive')}
${L('/hub-cli', 'aide et liste des commandes dans l’app')}

${color.bold(color.accent('Fournisseurs'))}  codex  claude  oc (OpenCode)  higgsfield  anthropic  openai  google  xai  openrouter
${color.bold(color.accent('Modèles'))}       fournisseur/modèle, par exemple ${color.accent2('codex/default')}, ${color.accent2('oc/opencode/big-pickle')}, ${color.accent2('claude/sonnet')}
${color.bold(color.accent('Dans l’app'))}    /hub-cli pour l’aide · toutes les fonctions sont accessibles depuis la saisie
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
  const ready = rows.filter((r) => r.s.ok).length;
  const filled = Math.round((ready / Math.max(rows.length, 1)) * 16);
  const gauge = color.text('━'.repeat(filled)) + color.border('─'.repeat(16 - filled));
  const cards = rows.map(({ p, s }) =>
    `${s.ok ? color.text('●') : color.muted('○')} ${color.bold(p.id.padEnd(14))} ${pad(color.muted(p.label), 22)} ${color.muted(s.detail)}`,
  );
  console.log(box([
    `${color.bold(`${ready}/${rows.length}`)} ${color.muted('comptes prêts')}  ${gauge}`,
    '',
    ...cards,
  ], { title: 'Comptes connectés', paint: color.border }));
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

async function callModel(spec, messages, { cwd, onToken, signal, system = SYSTEM } = {}) {
  const r = await resolve(spec);
  const t0 = Date.now();
  const payload = expand(messages);
  if (r.provider.kind === 'cli' && system && payload.length) {
    const lastUser = payload.findLastIndex((message) => message.role === 'user');
    if (lastUser >= 0) payload[lastUser] = { ...payload[lastUser], content: `${system}\n\n${payload[lastUser].content}` };
  }
  const text = await r.provider.ask(r.model, payload, { cwd, onToken, signal, system });
  return { id: r.id, text, ms: Date.now() - t0 };
}

// Attente animée, puis la réponse en Markdown rendu (au fil de l'eau si le modèle le permet)
async function showAnswer(run, interruptible = false) {
  const sp = startSpinner(undefined, { interruptible });
  const controller = new AbortController();
  const interruption = interruptible && new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
  });
  const stopOnEscape = (_, key) => {
    if (key?.name === 'escape') controller.abort(new Error('Affichage interrompu.'));
  };
  if (interruptible) process.stdin.on('keypress', stopOnEscape);
  const md = new MdStream((s) => process.stdout.write(s));
  let streamed = false;
  try {
    const answer = run((t) => {
      if (controller.signal.aborted) return;
      if (!streamed) {
        sp.stop();
        streamed = true;
      }
      md.write(t);
    }, controller.signal);
    const r = interruptible ? await Promise.race([answer, interruption]) : await answer;
    sp.stop();
    if (!streamed) md.write(r.text);
    md.end();
    return r;
  } finally {
    if (interruptible) process.stdin.off('keypress', stopOnEscape);
    sp.stop();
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
let confirmingInput = false;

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
  chatPrint(color.muted(`  ${skillIndex().size} skills disponibles : tape / puis Tab pour les voir.`));
}

async function openSessionPicker(workdir = process.cwd()) {
  if (!activeRl?.terminal) return { action: 'quit', reason: 'pas de terminal interactif' };
  const rl = activeRl;
  const tempDir = fs.mkdtempSync(path.join(DATA_DIR, '.session-picker-'));
  const resultFile = path.join(tempDir, 'result.json');
  rl.pause();
  try {
    await new Promise((resolveP) => {
      const child = spawn(process.execPath, [process.argv[1], 'sessions-picker', resultFile, workdir], { stdio: 'inherit' });
      child.on('close', resolveP);
      child.on('error', resolveP);
    });
    return fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, 'utf8')) : { action: 'quit' };
  } finally {
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    rl.resume();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

// Complétion par Tab des lignes qui commencent par « / » : commandes + tous les skills installés
const CHAT_HELP = {
  '/hub-cli': 'Afficher cette aide',
  '/aide': 'Afficher les commandes',
  '/add skills': 'Ouvrir la bibliothèque de skills',
  '/accounts': 'Voir les comptes connectés',
  '/agent': 'Lancer un sous-agent sur une tâche précise',
  '/agents': 'Lister les sous-agents disponibles',
  '/ask': 'Poser une question à plusieurs modèles',
  '/compact': 'Résumer l’historique pour libérer le contexte',
  '/cost': 'Voir les compteurs disponibles (sans estimer de prix)',
  '/exit': 'Quitter hub-cli',
  '/history': 'Rechercher dans les anciennes conversations',
  '/init': 'Analyser le projet et préparer ses consignes',
  '/login': 'Connecter un fournisseur ou ajouter une clé',
  '/logout': 'Retirer une clé enregistrée',
  '/mcp': 'Gérer les serveurs MCP',
  '/model': 'Changer de modèle',
  '/models': 'Lister les modèles',
  '/new': 'Démarrer une nouvelle conversation',
  '/plan': 'Basculer le mode plan (lecture seule)',
  '/resume': 'Rechercher et reprendre une session',
  '/run': 'Lancer un agent sur un dossier',
  '/sessions': 'Reprendre ou créer une conversation',
  '/skills': 'Chercher un skill installé',
  '/status': 'Voir le modèle, le dossier et la session',
  '/theme': 'Choisir un thème',
  '/use': 'Choisir le modèle par défaut',
  '/clear': 'Effacer l’écran',
};
const CHAT_COMMANDS = Object.keys(CHAT_HELP);
function chatCompleter(line) {
  if (!line.startsWith('/')) return [[], line];
  const all = [...CHAT_COMMANDS, ...[...skillIndex().keys()].map((id) => '/' + id)];
  const hits = all.filter((c) => c.startsWith(line));
  return [hits.length ? hits : all.filter((c) => c.includes(line.slice(1))).slice(0, 30), line];
}

// Un tour de conversation : commande /… ou message à envoyer au modèle
async function chatTurn(session, text, current) {
  const { meta } = session;
  const slash = text.match(/^\/([\w.-]+)(?:\s+([\s\S]*))?$/);
  const command = slash?.[1]?.toLowerCase();
  const tail = slash?.[2]?.trim() || '';
  const commandArgs = (s = tail) => parseArgs(s.match(/"[^"]*"|'[^']*'|\S+/g)?.map((v) => v.replace(/^["']|["']$/g, '')) || []);
  if (command === 'hub-cli' || command === 'aide' || command === 'help' || text === '/?') {
    const rows = Object.entries(CHAT_HELP).map(([name, description]) => `${color.text(name.padEnd(19))} ${color.muted(description)}`);
    rows.push(`${color.text('/<skill> [demande]')} ${color.muted('Appeler un skill installé')}`);
    rows.push(`${color.text('@fichier')} ${color.muted('Ajouter le contenu d’un fichier au message')}`);
    rows.push(`${color.text('!commande')} ${color.muted('Exécuter explicitement une commande shell')}`);
    rows.push(`${color.text('Shift+Tab')} ${color.muted('Changer le mode de permission')}`);
    console.log(box(rows, { title: 'hub-cli · commandes', paint: color.border }));
    return {};
  }
  if (command === 'accounts' || command === 'status') {
    if (command === 'accounts') await cmdAccounts();
    else chatPrint(statusReport(meta, meta.messages || []));
    return {};
  }
  if (command === 'cost') {
    chatPrint(costReport(meta.usage || {}));
    return {};
  }
  if (command === 'models') {
    await cmdModels(commandArgs());
    return {};
  }
  if (command === 'login') {
    await cmdLogin(commandArgs());
    return {};
  }
  if (command === 'logout') {
    cmdLogout(commandArgs());
    return {};
  }
  if (command === 'ask') {
    await cmdAsk(commandArgs());
    return {};
  }
  if (command === 'resume') {
    if (!activeRl?.terminal) {
      cmdSessions();
      return {};
    }
    const picked = await openSessionPicker(meta.workdir || process.cwd());
    if (picked.action === 'resume') {
      const resumed = loadSession(picked.dir);
      resumed.meta.messages ||= [];
      chatPrint(`Session reprise : ${resumed.meta.title || path.basename(resumed.dir)}`);
      return { session: resumed, model: resumed.meta.model || current };
    }
    if (picked.action === 'new') {
      const next = createSession({ title: 'chat', model: current });
      next.meta.workdir = meta.workdir || process.cwd();
      saveSession(next);
      chatPrint('Nouvelle conversation.');
      return { session: next };
    }
    return {};
  }
  if (command === 'new') {
    const next = createSession({ title: tail || 'chat', model: current });
    next.meta.workdir = meta.workdir || process.cwd();
    saveSession(next);
    chatPrint('Nouvelle conversation.');
    return { session: next };
  }
  if (command === 'sessions') {
    const picked = await openSessionPicker(meta.workdir || process.cwd());
    if (picked.action === 'resume') {
      const resumed = loadSession(picked.dir);
      resumed.meta.messages ||= [];
      chatPrint(`Session reprise : ${resumed.meta.title || path.basename(resumed.dir)}`);
      return { session: resumed, model: resumed.meta.model || current };
    }
    if (picked.action === 'new') {
      const next = createSession({ title: 'chat', model: current });
      next.meta.workdir = meta.workdir || process.cwd();
      saveSession(next);
      chatPrint('Nouvelle conversation.');
      return { session: next };
    }
    if (!activeRl?.terminal) cmdSessions();
    return {};
  }
  if (command === 'use') {
    await cmdUse(commandArgs());
    return {};
  }
  if (command === 'skills') {
    await cmdSkills(commandArgs());
    return {};
  }
  if (command === 'mcp') {
    await cmdMcp(commandArgs(), opencodeBin());
    return {};
  }
  if (command === 'history') {
    cmdHistory(commandArgs());
    return {};
  }
  if (command === 'run') {
    const args = commandArgs();
    if (!args.flags.dir) args.flags.dir = meta.workdir || process.cwd();
    if (!args.flags.model) args.flags.model = current;
    if (meta.mode === 'plan') args.flags.readonly = true;
    if (meta.mode === 'auto-accept') args.flags.yolo = true;
    await cmdRun(args);
    return {};
  }
  if (command === 'agents') {
    chatPrint(listAgents(meta.workdir || process.cwd()).map((agent) => `  ${color.text(agent.name)}  ${color.muted(agent.description)}`).join('\n'));
    return {};
  }
  if (command === 'agent' || command === 'subagent') {
    const match = tail.match(/^([\w.-]+)\s+([\s\S]+)$/);
    if (!match) {
      chatPrint('Utilisation : /agent <nom> <tâche> · /agents pour la liste');
      return {};
    }
    const resolved = await resolve(current);
    const result = await runSubagent({
      agent: match[1], task: match[2], cwd: meta.workdir || process.cwd(),
      provider: resolved.provider, model: resolved.model, permission: meta.mode === 'plan' ? 'readonly' : meta.mode === 'auto-accept' ? 'full' : 'ask',
      confirm: makeConfirm(),
    });
    chatPrint(result || '(aucun résultat)');
    return {};
  }
  if (command === 'compact') {
    const summarized = await compactMessages(meta.messages || [], async (older) => {
      const result = await callModel(current, [
        { role: 'user', content: `Résume fidèlement le contexte suivant en français, en gardant décisions, faits et tâches en cours :\n\n${older.map((m) => `${m.role}: ${m.content}`).join('\n\n')}` },
      ], { cwd: session.dir });
      return result.text;
    });
    meta.messages = summarized;
    saveSession(session);
    chatPrint('Historique résumé.');
    return {};
  }
  if (command === 'init') {
    meta.projectMemory = loadProjectMemory(meta.workdir || process.cwd());
    text = buildInitPrompt(meta.workdir || process.cwd());
    chatPrint('Analyse du projet demandée. Je proposerai un HUB.md ; rien ne sera écrit sans validation.');
  }
  if (command === 'plan') {
    meta.mode = meta.mode === 'plan' ? 'normal' : 'plan';
    chatPrint(meta.mode === 'plan' ? PLAN_SYSTEM_PROMPT : `Mode : ${meta.mode}`);
    return {};
  }
  if (text.startsWith('!')) {
    const result = await runBang(text, meta.workdir || process.cwd());
    text = `Commande shell exécutée : ${text}\nCode de sortie : ${result.code}\n\nRésultat :\n${result.output}`;
  }
  const builtinCommands = new Set(Object.keys(CHAT_HELP).map((name) => name.slice(1)));
  const custom = slash
    && !/^\/(?:add|ajouter)\s+skills?$/i.test(text)
    && text !== '/library'
    && isCustomCommand(command, builtinCommands, new Set(skillIndex().keys()))
    && expandCommand(command, tail, meta.workdir || process.cwd());
  if (custom) text = custom;
  if (text === '/aide' || text === '/help' || text === '/?') {
    const row = (c, d) => `${color.text(c)}  ${color.muted(d)}`;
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
      if (!parts.length) {
        chatPrint(color.text(`Thème actuel : ${theme.name}`));
        for (const [name, colors] of Object.entries(THEMES)) console.log(`  ${swatch(colors)}  ${name}`);
        chatPrint(color.muted('/theme <nom> · /theme reset · /theme set <rôle> <couleur>'));
      } else if (parts[0] === 'set') {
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
      chatPrint(`  ${KO} ${e.message}`);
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
    chatPrint(list.slice(0, 40).map((s) => `  @${s.id}  ${color.dim(s.description.slice(0, 70))}`).join('\n') || '  aucun');
    chatPrint(color.dim('  Écris @nom-du-skill dans ton message pour le charger.'));
    return {};
  }
  if (text === '/models') {
    const all = await allModels();
    chatPrint(all.slice(0, 40).map((m) => '  ' + m.id).join('\n'));
    return {};
  }
  if (/^\/model(\s|$)/.test(text)) {
    const spec = text.slice(6).trim();
    if (!spec) {
      chatPrint(`  modèle actuel : ${current}`);
      return {};
    }
    try {
      const id = (await resolve(spec)).id;
      meta.model = id;
      chatPrint(`  ${OK} modèle : ${id}`);
      return { model: id };
    } catch (e) {
      chatPrint(`  ${KO} ${e.message}`);
      return {};
    }
  }
  // /nom-du-skill [texte] : chaque skill installé a son slash
  const sm = text.match(/^\/([\w.-]+)(?:\s+([\s\S]*))?$/);
  if (sm) {
    const id = sm[1].toLowerCase();
    if (!skillIndex().has(id)) {
      chatPrint(`  ${KO} « /${sm[1]} » n'est ni une commande ni un skill installé. /aide pour les commandes, /add skills pour en ajouter.`);
      return {};
    }
    text = `@${id} ${sm[2] || 'Applique ce skill à ma demande.'}`;
  }
  const expanded = expandMentions(text, meta.workdir || process.cwd());
  text = expanded.text;
  const msg = userMessage(text);
  if (expanded.files.length) chatPrint(color.muted(`Fichiers ajoutés : ${expanded.files.join(', ')}`));
  for (const id of msg.skills || []) {
    console.log(toolCall('Skill', id));
    console.log(toolResult(skillIndex().get(id)?.description || 'Skill sélectionné'));
  }
  meta.messages.push(msg);
  if (meta.title === 'chat') meta.title = text.replace(/\s+/g, ' ').trim().slice(0, 60) || 'chat';
  try {
    const system = [SYSTEM, meta.projectMemory, meta.mode === 'plan' ? PLAN_SYSTEM_PROMPT : ''].filter(Boolean).join('\n\n');
    const r = await showAnswer((onToken, signal) => callModel(current, meta.messages, { cwd: meta.workdir || process.cwd(), onToken, signal, system }), activeRl?.terminal);
    chatPrint(color.muted(`  ${r.id} · ${fmtMs(r.ms)}\n`));
    meta.messages.push({ role: 'assistant', content: r.text, model: r.id });
  } catch (e) {
    meta.messages.pop();
    chatPrint(`  ${KO} ${color.err(stripAnsi(e.message).split('\n').slice(0, 5).join('\n  '))}\n`);
  }
  saveSession(session);
  return {};
}

async function chatLoop(session, startModel) {
  let current = startModel;
  let meta = session.meta;
  console.log(banner({ version: VERSION, model: current, cwd: meta.workdir || process.cwd() }));
  console.log();
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    history: loadPromptHistory(),
    completer: chatCompleter,
  });
  activeRl = rl;
  const prompt = chatPrompt(rl,
    () => ({
      model: current, dir: meta.workdir || process.cwd(),
      permission: `${meta.mode === 'plan' ? 'plan' : meta.mode === 'auto-accept' ? 'auto' : current.startsWith('codex/') ? 'lecture seule' : ['claude', 'oc'].includes(current.split('/')[0]) ? 'droits du CLI' : 'sans outils'} · ~${estimateTokens(meta.messages || [])} tok`,
    }),
    (line, limit) => chatCompleter(line)[0].slice(0, limit).map(cmd => [cmd, CHAT_HELP[cmd] || skillIndex().get(cmd.slice(1))?.description || 'Skill installé']),
  );
  const queue = [];
  let closed = false;
  let wake = null;
  const cyclePermissionMode = (_, key) => {
    if (key?.name !== 'tab' || !key.shift) return;
    meta.mode = cycleMode(meta.mode || 'normal');
    chatPrint(`Mode : ${meta.mode}`);
    showPrompt();
  };
  process.stdin.on('keypress', cyclePermissionMode);
  rl.on('line', (l) => {
    if (confirmingInput) return;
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
    prompt();
  };
  showPrompt();

  for (;;) {
    while (!queue.length && !closed) await new Promise((r) => (wake = r));
    if (!queue.length) break;
    const text = queue.shift().trim();
    if (text === '/exit' || text === '/quit') break;
    if (text) {
      try {
        const out = await chatTurn(session, text, current);
        if (out.session) {
          session = out.session;
          meta = session.meta;
        }
        if (out.model) current = out.model;
        if (out.exit) break;
      } catch (e) {
        chatPrint(`  ${KO} ${color.err(stripAnsi(e.message).split('\n').slice(0, 5).join('\n  '))}\n`);
      }
    }
    showPrompt();
  }
  rl.close();
  process.stdin.off('keypress', cyclePermissionMode);
  activeRl = null;
  saveSession(session);
}
async function cmdChat(args) {
  const model = (await resolve(args.flags.model || (await defaultModel()))).id;
  const session = createSession({ title: args._.join(' ') || 'chat', model });
  session.meta.workdir = path.resolve(args.flags.dir || process.cwd());
  saveSession(session);
  await chatLoop(session, model);
}

async function cmdResume(args) {
  const all = listSessions().filter((s) => s.meta.messages?.length);
  const want = args._[0];
  const found = want ? all.find((s) => s.name.toLowerCase().includes(want.toLowerCase()) || s.meta.title?.toLowerCase().includes(want.toLowerCase())) : all[0];
  if (!found) throw new Error('Aucune session trouvée. Voir : hub-cli sessions');
  const session = loadSession(found.dir);
  session.meta.messages ||= [];
  const model = session.meta.model || (await defaultModel());
  console.log(color.dim(`Reprise de ${session.meta.title || found.name} (${session.meta.messages.length} messages)`));
  await chatLoop(session, model);
}

// Demande un oui avant une écriture ou une commande ; « t » = tout autoriser jusqu'à la fin de la tâche
function makeConfirm() {
  let always = false;
  return async (tool, summary) => {
    if (always) return true;
    if (!process.stdin.isTTY) return false;
    const question = `  ${color.warn('?')} Autoriser ${color.bold(color.text(tool))} ${color.muted(String(summary).slice(0, 100))} ${color.muted('[o]ui / [N]on / [t]out')} `;
    let ans;
    if (activeRl?.terminal) {
      confirmingInput = true;
      try {
        ans = await new Promise((res) => activeRl.question(question, res));
      } finally {
        confirmingInput = false;
      }
    } else {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      ans = await new Promise((res) => rl.question(question, res));
      rl.close();
    }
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
    console.log(`  ${color.cyan(pad((s.meta.title || s.name).slice(0, 30), 31))}${pad(color.dim(s.meta.kind === 'run' ? 'agent' : 'chat'), 14)}${pad(color.dim(s.meta.model || '?'), 34)}${firstUser}`);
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
  const all = listSessions().filter((session) => session.meta.messages?.length).slice(0, 30);
  if (!all.length) return console.log(color.dim('  Aucune session pour l\'instant.'));
  for (const s of all) console.log(`  ${pad((s.meta.title || s.name).slice(0, 48), 48)} ${color.dim(`${s.meta.messages?.length || 0} msg · ${s.meta.model || '?'}`)}`);
}

async function cmdSessionsPicker(resultFile, workdir) {
  const project = workdir ? path.resolve(workdir).toLowerCase() : null;
  const sessions = listSessions().filter((item) => !project || !item.meta.workdir || path.resolve(item.meta.workdir).toLowerCase() === project);
  const result = await runSessionPicker(sessions);
  if (resultFile && result.action !== 'quit') fs.writeFileSync(resultFile, JSON.stringify(result), 'utf8');
}

// Un faux échange pour juger les couleurs d'un coup d'œil
function themePreview() {
  const g = glyph();
  console.log(banner({ version: VERSION, model: 'codex/default', cwd: process.cwd(), hint: 'aperçu du thème « ' + theme.name + ' »' }));
  console.log();
  console.log(rule('codex/default'));
  console.log(`${color.accent(g.prompt)} ${color.text('explique-moi ce dossier')}`);
  console.log(renderMarkdown('## Résumé\nVoici ce que j\'ai trouvé :\n- le fichier **cli.js** est le point d\'entrée\n- la config est dans `mcp.json`\n\n```js\nconsole.log("bonjour");\n```\n> une citation discrète', { bullet: true }));
  console.log(toolCall('read_file', 'src/cli.js'));
  console.log(toolResult('120 lignes lues'));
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
        await cmdChat(args);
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
      case 'sessions-picker':
        await cmdSessionsPicker(args._[0], args._[1]);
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
