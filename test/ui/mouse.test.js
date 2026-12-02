import test from 'node:test';
import assert from 'node:assert/strict';
import readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { MOUSE_OFF, MOUSE_ON, createMouseDecoder, createViewport, mouseMode } from '../../src/ui/viewport.js';
import { choose } from '../../src/ui/choice.js';

const click = (row, column = 10, button = 0) => `\x1b[<${button};${column};${row}M\x1b[<${button};${column};${row}m`;

function terminal({ columns = 80, rows = 24 } = {}) {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = (value) => { input.isRaw = value; };
  const output = new PassThrough();
  output.isTTY = true;
  output.columns = columns;
  output.rows = rows;
  const term = { input, output, screen: '', clear() { term.screen = ''; } };
  output.on('data', (data) => { term.screen += data.toString(); });
  return term;
}

// Replays the frames the way the terminal would show them: row number -> text without colors.
function visible(screen) {
  const rows = new Map();
  for (const frame of screen.split('\x1b[?2026h').slice(1)) {
    for (const [, row, text] of frame.matchAll(/\x1b\[(\d+);1H\x1b\[2K(.*?)(?=\x1b\[\d+;\d+H|\x1b\[\?2026l)/gs)) rows.set(Number(row), stripVTControlCharacters(text));
  }
  return rows;
}
const rowOf = (screen, text) => [...visible(screen)].find(([, line]) => line.includes(text))?.[0];
const last = (screen, ...needles) => Math.max(...needles.map((needle) => screen.lastIndexOf(needle)));

function viewport(options = {}, extra = {}) {
  const term = terminal();
  const rl = readline.createInterface({ input: term.input, output: term.output, terminal: true });
  const opened = [];
  const submitted = [];
  const sessions = [{ dir: 'a', title: 'Projet A' }, { dir: 'b', title: 'Projet B' }, { dir: 'c', title: 'Projet C' }];
  const items = [['/model', 'Choisir un modèle'], ['/effort', 'Régler l’effort'], ['/cd', 'Changer de dossier']];
  const state = { messages: [], sessions, ...extra };
  const prompt = createViewport(rl, () => ({
    model: 'fixture', permission: 'travail', dir: 'C:/hub-cli', title: 'Conversation', activeDir: 'a',
    openRecent: (dir) => opened.push(dir), ...state,
  }), (query) => items.filter(([name]) => name.startsWith(query)), options);
  rl.on('line', (line) => submitted.push(line));
  const close = () => { rl.close(); term.input.destroy(); term.output.destroy(); };
  return Object.assign(term, { rl, prompt, opened, submitted, close });
}

test('le décodeur avale un rapport SGR coupé en touches comme le fait Node, sans rien laisser passer', () => {
  const input = new PassThrough();
  readline.emitKeypressEvents(input);
  const events = [];
  const leaked = [];
  const decode = createMouseDecoder((event) => events.push(event));
  input.on('keypress', (text, key) => { if (!decode(text, key)) leaked.push(text); });
  input.write('a\x1b[<0;12;7M\x1b[<0;12;7mb');
  input.write('\x1b[<64;1;2M\x1b[<32;3;4M\x1b[<2;5;6M\x1b[<4;9;9M\x1b[<0;10;');
  input.write('5M');
  assert.deepEqual(leaked, ['a', 'b']);
  assert.deepEqual(events.map((e) => [e.button, e.x, e.y, e.press, e.release, e.wheel, e.motion, e.modified]), [
    [0, 12, 7, true, false, false, false, false],
    [0, 12, 7, false, true, false, false, false],
    [0, 1, 2, false, false, true, false, false],
    [0, 3, 4, false, false, false, true, false],
    [2, 5, 6, true, false, false, false, false],
    [0, 9, 9, true, false, false, false, true],
    [0, 10, 5, true, false, false, false, false],
  ]);
  assert.equal(decode(undefined, { sequence: '\x1b[<0;3;4M' }), true);
  assert.equal(events.at(-1).y, 4);
  input.destroy();
});

test('le décodeur abandonne un rapport incomplet ou invalide et rend la touche suivante', () => {
  const events = [];
  const decode = createMouseDecoder((event) => events.push(event), { timeout: 20 });
  assert.equal(decode('', { sequence: '\x1b[<' }), true);
  assert.equal(decode('x', { sequence: 'x' }), false);
  assert.equal(decode('x', { sequence: 'x' }), false);
  assert.equal(decode('', { sequence: '\x1b[<' }), true);
  assert.equal(decode('M', { sequence: 'M', name: 'm' }), false);
  assert.equal(decode('', { sequence: '\x1b[<' }), true);
  assert.equal(decode('1', { sequence: '1' }), true);
  decode.reset();
  assert.equal(decode('2', { sequence: '2' }), false);
  assert.equal(decode('', { sequence: '\x1b[<0;0;0M' }), true);
  assert.deepEqual(events, []);
});

test('HUB_MOUSE choisit entre menus (défaut), toujours et jamais', () => {
  assert.equal(mouseMode(undefined), 'menus');
  assert.equal(mouseMode(''), 'menus');
  assert.equal(mouseMode('off'), 'off');
  assert.equal(mouseMode('0'), 'off');
  assert.equal(mouseMode('always'), 'always');
  assert.equal(mouseMode('ON'), 'always');
});

test('au repos la souris n’est pas demandée : la sélection du texte reste celle du terminal', () => {
  const t = viewport();
  t.prompt();
  t.input.write('bonjour');
  assert.ok(!t.screen.includes(MOUSE_ON));
  t.input.write(click(3));
  assert.deepEqual(t.opened, []);
  assert.equal(t.rl.line, 'bonjour');
  t.close();
});

test('F2 ouvre la liste en haut, active les clics et un clic ouvre la session comme Entrée', () => {
  const t = viewport();
  t.prompt();
  t.input.write('\x1bOQ');
  assert.equal(t.screen.split(MOUSE_ON).length, 2);
  assert.ok(t.screen.includes('ou clic · Entrée ouvrir'));
  const row = rowOf(t.screen, 'Projet B');
  assert.equal(row, 3);
  assert.equal(rowOf(t.screen, 'Projet A'), 2);
  t.input.write(click(row));
  assert.deepEqual(t.opened, ['b']);
  assert.equal(t.rl.line, '');
  assert.equal(t.rl.history.length, 0);
  assert.ok(last(t.screen, MOUSE_OFF) > last(t.screen, MOUSE_ON));
  t.input.write(click(row));
  assert.deepEqual(t.opened, ['b']);
  t.close();
});

test('dans la liste F2 un clic hors des sessions, un clic droit ou la molette ne font rien', () => {
  const t = viewport();
  t.prompt();
  t.input.write('\x1bOQ');
  t.input.write(click(20));
  t.input.write(click(1));
  t.input.write(click(3, 10, 2));
  t.input.write('\x1b[<64;10;3M\x1b[<65;10;3M\x1b[<35;10;3M\x1b[<4;10;3M');
  assert.deepEqual(t.opened, []);
  assert.equal(t.rl.line, '');
  assert.ok(t.screen.includes('1/3'));
  t.input.write('\x1b[B');
  t.input.write('\r');
  assert.deepEqual(t.opened, ['b']);
  t.close();
});

test('la palette est cliquable : un clic sélectionne et valide comme Entrée', () => {
  const t = viewport();
  t.prompt();
  t.input.write('/');
  assert.ok(t.screen.includes(MOUSE_ON));
  assert.ok(t.screen.includes('ou clic · taper pour filtrer'));
  const row = rowOf(t.screen, '/effort');
  assert.ok(row > 3);
  t.input.write(click(row, 40));
  assert.deepEqual(t.submitted, ['/effort']);
  assert.ok(last(t.screen, MOUSE_OFF) > last(t.screen, MOUSE_ON));
  assert.ok(!/[\d;]M/.test(t.rl.history.join('')));
  assert.deepEqual([...t.rl.history], ['/effort']);
  t.prompt();
  t.input.write('/');
  t.input.write(click(rowOf(t.screen, '/model')));
  assert.deepEqual(t.submitted, ['/effort', '/model']);
  t.close();
});

test('un clic sur une commande qui attend un argument la complète sans l’envoyer, comme Entrée', () => {
  const t = viewport();
  t.prompt();
  t.input.write('/');
  t.input.write(click(rowOf(t.screen, '/cd')));
  assert.deepEqual(t.submitted, []);
  assert.equal(t.rl.line, '/cd ');
  assert.equal(t.rl.cursor, 4);
  t.input.write('src');
  assert.equal(t.rl.line, '/cd src');
  t.close();
});

test('les clics ne tapent rien : aucun octet du protocole dans la saisie, même coupé en morceaux', () => {
  const t = viewport();
  t.prompt();
  t.input.write('/');
  const row = rowOf(t.screen, '/effort');
  t.input.write('x');
  assert.equal(t.rl.line, '/x');
  t.input.write('\x7f');
  t.input.write(`\x1b[<0;40;${row}`);
  t.input.write('M\x1b[<0;40;');
  t.input.write(`${row}m`);
  assert.deepEqual(t.submitted, ['/effort']);
  assert.equal(t.rl.line, '');
  t.close();
});

test('pendant une réponse on ne clique pas, et un clic tardif ne s’écrit pas dans la saisie', () => {
  const t = viewport({ mouse: 'always' });
  t.prompt();
  t.input.write('ok\r');
  assert.deepEqual(t.submitted, ['ok']);
  t.input.write(click(3));
  assert.deepEqual(t.opened, []);
  assert.equal(t.rl.line, '');
  t.prompt();
  t.input.write(click(3));
  assert.deepEqual(t.opened, ['b']);
  t.close();
});

test('en mode toujours les sessions visibles en haut sont cliquables directement', () => {
  const t = viewport({ mouse: 'always' });
  t.prompt();
  assert.ok(t.screen.includes(MOUSE_ON));
  assert.ok(!t.screen.includes('ou clic'));
  assert.equal(rowOf(t.screen, 'Projet A'), 2);
  assert.equal(rowOf(t.screen, 'Projet C'), 4);
  t.input.write(click(4));
  assert.deepEqual(t.opened, ['c']);
  t.input.write('/');
  t.input.write(click(2));
  assert.deepEqual(t.opened, ['c']);
  t.close();
});

test('HUB_MOUSE=off ne demande jamais la souris mais avale quand même les rapports', () => {
  const t = viewport({ mouse: 'off' });
  t.prompt();
  t.input.write('\x1bOQ');
  assert.ok(t.screen.includes('↑↓ choisir · Entrée ouvrir'));
  t.input.write(click(3));
  t.input.write('\x1bOQ');
  t.input.write('/');
  t.input.write(click(3));
  assert.ok(!t.screen.includes(MOUSE_ON));
  assert.deepEqual(t.opened, []);
  assert.equal(t.rl.line, '/');
  t.close();
});

test('suspendre ou fermer coupe la souris avant de rendre l’écran, la reprise la remet si besoin', () => {
  const t = viewport();
  t.prompt();
  t.input.write('\x1bOQ');
  const row = rowOf(t.screen, 'Projet B');
  t.clear();
  t.prompt.suspend();
  assert.ok(t.screen.startsWith(`\x1b[?2004l${MOUSE_OFF}\x1b[r`));
  assert.ok(t.screen.endsWith('\x1b[?1049l'));
  t.input.write(click(row));
  assert.deepEqual(t.opened, []);
  t.clear();
  t.prompt.resume();
  assert.ok(t.screen.includes(MOUSE_ON));
  t.input.write(click(row));
  assert.deepEqual(t.opened, ['b']);
  t.input.write('\x1bOQ');
  t.clear();
  const exitListeners = process.listenerCount('exit');
  t.rl.close();
  assert.ok(t.screen.endsWith(`\x1b[?2004l${MOUSE_OFF}\x1b[r\x1b[?25h\x1b[?1049l`));
  assert.equal(process.listenerCount('exit'), exitListeners - 1);
  t.input.destroy();
  t.output.destroy();
});

test('le collage entre marqueurs et Ctrl+V fonctionnent avec la souris active', async () => {
  let clipboard = 'depuis le presse-papiers';
  const t = viewport({ readClipboard: async () => clipboard });
  t.prompt();
  t.input.write('/');
  assert.ok(t.screen.includes(MOUSE_ON));
  t.input.write('\x1b[200~ligne 1\nligne 2\x1b[201~');
  assert.equal(t.rl.line, '/ligne 1\nligne 2');
  assert.deepEqual(t.submitted, []);
  t.input.write(click(2));
  t.input.write('\x16');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.rl.line, '/ligne 1\nligne 2depuis le presse-papiers');
  clipboard = '';
  t.close();
});

test('un rapport de souris collé entre les marqueurs reste du texte collé', () => {
  const t = viewport();
  t.prompt();
  t.input.write('\x1b[200~a\x1b[<0;3;3Mb\x1b[201~');
  assert.ok(t.rl.line.startsWith('a') && t.rl.line.endsWith('b'));
  assert.deepEqual(t.opened, []);
  assert.deepEqual(t.submitted, []);
  t.close();
});

function menu(options = {}) {
  const t = terminal();
  const items = ['alpha', 'beta', 'gamma'].map((id) => ({ id, label: id.toUpperCase(), detail: `détail ${id}` }));
  const exitListeners = process.listenerCount('exit');
  const result = choose({ title: 'Modèle', items, current: 'alpha', input: t.input, output: t.output, ...options });
  return Object.assign(t, { items, result, exitListeners });
}

test('le menu choose active les clics à l’ouverture et un clic valide comme Entrée', async () => {
  const m = menu();
  assert.ok(m.screen.startsWith(`\x1b[?1049h\x1b[r\x1b[?25l${MOUSE_ON}`));
  assert.ok(m.screen.includes('ou clic choisir · Entrée valider'));
  assert.equal(process.listenerCount('exit'), m.exitListeners + 1);
  m.input.write(click(5));
  assert.equal(await m.result, 'beta');
  assert.ok(m.screen.endsWith(`${MOUSE_OFF}\x1b[?25h\x1b[?1049l`));
  assert.equal(process.listenerCount('exit'), m.exitListeners);
  assert.equal(m.input.isRaw, undefined);
  m.input.destroy();
  m.output.destroy();
});

test('dans choose : filtre, clic sur l’indice filtré, clics hors liste et molette sans effet', async () => {
  const m = menu();
  m.input.write('amm');
  m.input.write(click(2));
  m.input.write(click(3));
  m.input.write(click(5));
  m.input.write(click(4, 10, 2));
  m.input.write('\x1b[<65;1;4M');
  m.input.write(`\x1b[<0;10;4`);
  m.input.write('M');
  assert.equal(await m.result, 'gamma');
  m.input.destroy();
  m.output.destroy();
});

test('dans choose les rapports ne tapent rien dans la recherche et Échap / Ctrl+C rendent la main', async () => {
  const m = menu();
  m.input.write(click(30));
  m.input.write('\x1b[<0;1;1M');
  const text = stripVTControlCharacters(m.screen).replace(/ +\r\n/g, '\r\n');
  assert.ok(text.endsWith('Échap retour'));
  assert.ok(!/Rechercher : ?\S/.test(text));
  m.input.write('\x03');
  assert.equal(await m.result, null);
  assert.ok(m.screen.endsWith(`${MOUSE_OFF}\x1b[?25h\x1b[?1049l`));
  m.input.destroy();
  m.output.destroy();
});

test('choose sans souris : pas de protocole demandé, rapports tardifs avalés', async () => {
  const m = menu({ mouse: 'off' });
  assert.ok(!m.screen.includes(MOUSE_ON));
  assert.ok(m.screen.includes('↑↓ choisir'));
  m.input.write(click(5));
  m.input.write('\r');
  assert.equal(await m.result, 'alpha');
  assert.ok(!m.screen.includes(MOUSE_OFF));
  m.input.destroy();
  m.output.destroy();
});
