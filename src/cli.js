import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { runAgent } from './agent/loop.js';
import { makeTools } from './agent/tools.js';
import { cmdMcp } from './mcp/cmd.js';
import { opencodeBin } from './providers/cli.js';
import { DATA_DIR, ensureDir, run } from './util.js';
import { spawn } from 'node:child_process';
import { color, OK, KO, WARN, pad, fmtMs, stripAnsi, IS_WIN, which } from './util.js';
import { PROVIDERS, provider, allModels, resolve, defaultModel, setConfig, getConfig } from './registry.js';
import { setKey, removeKey, promptSecret, hasKey, secretsFile } from './secrets.js';
import { createSession, loadSession, saveSession, listSessions, scratchDir, replaySession, restoreChatMessages } from './session.js';

import { scanAll, skillBlock, loadSkillBody, findMentions, sync as syncSkills, opencodeConfigPath, MANAGED_DIR } from './skills.js';

import { THEMES, ROLES, theme, setTheme, setColor, resetTheme, setAscii, swatch, parseColor, chip, gradient } from './ui/theme.js';
import { rule, box, glyph, cols } from './ui/layout.js';
import { MdStream, renderMarkdown } from './ui/markdown.js';
import { startSpinner } from './ui/spinner.js';
import { banner } from './ui/banner.js';
import { chatPrint, chatPrompt, toolCall, toolResult } from './ui/chat.js';
import { runSessionPicker } from './ui/sessions.js';
import { catalogCommand, libraryCommand, packsOf } from './library/cmd.js';
import { loadIndex } from './library/catalog.js';
import { isCustomCommand, expandCommand } from './features/custom-commands.js';
import { expandMentions } from './features/mentions.js';
import { runBang } from './features/shell-bang.js';
import { compactMessages, statusReport, costReport, estimateTokens } from './features/context.js';
import { buildInitPrompt, loadProjectMemory } from './features/init.js';
import { cycleMode, PLAN_SYSTEM_PROMPT } from './features/plan-mode.js';
import { listAgents, runSubagent } from './features/subagents.js';
import { recordUsage, usageLabel } from './features/usage.js';
import { groupSkills } from './features/skill-groups.js';
import { buildSkillPacks } from './features/skill-packs.js';
import { skillPackPrompt, installedSkillPacks } from './features/skill-routing.js';
import { choose } from './ui/choice.js';
import { askConfirmation } from './ui/confirm.js';
import { runToolEntry, toolEntries } from './features/tool-palette.js';
import { supportedEfforts, effortOptions, contextLabel, changeNotice } from './features/model-options.js';

const VERSION = '0.7.0';

let skillCache;
let packCache;
function skillIndex() {
  if (!skillCache) skillCache = new Map(scanAll().skills.map((s) => [s.id, s]));
  return skillCache;
}

// Un message de l'utilisateur : garde les @skill-id cités pour charger leur contenu
function installedPacks() {
  const index = skillIndex();
  if (packCache?.index !== index) packCache = { index, packs: packsForSkills([...index.values()]) };
  return packCache.packs;
}

function packsForSkills(skills) {
  const catalog = loadIndex();
  return installedSkillPacks(skills, buildSkillPacks(skills), catalog ? packsOf(catalog) : []);
}

function userMessage(text) {
  const skills = findMentions(text, skillIndex());
  return skills.length ? { role: 'user', content: text, skills } : { role: 'user', content: text };
}

function expand(messages) {
  const idx = skillIndex();
  return messages.map((m) => {
    const skills = (m.skills || []).filter((id) => idx.has(id)).map((id) => skillBlock(idx.get(id))).join('');
    const pack = m.skillPack ? skillPackPrompt(installedPacks().find((p) => p.id === m.skillPack)) : '';
    return skills || pack ? { ...m, content: skills + pack + '\n' + m.content } : m;
  });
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
${L('hub-cli serve', 'démarrer l’API locale configurée')}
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
    const child = spawn(cmd, args, { stdio: 'inherit', windowsHide: true });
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

async function callModel(spec, messages, { cwd, onToken, onUsage, signal, system = SYSTEM, reasoningEffort, mode } = {}) {
  const r = await resolve(spec);
  const t0 = Date.now();
  const payload = expand(messages);
  if (r.provider.kind === 'cli' && system && payload.length) {
    const lastUser = payload.findLastIndex((message) => message.role === 'user');
    if (lastUser >= 0) payload[lastUser] = { ...payload[lastUser], content: `${system}\n\n${payload[lastUser].content}` };
  }
  const text = await r.provider.ask(r.model, payload, { cwd, onToken, onUsage, signal, system, reasoningEffort, mode });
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
let activePrompt = null;
let confirmingInput = false;
const modelMetadata = new Map();

function notice(meta, text) {
  if (!text) return;
  (meta.events ||= []).push({ text, at: new Date().toISOString(), after: meta.messages.length });
  chatPrint(color.muted(`── ↔ ${text}`));
}

function applyModel(meta, id) {
  if (meta.model === id) return;
  notice(meta, changeNotice('model', meta.model, id));
  meta.model = id;
  const details = modelMetadata.get(id);
  meta.contextWindow = details?.contextWindow;
  meta.efforts = details?.efforts;
  delete meta.effort;
}

async function openChoice(title, items, current, highlighted = current) {
  if (!activeRl?.terminal) {
    chatPrint(items.map((item) => `${item.label}  ${item.detail || ''}`).join('\n'));
    return null;
  }
  return withModal(() => choose({ title, items, current, highlighted }));
}

// clip.exe detects UTF-16LE without a BOM (a BOM would be copied too); the text never goes through a shell.
function copyToClipboard(text) {
  return new Promise((resolveCopy, reject) => {
    const child = spawn(process.platform === 'win32' ? 'clip.exe' : 'pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    child.on('error', reject);
    child.on('close', (code) => code ? reject(new Error('Copie impossible dans le presse-papiers.')) : resolveCopy());
    child.stdin.end(process.platform === 'win32' ? Buffer.from(text, 'utf16le') : text);
  });
}

async function withModal(run) {
  activePrompt?.suspend?.();
  activeRl.pause();
  const listeners = process.stdin.listeners('keypress');
  for (const listener of listeners) process.stdin.off('keypress', listener);
  try {
    return await run();
  } finally {
    for (const listener of listeners) process.stdin.on('keypress', listener);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    activePrompt?.resume?.();
    activeRl.resume();
  }
}

async function pickModel(current, currentEffort) {
  let id = current.split('/')[0];
  let highlighted = current;
  for (;;) {
    if (![...modelMetadata.keys()].some((key) => key.startsWith(id + '/'))) {
      for (const m of await provider(id).models()) modelMetadata.set(`${id}/${m.id}`, m);
    }
    const models = [...modelMetadata.entries()].filter(([key]) => key.startsWith(id + '/'));
    const items = models.map(([key, m]) => ({ id: key, label: m.displayName || m.id, detail: m.note || '' }));
    if (!items.some((m) => m.id === current) && current.startsWith(id + '/')) items.unshift({ id: current, label: current, detail: 'Session' });
    items.push({ id: ':provider', label: 'Autre fournisseur…', detail: 'ChatGPT, Claude, Gemini, OpenCode…' });
    const selected = await openChoice('Modèle et effort', items, current, highlighted);
    if (!selected) return null;
    if (selected === ':provider') {
      const other = await openChoice('Fournisseurs', PROVIDERS.filter((p) => p.ask && !(p.id === 'claude' && hasKey('anthropic'))).map((p) => ({ id: p.id, label: p.label, detail: p.label.toLowerCase().includes(p.auth.toLowerCase()) ? '' : p.auth })), id);
      if (other) id = other;
      continue;
    }
    highlighted = selected;
    const details = modelMetadata.get(selected);
    const efforts = supportedEfforts({ provider: id, model: selected.slice(id.length + 1), efforts: details?.efforts });
    if (!efforts.length) return { id: selected };
    const effort = await openChoice(`Effort · ${selected}`, [
      { id: 'auto', label: 'Automatique', detail: 'Laisser le fournisseur choisir' },
      ...efforts.map((level) => ({ id: level, label: level, detail: details?.effortDescriptions?.[level] || '' })),
    ], selected === current ? currentEffort || 'auto' : 'auto');
    if (effort) return { id: selected, effort };
  }
}

// La bibliothèque est une interface plein écran : on la lance dans un processus à part qui reprend le terminal,
// puis on rend la main au chat (et on relit les skills pour que les nouveaux aient leur slash).
async function openLibrary(args = ['browse']) {
  if (!activeRl?.terminal) { await cmdSkills(parseArgs(args)); return; }
  const code = await withModal(() => new Promise((resolveP, reject) => {
    const child = spawn(process.execPath, [process.argv[1], 'skills', ...args], { stdio: 'inherit', windowsHide: true });
    child.once('close', resolveP);
    child.once('error', reject);
  }));
  skillCache = undefined;
  loadIndex({ refresh: true });
  if (code) chatPrint('La bibliothèque a rencontré une erreur. La conversation reste ouverte.');
  chatPrint(color.muted(`  ${skillIndex().size} skills disponibles : tape / puis Tab pour les voir.`));
}

async function openSessionPicker(workdir = process.cwd()) {
  if (!activeRl?.terminal) return { action: 'quit', reason: 'pas de terminal interactif' };
  return withModal(() => runSessionPicker(listSessions(), { workdir }));
}

// Complétion par Tab des lignes qui commencent par « / » : commandes + tous les skills installés
const CHAT_HELP = {
  '/model': 'Choisir le fournisseur et le modèle',
  '/cd': 'Changer de dossier : /cd chemin',
  '/pwd': 'Afficher le dossier de travail',
  '/diff': 'Voir les modifications Git du projet',
  '/permissions': 'Régler les accès de cette session',
  '/tools': 'Voir les outils disponibles avec @',
  '/fork': 'Essayer une autre piste dans une copie de cette conversation',
  '/find': 'Chercher du texte dans la conversation',
  '/export': 'Retrouver la transcription Markdown enregistrée',
  '/copy': 'Copier la dernière réponse (ou /copy 2 pour l’avant-dernière)',
  '/doctor': 'Vérifier localement le terminal, le projet et les outils',
  '/hub-cli': 'Afficher cette aide',
  '/aide': 'Afficher les commandes',
  '/add skills': 'Ouvrir la bibliothèque de skills',
  '/accounts': 'Voir les comptes connectés',
  '/agent': 'Lancer un sous-agent sur une tâche précise',
  '/agents': 'Lister les sous-agents disponibles',
  '/ask': 'Poser une question à plusieurs modèles',
  '/compact': 'Résumer l’historique pour libérer le contexte',
  '/cost': 'Voir les compteurs disponibles (sans estimer de prix)',
  '/context': 'Voir le contexte et la limite connue du modèle',
  '/effort': 'Choisir l’effort de raisonnement',
  '/access': 'Choisir les droits de lecture et écriture',
  '/admin': 'Ouvrir hub-cli en administrateur via Windows',
  '/exit': 'Quitter hub-cli',
  '/history': 'Rechercher dans les anciennes conversations',
  '/init': 'Analyser le projet et préparer ses consignes',
  '/login': 'Connecter un fournisseur ou ajouter une clé',
  '/logout': 'Retirer une clé enregistrée',
  '/mcp': 'Gérer les serveurs MCP',
  '/models': 'Lister les modèles',
  '/new': 'Démarrer une nouvelle conversation',
  '/rename': 'Renommer la conversation : /rename mon titre',
  '/plan': 'Basculer le mode plan (lecture seule)',
  '/resume': 'Rechercher et reprendre une session',
  '/run': 'Lancer un agent sur un dossier',
  '/sessions': 'Reprendre ou créer une conversation',
  '/skills': 'Choisir un domaine de skills',
  '/status': 'Voir le modèle, le dossier et la session',
  '/theme': 'Choisir un thème',
  '/use': 'Choisir le modèle par défaut',
  '/clear': 'Effacer l’écran',
};
const CHAT_COMMANDS = Object.keys(CHAT_HELP);
let currentTools = [];
function chatCompleter(line) {
  if (line.startsWith('@')) return [currentTools.filter((t) => t.name.startsWith(line)).map((t) => t.name), line];
  if (!line.startsWith('/')) return [[], line];
  const groups = groupSkills([...skillIndex().values()]);
  const packs = installedPacks();
  const grouped = new Set(packs.flatMap((p) => p.members.map((s) => s.id)));
  const all = [...new Set([...CHAT_COMMANDS, ...packs.map((p) => '/' + p.id), ...groups.map((g) => '/' + g.id),
    ...(line.length > 2 ? [...skillIndex().keys()].filter((id) => !grouped.has(id)).map((id) => '/' + id) : [])])];
  const hits = all.filter((c) => c.startsWith(line));
  return [hits.length ? hits : all.filter((c) => c.includes(line.slice(1))).slice(0, 30), line];
}

// Un tour de conversation : commande /… ou message à envoyer au modèle
async function chatTurn(session, text, current) {
  const { meta } = session;
  const slash = text.match(/^\/([\w.-]+)(?:\s+([\s\S]*))?$/);
  const command = slash?.[1]?.toLowerCase();
  const tail = slash?.[2]?.trim() || '';
  const requestedPack = command && !CHAT_COMMANDS.includes('/' + command)
    ? installedPacks().find((pack) => pack.id === command) : null;
  const commandArgs = (s = tail) => parseArgs(s.match(/"[^"]*"|'[^']*'|\S+/g)?.map((v) => v.replace(/^["']|["']$/g, '')) || []);
  if (command === 'fork') {
    const title = tail || `${meta.title} · copie`;
    const copy = createSession({ title, model: current });
    Object.assign(copy.meta, {
      workdir: meta.workdir, messages: structuredClone(meta.messages), title, model: current,
      contextWindow: meta.contextWindow, effort: meta.effort, efforts: meta.efforts,
      parent: path.basename(session.dir), projectMemory: meta.projectMemory, mode: 'plan',
    });
    notice(copy.meta, `Conversation créée depuis « ${meta.title} ».`);
    saveSession(copy);
    return { session: copy, model: current };
  }
  if (command === 'find') {
    if (!tail) { chatPrint('Écris /find suivi du texte à chercher.'); return { prefill: '/find ' }; }
    const query = tail.toLocaleLowerCase();
    const matches = meta.messages.flatMap((m, i) => {
      const content = String(m.content || '');
      const hit = content.toLocaleLowerCase().indexOf(query);
      return hit < 0 ? [] : [`${i + 1}. ${content.slice(Math.max(0, hit - 30), hit + tail.length + 80).replace(/\s+/g, ' ')}`];
    });
    chatPrint(matches.slice(-30).join('\n') || 'Aucun message correspondant.');
    return {};
  }
  if (command === 'copy') {
    const answers = meta.messages.filter((m) => m.role === 'assistant' && String(m.content || '').trim());
    const rank = tail ? Number(tail) : 1;
    if (!Number.isInteger(rank) || rank < 1) { chatPrint('Utilisation : /copy ou /copy 2'); return {}; }
    const answer = answers.at(-rank);
    if (!answer) { chatPrint('Aucune réponse à copier.'); return {}; }
    await copyToClipboard(stripAnsi(answer.content));
    chatPrint(`Réponse copiée (${answer.content.length} caractères).`);
    return {};
  }
  if (command === 'export') {
    saveSession(session);
    chatPrint(`Conversation enregistrée : ${path.join(session.dir, 'transcript.md')}`);
    return {};
  }
  if (command === 'doctor') {
    const cwd = meta.workdir || process.cwd();
    const tools = toolEntries(cwd);
    chatPrint([
      `hub-cli ${VERSION} · Node ${process.versions.node}`,
      `Terminal : ${activeRl?.terminal ? `${process.stdout.columns} colonnes × ${process.stdout.rows} lignes` : 'entrée redirigée'}`,
      `Projet : ${cwd} (${fs.existsSync(cwd) ? 'présent' : 'introuvable'})`,
      `${tools.length} outils ou connecteurs référencés · /tools pour les parcourir`,
      ...['git', 'codex', 'claude', 'opencode'].map((name) => `${name} : ${which(name) ? 'installé' : 'absent du PATH'}`),
    ].join('\n'));
    return {};
  }
  if (text.startsWith('@')) {
    const result = await runToolEntry(text, meta.workdir || process.cwd(), { confirm: makeConfirm(), readonly: meta.mode === 'plan' });
    if (result.handled) { chatPrint(String(result.output)); return {}; }
  }
  if (command === 'tools') {
    currentTools = toolEntries(meta.workdir || process.cwd());
    const selected = await openChoice('Outils locaux et connecteurs', currentTools.map((t) => ({ id: t.name, label: t.name, detail: t.description })));
    return selected ? { prefill: selected + ' ' } : {};
  }
  if (command === 'pwd' || command === 'cd') {
    const cwd = meta.workdir || process.cwd();
    if (!tail || command === 'pwd') { chatPrint(cwd); return {}; }
    const input = tail.replace(/^"(.*)"$|^'(.*)'$/, (_match, double, single) => double ?? single);
    const target = path.resolve(cwd, input.replace(/^~(?=[\\/]|$)/, () => os.homedir()));
    if (!fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
      chatPrint(`Dossier introuvable : ${target}`);
      return {};
    }
    meta.workdir = target;
    currentTools = toolEntries(target);
    meta.projectMemory = loadProjectMemory(target);
    notice(meta, `Dossier : ${target}`);
    saveSession(session);
    return {};
  }
  if (command === 'diff') {
    const diff = await run('git', ['--no-pager', 'diff', '--no-ext-diff', '--stat', 'HEAD'], { cwd: meta.workdir || process.cwd() });
    chatPrint(diff.code ? stripAnsi(diff.stderr) : diff.stdout.trim() || 'Aucune modification suivie.');
    return {};
  }
  if (command === 'context') {
    chatPrint(contextLabel({ estimatedTokens: estimateTokens(meta.messages), contextWindow: meta.contextWindow }));
    return {};
  }
  if (command === 'effort') {
    const [providerId, ...parts] = current.split('/');
    const spec = { provider: providerId, model: parts.join('/'), efforts: meta.efforts };
    const efforts = supportedEfforts(spec);
    if (!efforts.length) { chatPrint('Ce fournisseur ne communique pas d’effort réglable compatible.'); return {}; }
    const selected = tail || await openChoice('Effort · appliqué au prochain message', [
      { id: 'auto', label: 'Automatique', detail: 'Laisser le fournisseur choisir' },
      ...efforts.map((id) => ({ id, label: id, detail: modelMetadata.get(current)?.effortDescriptions?.[id] || '' })),
    ], meta.effort || 'auto');
    if (!selected) return {};
    if (selected !== 'auto' && !efforts.includes(selected)) { chatPrint(`Choisis : auto, ${efforts.join(', ')}`); return {}; }
    const change = changeNotice('effort', meta.effort || 'auto', selected);
    if (change) notice(meta, change + ' Prochain message.');
    meta.effort = selected === 'auto' ? undefined : selected;
    saveSession(session);
    return {};
  }
  if (command === 'access' || command === 'permissions') {
    const selected = await openChoice('Accès aux fichiers', [
      { id: 'plan', label: 'Lecture seule', detail: 'Analyser sans modifier' },
      { id: 'normal', label: 'Travailler', detail: 'API : confirmation des écritures · Codex : dossier projet' },
      { id: 'auto-accept', label: 'Accès étendu', detail: 'Écritures et commandes autorisées pour cette session · droits Windows actuels' },
    ]);
    if (selected) { meta.mode = selected; notice(meta, `Accès : ${selected}`); saveSession(session); }
    return {};
  }
  if (command === 'admin') {
    if (!IS_WIN) { chatPrint('Cette commande utilise l’élévation Windows.'); return {}; }
    const quote = (value) => "'" + value.replace(/'/g, "''") + "'";
    const argumentLine = `\"${path.resolve(process.argv[1])}\" chat --readonly`;
    saveSession(session);
    activePrompt?.suspend?.();
    try {
      await spawnInherit('powershell.exe', ['-NoProfile', '-Command',
        `Start-Process -Verb RunAs -FilePath ${quote(process.execPath)} -WorkingDirectory ${quote(meta.workdir || process.cwd())} -ArgumentList ${quote(argumentLine)}`]);
    } finally { activePrompt?.resume?.(); }
    chatPrint('Windows gère la demande d’administration dans la nouvelle fenêtre.');
    return {};
  }
  if (command === 'hub-cli' || command === 'aide' || command === 'help' || text === '/?') {
    const rows = Object.entries(CHAT_HELP).map(([name, description]) => `${color.text(name.padEnd(19))} ${color.muted(description)}`);
    rows.push(`${color.text('/<skill> [demande]')} ${color.muted('Appeler un skill installé')}`);
    rows.push(`${color.text('@outil')} ${color.muted('Parcourir les outils · /tools pour la liste')}`);
    rows.push(`${color.text('@chemin/fichier')} ${color.muted('Ajouter le contenu d’un fichier au message')}`);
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
    if (!activeRl?.terminal) {
      chatPrint('Lance hub-cli login depuis un terminal interactif.');
      return {};
    }
    await withModal(() => cmdLogin(commandArgs()));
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
    if (tail) {
      const query = tail.toLocaleLowerCase();
      const found = listSessions().find((s) => s.dir !== session.dir && (s.name.toLocaleLowerCase().includes(query) || s.meta.title?.toLocaleLowerCase().includes(query)));
      if (!found) { chatPrint('Aucune session correspondante.'); return {}; }
      return { session: loadSession(found.dir), model: found.meta.model || current };
    }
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
    if (tail) {
      const args = tail.match(/"[^"]*"|'[^']*'|\S+/g)?.map((v) => v.replace(/^["']|["']$/g, '')) || [];
      await openLibrary(args);
      return {};
    }
    const groups = groupSkills([...skillIndex().values()]);
    const selected = await openChoice('Skills · choisir un domaine', groups.map((g) => ({ id: g.id, label: g.label, detail: `${g.skills.length} spécialité${g.skills.length > 1 ? 's' : ''}` })));
    if (!selected) return {};
    return chatTurn(session, '/' + selected, current);
  }
  if (command === 'rename') {
    if (!tail) { chatPrint('Écris /rename suivi du titre souhaité.'); return {}; }
    meta.title = stripAnsi(tail).replace(/[\r\n]/g, ' ').slice(0, 120);
    saveSession(session);
    chatPrint(`Conversation : ${meta.title}`);
    return {};
  }
  if (requestedPack && !tail) {
    chatPrint(`/${requestedPack.id} · ${requestedPack.members.length} spécialités disponibles. Ajoute ta demande : l’agent choisira le skill adapté.`);
    return { prefill: `/${requestedPack.id} ` };
  }
  const group = slash && !tail && !requestedPack && groupSkills([...skillIndex().values()]).find((g) => g.id === command);
  if (group) {
    const memberIds = new Set(group.skills.map((s) => s.id));
    const packs = installedPacks().filter((p) => p.members.some((s) => memberIds.has(s.id)));
    const grouped = new Set(packs.flatMap((p) => p.members.map((s) => s.id)));
    const selected = await openChoice(group.label, [
      ...packs.map((p) => ({ id: p.id, label: p.label || p.id, detail: `${p.members.length} spécialités · sélection automatique` })),
      ...group.skills.filter((s) => !grouped.has(s.id)).map((s) => ({ id: s.id, label: s.id, detail: s.description })),
    ]);
    if (selected) {
      // Prefill, never send a skill to a paid model merely by selecting it.
      return { prefill: `/${selected} ` };
    }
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
    if (activePrompt?.reset) activePrompt.reset('');
    else process.stdout.write('\x1b[2J\x1b[3J\x1b[H');
    return {};
  }
  if (/^\/skills(\s|$)/.test(text)) {
    const f = text.slice(7).trim().toLowerCase();
    const list = [...skillIndex().values()].filter((s) => !f || s.id.includes(f) || s.description.toLowerCase().includes(f));
    chatPrint(list.slice(0, 40).map((s) => `  /${s.id}  ${color.dim(s.description.slice(0, 70))}`).join('\n') || '  aucun');
    chatPrint(color.dim('  Écris /nom-du-skill suivi de ta demande pour le charger.'));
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
      const selected = await pickModel(current, meta.effort);
      if (!selected) return {};
      applyModel(meta, selected.id);
      const change = changeNotice('effort', meta.effort || 'auto', selected.effort || 'auto');
      if (change) notice(meta, change);
      meta.effort = selected.effort === 'auto' ? undefined : selected.effort;
      saveSession(session);
      return { model: selected.id };
    }
    try {
      const id = (await resolve(spec)).id;
      if (id.startsWith('codex/') && !modelMetadata.has(id)) {
        for (const m of await provider('codex').models()) modelMetadata.set(`codex/${m.id}`, m);
      }
      applyModel(meta, id);
      saveSession(session);
      chatPrint(`  ${OK} modèle : ${id}`);
      return { model: id };
    } catch (e) {
      chatPrint(`  ${KO} ${e.message}`);
      return {};
    }
  }
  // /nom-du-skill [texte] : chaque skill installé a son slash
  if (requestedPack) text = tail;
  const sm = !requestedPack && text.match(/^\/([\w.-]+)(?:\s+([\s\S]*))?$/);
  if (sm) {
    const id = sm[1].toLowerCase();
    if (!skillIndex().has(id)) {
      chatPrint(`  ${KO} « /${sm[1]} » n'est ni une commande ni un skill installé. /aide pour les commandes, /add skills pour en ajouter.`);
      return {};
    }
    if (!sm[2]) {
      chatPrint(`/${id} — ${skillIndex().get(id).description}\nAjoute ta demande après le nom du skill.`);
      return { prefill: `/${id} ` };
    }
    text = `@${id} ${sm[2]}`;
  }
  const expanded = expandMentions(text, meta.workdir || process.cwd());
  text = expanded.text;
  const msg = userMessage(text);
  if (requestedPack) {
    msg.skillPack = requestedPack.id;
    chatPrint(`Pack /${requestedPack.id} · l’agent choisit parmi ${requestedPack.members.length} spécialités installées.`);
  }
  if (expanded.files.length) chatPrint(color.muted(`Fichiers ajoutés : ${expanded.files.join(', ')}`));
  for (const id of msg.skills || []) {
    console.log(toolCall('Skill', id));
    console.log(toolResult(skillIndex().get(id)?.description || 'Skill sélectionné'));
  }
  msg.at = new Date().toISOString();
  meta.messages.push(msg);
  if (meta.title === 'chat') meta.title = text.replace(/\s+/g, ' ').trim().slice(0, 60) || 'chat';
  saveSession(session);
  let requestUsage;
  try {
    const system = [SYSTEM, meta.projectMemory, meta.mode === 'plan' ? PLAN_SYSTEM_PROMPT : ''].filter(Boolean).join('\n\n');
    const resolved = await resolve(current);
    const options = effortOptions({ provider: resolved.provider.id, model: resolved.model, efforts: meta.efforts }, meta.effort);
    if (resolved.provider.chat) {
      const controller = new AbortController();
      const stop = (_text, key) => { if (key?.name === 'escape') controller.abort(new Error('Travail interrompu.')); };
      process.stdin.on('keypress', stop);
      try {
        const started = Date.now();
        const originalHistory = meta.messages.slice(0, -1);
        const modelHistory = expand(originalHistory);
        const result = await runAgent({
          provider: resolved.provider, model: resolved.model,
          task: expand([msg])[0].content, history: modelHistory,
          cwd: meta.workdir || process.cwd(), system, ...options,
          permission: meta.mode === 'plan' ? 'readonly' : meta.mode === 'auto-accept' ? 'yolo' : 'ask',
          confirm: makeConfirm(), signal: controller.signal,
          onUsage: (usage) => recordUsage(meta, usage),
          log: (text) => chatPrint(text),
        });
        // Keep routing instructions out of the visible conversation and saved user text.
        result.messages = restoreChatMessages(result, modelHistory, originalHistory, msg);
        // The agent rebuilds the turn's messages: date them from this turn's question onwards.
        const at = new Date().toISOString();
        const turn = result.messages.slice(Math.max(0, result.messages.findLastIndex((m) => m.role === 'user')));
        for (const m of turn) m.at ||= m.role === 'user' ? msg.at : at;
        const answer = turn.findLast((m) => m.role === 'assistant');
        if (answer) answer.ms = Date.now() - started;
        meta.messages = result.messages;
      } finally { process.stdin.off('keypress', stop); }
    } else {
    const r = await showAnswer((onToken, signal) => callModel(current, meta.messages, {
      cwd: meta.workdir || process.cwd(),
      onToken: (text) => { meta.streaming = (meta.streaming || '') + text; onToken(text); },
      signal, system, ...options, mode: meta.mode === 'plan' ? 'readonly' : meta.mode === 'auto-accept' ? 'full' : 'write',
      onUsage: (usage) => { requestUsage = usage; meta.pendingUsage = usage; },
    }), activeRl?.terminal);
    chatPrint(color.muted(`  ${r.id} · ${fmtMs(r.ms)}\n`));
    meta.messages.push({ role: 'assistant', content: r.text, model: r.id, at: new Date().toISOString(), ms: r.ms });
    }
  } catch (e) {
    notice(meta, 'Tour interrompu ou en erreur ; la demande a été conservée.');
    chatPrint(`  ${KO} ${color.err(stripAnsi(e.message).split('\n').slice(0, 5).join('\n  '))}\n`);
  }
  recordUsage(meta, requestUsage);
  delete meta.pendingUsage;
  delete meta.streaming;
  saveSession(session);
  return {};
}

async function chatLoop(session, startModel) {
  let current = startModel;
  let meta = session.meta;
  currentTools = toolEntries(meta.workdir || process.cwd());
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    history: loadPromptHistory(),
    completer: chatCompleter,
  });
  activeRl = rl;
  let recentSessions = [];
  function refreshSessions() {
    if (!rl.terminal) return;
    const cwd = meta.workdir || process.cwd();
    recentSessions = listSessions().filter(({ dir, meta: item }) =>
      dir === session.dir || ((!item.workdir || path.relative(cwd, item.workdir) === '') &&
        (item.messages?.length || (item.title && item.title !== 'chat'))))
      .map(({ dir, meta: item }) => ({ dir, title: item.title || path.basename(dir) }));
  }
  function openRecent(dir) {
    if (dir === session.dir) return;
    const next = loadSession(dir);
    if (!next.meta) { chatPrint('Cette session n’est plus disponible.'); refreshSessions(); return; }
    if (!Array.isArray(next.meta.messages)) next.meta.messages = [];
    session = next;
    meta = next.meta;
    current = meta.model || current;
    currentTools = toolEntries(meta.workdir || process.cwd());
    refreshSessions();
    activePrompt?.reset?.(replaySession(meta));
  }
  refreshSessions();
  const prompt = chatPrompt(rl,
    () => ({
      model: current, dir: meta.workdir || process.cwd(),
      title: meta.title,
      sessions: recentSessions, activeDir: session.dir, openRecent,
      messages: meta.messages,
      streaming: meta.streaming,
      usage: usageLabel(meta),
      context: contextLabel({ estimatedTokens: estimateTokens(meta.messages), contextWindow: meta.contextWindow }),
      permission: `${meta.mode === 'plan' ? 'lecture seule' : meta.mode === 'auto-accept' ? 'accès étendu' : 'travail'} · effort ${meta.effort || 'auto'}`,
    }),
    (line, limit) => chatCompleter(line)[0].slice(0, limit).map(cmd => [
      cmd, CHAT_HELP[cmd] || currentTools.find((t) => t.name === cmd)?.description ||
        installedPacks().find((p) => '/' + p.id === cmd)?.description ||
        skillIndex().get(cmd.slice(1))?.description || 'Domaine de skills',
    ]),
  );
  activePrompt = prompt;
  console.log(banner({ version: VERSION, model: current, effort: meta.effort || 'auto', cwd: meta.workdir || process.cwd() }));
  if (meta.messages.length || meta.events?.length) chatPrint(replaySession(meta));
  const queue = [];
  let closed = false;
  let wake = null;
  const cyclePermissionMode = (_, key) => {
    if (key?.name !== 'tab' || !key.shift) return;
    meta.mode = cycleMode(meta.mode || 'normal');
    saveSession(session);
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
          saveSession(session);
          session = out.session;
          meta = session.meta;
          currentTools = toolEntries(meta.workdir || process.cwd());
          activePrompt?.reset?.(replaySession(meta));
        }
        if (out.model) current = out.model;
        if (out.exit) break;
        if (out.prefill && rl.terminal) rl.write(out.prefill);
      } catch (e) {
        chatPrint(`  ${KO} ${color.err(stripAnsi(e.message).split('\n').slice(0, 5).join('\n  '))}\n`);
      }
    }
    refreshSessions();
    showPrompt();
  }
  rl.close();
  process.stdin.off('keypress', cyclePermissionMode);
  activeRl = null;
  activePrompt = null;
  saveSession(session);
}
async function cmdChat(args) {
  const model = (await resolve(args.flags.model || (await defaultModel()))).id;
  const session = createSession({ title: args._.join(' ') || 'chat', model });
  if (args.flags.readonly) session.meta.mode = 'plan';
  session.meta.workdir = path.resolve(args.flags.dir || process.cwd());
  if (model.startsWith('codex/')) {
    for (const item of await provider('codex').models()) modelMetadata.set(`codex/${item.id}`, item);
    const details = modelMetadata.get(model);
    session.meta.contextWindow = details?.contextWindow;
    session.meta.efforts = details?.efforts;
  }
  saveSession(session);
  await chatLoop(session, model);
}

async function cmdResume(args) {
  const want = args._[0];
  const all = listSessions().filter((s) => want || s.meta.messages?.length);
  const found = want ? all.find((s) => s.name === want) || all.find((s) => s.name.toLowerCase().includes(want.toLowerCase()) || s.meta.title?.toLowerCase().includes(want.toLowerCase())) : all[0];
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
      activePrompt?.suspend?.();
      try {
        ans = await askConfirmation(activeRl, question);
      } finally {
        confirmingInput = false;
        activePrompt?.resume?.();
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
  session.meta.messages.push({ ...first, at: new Date().toISOString() });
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
    if (text) session.meta.messages.push({ role: 'assistant', content: text, model: r.id, at: new Date().toISOString(), ms: Date.now() - t0 });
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
  const result = await runSessionPicker(listSessions(), { workdir });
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
  const f = args._.join(' ').toLowerCase();
  const { skills, duplicates } = scanAll();
  const packs = packsForSkills(skills);
  const grouped = new Set(packs.flatMap((p) => p.members.map((s) => s.id)));
  const entries = [
    ...packs.map((p) => ({ ...p, source: 'pack', description: `${p.members.length} spécialités · choix automatique selon ta demande` })),
    ...skills.filter((s) => !grouped.has(s.id)),
  ];
  const list = entries.filter((s) => !f || `${s.id} ${s.description}`.toLowerCase().includes(f) ||
    s.members?.some((m) => `${m.id} ${m.description}`.toLowerCase().includes(f)));
  const bySource = {};
  for (const s of skills) bySource[s.source] = (bySource[s.source] || 0) + 1;
  for (const s of list) console.log(`  ${pad(color.bold('/' + s.id), 40)} ${pad(color.dim(s.source), 22)} ${s.description.slice(0, 60)}`);
  console.log(`\n  ${list.length}/${entries.length} entrées · ${skills.length} spécialités installées · ` + Object.entries(bySource).map(([k, v]) => `${k} ${v}`).join(' · '));
  if (duplicates.length) console.log(color.dim(`  ${duplicates.length} doublons ignorés (le premier gagne)`));
  console.log(color.dim(`  hub-cli skills show <id> · hub-cli skills sync (vers OpenCode) · dans le chat : /id suivi de ta demande`));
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
      case 'serve': {
        const { localApi } = await import('./local-api.js');
        const server = localApi({ token: process.env.HUB_API_TOKEN, models: (process.env.HUB_API_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean) });
        const port = Number(process.env.HUB_API_PORT || 4317);
        await new Promise((resolveListen, reject) => {
          server.once('error', reject);
          server.listen(port, '127.0.0.1', resolveListen);
        });
        console.log(`API locale : http://127.0.0.1:${server.address().port}/v1 · Ctrl+C pour arrêter.`);
        break;
      }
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
