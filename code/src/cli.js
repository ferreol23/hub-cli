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

const VERSION = '0.3.0';

let skillCache;
function skillIndex() {
  if (!skillCache) skillCache = new Map(scanAll().skills.map((s) => [s.id, s]));
  return skillCache;
}

// Un message de l'utilisateur : garde les @skill-id citÃ©s pour charger leur contenu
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

const SYSTEM = 'Tu parles Ã  Ferreol. RÃ©ponds en franÃ§ais simple et direct, sauf si on te demande une autre langue.';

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
  const L = (cmd, txt) => `  ${color.cyan(pad(cmd, 34))}${txt}`;
  console.log(`${color.bold('hub-cli')} ${color.dim('v' + VERSION)} : tous tes modÃ¨les, un seul endroit

${color.bold('Commandes')}
${L('hub-cli', 'Ã©tat de tes comptes')}
${L('hub-cli models [fournisseur] [--all]', 'tous les modÃ¨les disponibles')}
${L('hub-cli accounts', 'Ã©tat dÃ©taillÃ© de chaque compte')}
${L('hub-cli login <fournisseur>', 'connecter un compte ou ajouter une clÃ©')}
${L('hub-cli logout <fournisseur>', 'retirer une clÃ©')}
${L('hub-cli ask "question" -m a,b,c', 'mÃªme question Ã  un ou plusieurs modÃ¨les')}
${L('hub-cli chat [-m modÃ¨le]', 'conversation (un dossier par session)')}
${L('hub-cli resume [nom]', 'reprendre une session')}
${L('hub-cli sessions', 'liste des sessions')}
${L('hub-cli use <modÃ¨le>', 'modÃ¨le par dÃ©faut')}
${L('hub-cli skills [filtre|show <id>|sync]', 'tes skills ; @id dans un message le charge')}
${L('hub-cli run "tÃ¢che" -m <modÃ¨le> --dir <dossier>', 'agent : lit, Ã©crit, lance des commandes, cherche le web')}
${L('   (--readonly lecture seule Â· --yolo tout autorisÃ©)', '')}
${L('hub-cli history [mot]', 'historique de toutes les sessions, avec recherche')}
${L('hub-cli mcp [list|tools|call|add|import|sync]', 'serveurs MCP (Blender, After Effects, Obsidianâ€¦)')}

${color.bold('Fournisseurs')}  codex  claude  oc (OpenCode)  higgsfield  anthropic  openai  google  xai  openrouter
${color.bold('ModÃ¨les')}       fournisseur/modÃ¨le, par exemple ${color.cyan('codex/default')}, ${color.cyan('oc/opencode/big-pickle')}, ${color.cyan('claude/sonnet')}
${color.bold('Alias')}         ${color.cyan('hub')} fait la mÃªme chose que ${color.cyan('hub-cli')}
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
  for (const { p, s } of rows) {
    console.log(`  ${s.ok ? OK : KO} ${pad(color.bold(p.id), 22)} ${pad(p.label, 26)} ${color.dim(s.detail)}`);
  }
  const ready = rows.filter((r) => r.s.ok).length;
  console.log(`\n  ${ready}/${rows.length} prÃªts`);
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
    const head = `${color.bold(p.id)} ${color.dim('Â· ' + p.label + ' Â· ' + p.auth)}`;
    if (!list.length) {
      console.log(`${head}\n  ${WARN} ${color.dim('rien (non connectÃ©, voir : hub-cli login ' + p.id + ')')}\n`);
      continue;
    }
    console.log(head);
    const shown = args.flags.all || only ? list : list.slice(0, LIMIT);
    for (const m of shown) console.log(`  ${pad(m.id, 44)} ${color.dim(m.note || '')}`);
    if (shown.length < list.length) console.log(color.dim(`  â€¦ +${list.length - shown.length} (hub-cli models ${p.id})`));
    console.log();
  }
  console.log(color.dim('  claude/* peut aussi s\'appeler par un alias court : -m sonnet'));
}

function spawnInherit(cmd, args) {
  return new Promise((resolveP) => {
    const child = spawn(cmd, args, { stdio: 'inherit', windowsHide: false });
    child.on('error', (e) => {
      console.error(KO, e.message);
      resolveP(1);
    });
    child.on('close', (code) => resolveP(code ?? 0));
  });
}

async function cmdLogin(args) {
  const id = args._[0];
  if (!id) throw new Error('Quel fournisseur ? ' + PROVIDERS.map((p) => p.id).join(', '));
  if (API_IDS.includes(id) || SEARCH_IDS.includes(id)) {
    const key = await promptSecret(`Colle ta clÃ© ${id} (rien ne s'affiche) : `);
    if (!key) throw new Error('ClÃ© vide');
    setKey(id, key);
    let s;
    if (SEARCH_IDS.includes(id)) {
      // Une vraie recherche prouve que la clÃ© marche
      const search = makeTools(process.cwd()).find((t) => t.name === 'web_search');
      try {
        await search.run({ query: 'test' });
        s = { ok: true, detail: 'recherche web active pour les agents' };
      } catch (e) {
        s = { ok: false, detail: e.message };
      }
    } else s = await provider(id).status();
    if (s.ok) console.log(`${OK} ${id} : ${s.detail}. RangÃ©e dans ${secretsFile()}`);
    else {
      removeKey(id);
      console.log(`${KO} ${id} : clÃ© refusÃ©e (${s.detail}). Rien n'a Ã©tÃ© enregistrÃ©.`);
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
  if (![...API_IDS, ...SEARCH_IDS].includes(id)) throw new Error('logout ne concerne que les clÃ©s : ' + [...API_IDS, ...SEARCH_IDS].join(', '));
  console.log(removeKey(id) ? `${OK} clÃ© ${id} retirÃ©e` : `${WARN} aucune clÃ© ${id} enregistrÃ©e`);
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

async function cmdAsk(args) {
  let prompt = args._.join(' ').trim();
  const piped = await readStdin();
  if (piped) prompt = prompt ? `${prompt}\n\n${piped}` : piped;
  if (!prompt) throw new Error('Pose une question : hub-cli ask "ta question" -m codex/default');
  const specs = (args.flags.model || (await defaultModel())).split(',').map((s) => s.trim()).filter(Boolean);
  const cwd = args.flags.brain ? createSession({ title: 'ask ' + prompt }).dir : scratchDir();
  const first = userMessage(prompt);
  if (first.skills) console.error(color.dim(`Skills chargÃ©s : ${first.skills.join(', ')}`));
  const messages = [first];

  if (specs.length === 1) {
    let streamed = false;
    const r = await callModel(specs[0], messages, {
      cwd,
      onToken: (t) => {
        streamed = true;
        process.stdout.write(t);
      },
    });
    if (streamed) process.stdout.write('\n');
    else console.log(r.text);
    console.error(color.dim(`\n${r.id} Â· ${fmtMs(r.ms)}`));
    return;
  }

  console.error(color.dim(`Question envoyÃ©e Ã  ${specs.length} modÃ¨lesâ€¦\n`));
  let failed = 0;
  await Promise.all(
    specs.map(async (spec) => {
      try {
        const r = await callModel(spec, messages, { cwd });
        console.log(`${color.bold(color.cyan('â”â” ' + r.id))} ${color.dim(fmtMs(r.ms))}\n${r.text}\n`);
      } catch (e) {
        failed++;
        console.log(`${color.bold(color.red('â”â” ' + spec))}\n${KO} ${stripAnsi(e.message).split('\n').slice(0, 4).join('\n')}\n`);
      }
    }),
  );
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

// Un tour de conversation : commande /â€¦ ou message Ã  envoyer au modÃ¨le
async function chatTurn(session, text, current) {
  const { meta } = session;
  if (text.startsWith('/skills')) {
    const f = text.slice(7).trim().toLowerCase();
    const list = [...skillIndex().values()].filter((s) => !f || s.id.includes(f) || s.description.toLowerCase().includes(f));
    console.log(list.slice(0, 40).map((s) => `  @${pad(s.id, 34)} ${color.dim(s.description.slice(0, 70))}`).join('\n') || '  aucun');
    console.log(color.dim('  Ã©cris @nom-du-skill dans ton message pour le charger'));
    return {};
  }
  if (text === '/models') {
    const all = await allModels();
    console.log(all.slice(0, 40).map((m) => '  ' + m.id).join('\n'));
    return {};
  }
  if (text.startsWith('/model')) {
    const spec = text.slice(6).trim();
    if (!spec) {
      console.log(`  modÃ¨le actuel : ${current}`);
      return {};
    }
    try {
      const id = (await resolve(spec)).id;
      meta.model = id;
      console.log(`  ${OK} modÃ¨le : ${id}`);
      return { model: id };
    } catch (e) {
      console.log(`  ${KO} ${e.message}`);
      return {};
    }
  }
  const msg = userMessage(text);
  if (msg.skills) console.log(color.dim(`  skills chargÃ©s : ${msg.skills.join(', ')}`));
  meta.messages.push(msg);
  try {
    let streamed = false;
    const r = await callModel(current, meta.messages, {
      cwd: session.dir,
      onToken: (t) => {
        streamed = true;
        process.stdout.write(t);
      },
    });
    if (streamed) process.stdout.write('\n');
    else console.log(r.text);
    console.log(color.dim(`  ${r.id} Â· ${fmtMs(r.ms)}\n`));
    meta.messages.push({ role: 'assistant', content: r.text, model: r.id });
  } catch (e) {
    meta.messages.pop();
    console.log(`${KO} ${stripAnsi(e.message).split('\n').slice(0, 5).join('\n')}\n`);
  }
  saveSession(session);
  return {};
}

async function chatLoop(session, startModel) {
  let current = startModel;
  const { meta } = session;
  console.log(
    `${color.bold('hub-cli chat')} Â· ${color.cyan(current)} Â· session ${color.dim(session.dir)}\n` +
      color.dim('/model <nom>  /models  /exit    (Ctrl+C pour quitter)\n'),
  );
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
    history: loadPromptHistory(),
  });
  rl.setPrompt(color.green('â€º '));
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
    if (!closed) rl.prompt();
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
  if (!found) throw new Error('Aucune session trouvÃ©e. Voir : hub-cli sessions');
  const session = loadSession(found.dir);
  const model = session.meta.model || (await defaultModel());
  console.log(color.dim(`Reprise de ${found.name} (${session.meta.messages.length} messages)`));
  await chatLoop(session, model);
}

// Demande un oui avant une Ã©criture ou une commande ; Â« t Â» = tout autoriser jusqu'Ã  la fin de la tÃ¢che
function makeConfirm() {
  let always = false;
  return async (tool, summary) => {
    if (always) return true;
    if (!process.stdin.isTTY) return false;
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const ans = await new Promise((res) => rl.question(`${color.yellow('?')} Autoriser ${color.bold(tool)} ${color.dim(String(summary).slice(0, 100))} ? [o/N/t] `, res));
    rl.close();
    if (/^t/i.test(ans.trim())) always = true;
    return /^(o|y|t)/i.test(ans.trim());
  };
}

async function cmdRun(args) {
  let task = args._.join(' ').trim();
  const piped = await readStdin();
  if (piped) task = task ? `${task}\n\n${piped}` : piped;
  if (!task) throw new Error('Donne une tÃ¢che : hub-cli run "rÃ©pare le bug du login" -m codex/default --dir C:\\projet');
  const r = await resolve(args.flags.model || (await defaultModel()));
  const cwd = path.resolve(args.flags.dir || process.cwd());
  if (!fs.existsSync(cwd)) throw new Error(`Dossier introuvable : ${cwd}`);
  const mode = args.flags.readonly ? 'readonly' : args.flags.yolo ? 'full' : 'write';

  const first = userMessage(task);
  if (first.skills) console.error(color.dim(`Skills chargÃ©s : ${first.skills.join(', ')}`));
  const expanded = expand([first])[0].content;
  const session = createSession({ title: 'run ' + task, model: r.id });
  Object.assign(session.meta, { kind: 'run', workdir: cwd, mode });
  session.meta.messages.push(first);
  console.error(color.dim(`${r.id} Â· dossier ${cwd} Â· ${r.provider.agent ? 'agent ' + r.provider.label : 'agent hub-cli'} Â· ${mode === 'readonly' ? 'lecture seule' : mode === 'full' ? 'accÃ¨s complet' : 'Ã©criture autorisÃ©e'}\n`));

  const t0 = Date.now();
  let text;
  try {
    if (r.provider.agent) {
      text = await r.provider.agent(r.model, expanded, { cwd, mode, onOutput: (d) => process.stderr.write(color.dim(d)) });
      console.log(text);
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
  console.error(color.dim(`\n${r.id} Â· ${fmtMs(Date.now() - t0)} Â· session ${path.basename(session.dir)}`));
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
  if (!rows.length) return console.log(color.dim(term ? `  Rien trouvÃ© pour Â« ${term} Â».` : '  Aucune session pour l\'instant.'));
  for (const { s, firstUser, msgs } of rows.slice(0, args.flags.all ? 1000 : 25)) {
    console.log(`  ${color.cyan(pad(s.name.slice(0, 16), 17))}${pad(color.dim(s.meta.kind === 'run' ? 'agent' : 'chat'), 14)}${pad(color.dim(s.meta.model || '?'), 34)}${firstUser}`);
    if (term) {
      const hit = msgs.find((m) => m.content.toLowerCase().includes(term));
      if (hit) {
        const i = hit.content.toLowerCase().indexOf(term);
        console.log(color.dim(`      â€¦ ${hit.content.slice(Math.max(0, i - 50), i + 90).replace(/\s+/g, ' ')} â€¦`));
      }
    }
  }
  console.log(color.dim(`\n  ${rows.length} session(s) Â· hub-cli resume <dÃ©but du nom> pour reprendre Â· --all pour tout voir`));
}

function cmdSessions() {
  const all = listSessions().slice(0, 30);
  if (!all.length) return console.log(color.dim('  Aucune session pour l\'instant.'));
  for (const s of all) console.log(`  ${pad(s.name, 48)} ${color.dim(`${s.meta.messages.length} msg Â· ${s.meta.model || '?'}`)}`);
}

function cmdSkills(args) {
  const sub = args._[0];
  if (sub === 'sync') {
    const r = syncSkills({ dry: Boolean(args.flags.dry) });
    const dry = args.flags.dry ? color.dim(' (simulation, rien Ã©crit)') : '';
    console.log(`${OK} ${r.total} skills au total${dry}`);
    console.log(`  ajoutÃ©s pour OpenCode : ${r.added.length}   dÃ©jÃ  prÃ©sents : ${r.kept}   retirÃ©s : ${r.removed.length}`);
    for (const a of r.added) console.log(color.dim('    + ' + a));
    console.log(`  config OpenCode (${opencodeConfigPath()}) : ${r.config}`);
    return;
  }
  const idx = skillIndex();
  if (sub === 'show') {
    const s = idx.get(args._[1]);
    if (!s) throw new Error(`Skill inconnu : ${args._[1] || '(vide)'}`);
    console.log(`${color.bold(s.id)} ${color.dim('Â· ' + s.source + ' Â· ' + s.dir)}\n${color.dim(s.description)}\n\n${loadSkillBody(s)}`);
    return;
  }
  const f = (sub || '').toLowerCase();
  const { skills, duplicates } = scanAll();
  const list = skills.filter((s) => !f || s.id.includes(f) || s.description.toLowerCase().includes(f));
  const bySource = {};
  for (const s of skills) bySource[s.source] = (bySource[s.source] || 0) + 1;
  for (const s of list) console.log(`  ${pad(color.bold('@' + s.id), 40)} ${pad(color.dim(s.source), 22)} ${s.description.slice(0, 60)}`);
  console.log(`\n  ${list.length}/${skills.length} skills Â· ` + Object.entries(bySource).map(([k, v]) => `${k} ${v}`).join(' Â· '));
  if (duplicates.length) console.log(color.dim(`  ${duplicates.length} doublons ignorÃ©s (le premier gagne)`));
  console.log(color.dim(`  hub-cli skills show <id> Â· hub-cli skills sync (vers OpenCode) Â· Ã©cris @id dans un message`));
}

async function cmdUse(args) {
  const spec = args._[0];
  if (!spec) return console.log(`  modÃ¨le par dÃ©faut : ${await defaultModel()}`);
  const r = await resolve(spec);
  setConfig({ defaultModel: r.id });
  console.log(`${OK} modÃ¨le par dÃ©faut : ${r.id}`);
}

export async function main(argv) {
  const args = parseArgs(argv);
  const cmd = args._.shift();
  if (args.flags.version) return console.log(VERSION);
  if (args.flags.help || cmd === 'help') return help();
  try {
    switch (cmd) {
      case undefined:
        console.log(`${color.bold('hub-cli')} ${color.dim('v' + VERSION)}  ${color.dim('modÃ¨le par dÃ©faut : ' + (await defaultModel()))}\n`);
        await cmdAccounts();
        console.log(color.dim('\n  hub-cli help pour toutes les commandes'));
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
        cmdSkills(args);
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
