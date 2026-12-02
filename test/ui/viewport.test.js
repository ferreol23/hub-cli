import test from 'node:test';
import assert from 'node:assert/strict';
import readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { createViewport } from '../../src/ui/viewport.js';
import { theme } from '../../src/ui/theme.js';
import { clockOf, replaySession } from '../../src/session.js';

test('l’attente anime seulement la ligne du bas et s’arrête au retour à la saisie', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1000 });
  const previousSpinner = process.env.HUB_NO_SPINNER;
  delete process.env.HUB_NO_SPINNER;
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  Object.assign(output, { isTTY: true, columns: 80, rows: 24 });
  let screen = '';
  output.on('data', (data) => { screen += data.toString(); });
  const rl = readline.createInterface({ input, output, terminal: true });
  const status = { model: 'fixture', permission: 'travail', messages: [] };
  const prompt = createViewport(rl, () => status, () => []);
  t.after(() => {
    rl.close(); input.destroy(); output.destroy();
    if (previousSpinner === undefined) delete process.env.HUB_NO_SPINNER;
    else process.env.HUB_NO_SPINNER = previousSpinner;
  });
  prompt();
  input.write('Une question\r');
  assert.match(stripVTControlCharacters(screen), /Réflexion… · 0 s/);
  screen = '';
  t.mock.timers.tick(100);
  assert.match(screen, /\x1b\[22;1H\x1b\[2K/);
  assert.equal((screen.match(/\x1b\[2K/g) || []).length, 1, 'ne pas repeindre la conversation');
  const frame = stripVTControlCharacters(screen);
  screen = '';
  t.mock.timers.tick(100);
  assert.notEqual(stripVTControlCharacters(screen), frame, 'le symbole doit bouger');
  t.mock.timers.tick(1000);
  assert.match(stripVTControlCharacters(screen), /Réflexion… · 1 s/);
  status.streaming = 'Début de réponse';
  screen = '';
  t.mock.timers.tick(100);
  assert.match(stripVTControlCharacters(screen), /Rédaction…/);
  prompt.suspend();
  screen = '';
  t.mock.timers.tick(500);
  assert.equal(screen, '', 'aucune écriture pendant une confirmation ou un menu externe');
  prompt.resume();
  assert.match(stripVTControlCharacters(screen), /Rédaction…/);
  output.columns = 24;
  output.rows = 8;
  screen = '';
  output.emit('resize');
  assert.match(stripVTControlCharacters(screen), /Rédaction… · 1 s/);
  assert.doesNotMatch(screen, /Échap pour interrompre/, 'laisser la priorité à l’état sur écran étroit');
  prompt();
  screen = '';
  t.mock.timers.tick(1000);
  assert.equal(screen, '', 'arrêter de dessiner dès que la saisie revient');
  input.write('Nouvelle question\r');
  assert.match(stripVTControlCharacters(screen), /· 0 s/, 'remettre la durée à zéro');
  rl.close();
  screen = '';
  t.mock.timers.tick(1000);
  assert.equal(screen, '', 'aucune écriture après fermeture');
});

test('le vrai readline garde la saisie en bas, restaure les modes et supporte le redimensionnement', () => {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  output.isTTY = true;
  output.columns = 100;
  output.rows = 30;
  let screen = '';
  output.on('data', (data) => { screen += data.toString(); });
  const rl = readline.createInterface({ input, output, terminal: true });
  const original = rl._refreshLine;
  const prompt = createViewport(rl, () => ({ model: 'fixture', title: 'Saved session', dir: 'C:/project', usage: 'API : 24 tok mesurés', permission: 'lecture seule', messages: [] }), () => []);
  prompt();
  rl.write('a'.repeat(300));
  assert.ok(screen.includes('\x1b[30;1H'));
  assert.ok(screen.includes('24 tok mesurés'));
  assert.ok(screen.includes('Saved session'));
  output.columns = 40;
  output.rows = 12;
  output.emit('resize');
  assert.ok(screen.includes('\x1b[12;'));
  prompt.suspend();
  assert.equal(rl._refreshLine, original);
  prompt.resume();
  assert.notEqual(rl._refreshLine, original);
  rl.close();
  assert.equal(rl._refreshLine, original);
  assert.ok(screen.endsWith('\x1b[r\x1b[?25h\x1b[?1049l'));
  input.destroy();
  output.destroy();
});

test('Ctrl+C annule la liste F2 sans fermer readline ni perdre la saisie', (t) => {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  Object.assign(output, { isTTY: true, columns: 80, rows: 24 });
  output.resume();
  const rl = readline.createInterface({ input, output, terminal: true });
  t.after(() => { rl.close(); input.destroy(); output.destroy(); });
  const prompt = createViewport(rl, () => ({
    model: 'fixture', messages: [], sessions: [{ dir: 'a', title: 'Session A' }],
  }), () => []);
  const lines = [];
  rl.on('line', (line) => lines.push(line));
  prompt();
  input.write('brouillon');
  input.write('\x1bOQ');
  input.write('\x03');
  assert.notEqual(rl.closed, true, 'annuler F2 ne doit pas quitter le chat');
  assert.equal(rl.line, 'brouillon');
  input.write('\r');
  assert.deepEqual(lines, ['brouillon']);
});

test('quitter rend l’écran principal avant que readline restaure le mode clavier', () => {
  const events = [];
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = (raw) => events.push(raw ? 'raw' : 'cooked');
  const output = new PassThrough();
  Object.assign(output, { isTTY: true, columns: 80, rows: 24 });
  output.on('data', (data) => { if (data.toString().includes('\x1b[?1049l')) events.push('main-screen'); });
  const rl = readline.createInterface({ input, output, terminal: true });
  const originalClose = rl.close;
  const prompt = createViewport(rl, () => ({ model: 'fixture', messages: [] }), () => []);
  prompt();
  events.length = 0;
  rl.close();
  assert.deepEqual(events, ['main-screen', 'cooked']);
  assert.equal(rl.close, originalClose);
  input.destroy();
  output.destroy();
});

test('le retour au compositeur réactive stdin même si un menu l’a arrêté directement', async (t) => {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  Object.assign(output, { isTTY: true, columns: 80, rows: 24 });
  output.resume();
  const rl = readline.createInterface({ input, output, terminal: true });
  t.after(() => { rl.close(); input.destroy(); output.destroy(); });
  const prompt = createViewport(rl, () => ({ model: 'fixture', messages: [] }), () => []);
  prompt();
  // A secondary UI pauses the shared stream without updating rl.paused.
  input.pause();
  prompt();
  assert.equal(input.isPaused(), false, 'le chat doit garder un lecteur actif');
  const lines = [];
  rl.on('line', (line) => lines.push(line));
  input.write('/status\r');
  await new Promise(setImmediate);
  assert.deepEqual(lines, ['/status']);
});

test('la palette navigue, complète et valide les commandes sans historique readline', () => {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  output.isTTY = true;
  output.columns = 80;
  output.rows = 20;
  let screen = '';
  output.on('data', (data) => { screen += data.toString(); });
  const rl = readline.createInterface({ input, output, terminal: true });
  const items = [['/model', 'Choisir un modèle'], ['/effort', 'Régler l’effort'], ['@agent', 'Utiliser un agent']];
  const prompt = createViewport(rl, () => ({ model: 'fixture', permission: 'lecture', messages: [],
    sessions: [{ dir: 'a', title: 'Session A' }],
  }), (q) => items.filter(([name]) => name.startsWith(q)));
  const submitted = [];
  rl.on('line', (line) => submitted.push(line));
  prompt();

  input.write('/');
  assert.ok(screen.includes('Choisir un modèle'));
  screen = '';
  input.write('\x1bOQ');
  assert.ok(screen.includes('Entrée ouvrir'));
  assert.ok(!screen.includes('taper pour filtrer'));
  input.write('\x1bOQ');
  assert.equal(rl.line, '/');
  assert.ok(screen.includes('\x1b[7m') || screen.includes('\x1b[1m'));
  input.write('\x1b[B');
  assert.equal(rl.line, '/');
  assert.equal(rl.history.length, 0);
  input.write('\t');
  assert.equal(rl.line, '/effort');
  input.write('\r');
  assert.deepEqual(submitted, ['/effort']);
  prompt();
  input.write('/mod');
  input.write('\r');
  assert.deepEqual(submitted, ['/effort', '/model']);
  rl.close();
  input.destroy();
  output.destroy();
});

// Replays every frame since the last full clear, as the terminal would show it.
function visible(screen, height) {
  const rows = new Map();
  for (const frame of screen.split('\x1b[?2026h').slice(1)) {
    for (const [, row, text] of frame.matchAll(/\x1b\[(\d+);1H\x1b\[2K(.*?)(?=\x1b\[\d+;\d+H|\x1b\[\?2026l)/gs)) rows.set(Number(row), text);
  }
  for (const row of rows.keys()) if (row > height) rows.delete(row);
  return rows;
}

test('les sessions, les compteurs et le bas façon Claude Code tiennent dans l’écran', () => {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  output.isTTY = true;
  output.columns = 80;
  output.rows = 24;
  let screen = '';
  output.on('data', (data) => { screen += data.toString(); });
  const rl = readline.createInterface({ input, output, terminal: true });
  const opened = [];
  const sessions = [{ dir: 'a', title: 'Projet A' }, { dir: 'b', title: 'Projet B' }, { dir: 'c', title: 'Projet C' }];
  const prompt = createViewport(rl, () => ({ model: 'fixture', permission: 'travail', dir: 'C:/hub-cli', title: 'Projet A',
    usage: 'API : 1 200 tok mesurés', context: '~3 000 tokens utilisés (maximum : 200 000, 2 %)',
    messages: [{ role: 'user', content: 'Bonjour' }, { role: 'assistant', content: 'Salut' }],
    sessions, activeDir: 'a', openRecent: (dir) => opened.push(dir),
  }), () => []);
  prompt();
  assert.ok(!/\x1b\[(?:2[5-9]|[3-9]\d);1H/.test(screen));
  let rows = visible(screen, 24);
  assert.equal(rows.size, 24);
  assert.ok(rows.get(1).includes('hub-cli / Projet A'));
  assert.ok(rows.get(1).includes('2 messages · 3 sessions'));
  assert.ok([...rows.values()].some((row) => row.includes('Projet B')));
  // Usage, rule, "> " composer, rule, then the mode with Shift+Tab.
  assert.ok(rows.get(20).includes('fixture') && rows.get(20).includes('1 200 tok mesurés') && rows.get(20).includes('2 %'));
  assert.match(rows.get(21), /^─+$/);
  assert.ok(rows.get(22).startsWith('> '));
  assert.match(rows.get(23), /^─+$/);
  assert.ok(rows.get(24).includes('travail') && rows.get(24).includes('Shift+Tab'));
  assert.ok(screen.endsWith('\x1b[22;3H\x1b[?25h\x1b[?2026l'));

  input.write('\x1bOQ');
  input.write('\x1b[B');
  assert.ok(visible(screen, 24).get(24).includes('2/3'));
  assert.ok(visible(screen, 24).get(24).includes('Entrée ouvrir'));
  input.write('\r');
  assert.deepEqual(opened, ['b']);

  output.columns = 30;
  output.rows = 6;
  screen = '';
  output.emit('resize');
  assert.ok(!/\x1b\[(?:[7-9]|\d\d);1H/.test(screen));
  rows = visible(screen, 6);
  assert.equal(rows.size, 6);
  assert.ok(rows.get(1).includes('hub-cli'));
  assert.ok(rows.get(3).includes('fixture'));
  assert.ok(rows.get(5).startsWith('> '));
  assert.ok(rows.get(6).includes('travail'));
  rl.close();
  input.destroy();
  output.destroy();
});

const BAND = '\x1b[48;2;48;48;48m';

test('les messages s’affichent comme Grok : bloc gris à marges, heure à droite, notices et durée', async () => {
  const level = theme.level;
  theme.level = 3;
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  output.isTTY = true;
  output.columns = 60;
  output.rows = 40;
  let screen = '';
  output.on('data', (data) => { screen += data.toString(); });
  const rl = readline.createInterface({ input, output, terminal: true });
  const asked = '2026-12-01T21:31:00Z';
  const messages = [
    { role: 'user', content: 'Une question assez longue pour être repliée sur deux lignes au moins', at: asked },
    { role: 'assistant', content: 'Premier paragraphe de la réponse.\n\nSecond paragraphe.', at: asked, ms: 5900, model: 'm' },
    { role: 'user', content: 'Ancienne question' },
    { role: 'assistant', content: 'Ancienne réponse' },
  ];
  try {
    const prompt = createViewport(rl, () => ({ model: 'fixture', permission: 'travail', messages }), () => []);
    prompt.reset(replaySession({ messages, events: [{ text: 'Effort : auto → high', after: 0 }] }));
    prompt();
    let rows = [...visible(screen, 40).values()];
    let plain = rows.map((row) => stripVTControlCharacters(row));
    const at = (text) => plain.findIndex((row) => row.includes(text));
    const time = clockOf(asked);

    assert.ok(plain[at('Effort : auto → high')].startsWith('  ◆ '));
    // The question: "> text" two columns in, time on the right, an empty band row above and below.
    const question = at('> Une question');
    assert.ok(plain[question].startsWith('  > Une question'));
    assert.ok(plain[question].trimEnd().endsWith(time));
    assert.equal(plain[question].trimEnd().length, 59 - 2);
    for (const row of [question - 1, question, question + 1, question + 2]) assert.ok(rows[row].includes(BAND), `row ${row}`);
    assert.equal(plain[question - 1].trim(), '');
    assert.equal(plain[question + 2].trim(), '');
    assert.ok(!rows[question + 3].includes(BAND));
    // The answer: same indent, time on its first line, paragraphs apart, then the duration.
    const answer = at('Premier paragraphe');
    assert.ok(plain[answer].startsWith('  Premier paragraphe') && !plain[answer].includes('●'));
    assert.ok(plain[answer].trimEnd().endsWith(time));
    assert.equal(plain[answer].trimEnd().length, plain[question].trimEnd().length);
    assert.equal(plain[answer + 1], '');
    assert.ok(plain[answer + 2].startsWith('  Second paragraphe'));
    assert.equal(plain[at('Travail : 5,9 s')], '  Travail : 5,9 s');
    // Old messages carry no time: none is shown.
    assert.ok(!/\d\d:\d\d/.test(plain[at('> Ancienne question')]));
    assert.ok(!/\d\d:\d\d/.test(plain[at('Ancienne réponse')]));

    // A live turn: the typed question, the streamed answer, then the cli's timing line becomes the duration.
    input.write('Bonjour\r');
    output.write('Réponse en direct\n');
    output.write('  m · 1.2 s\n\n');
    messages.push({ role: 'user', content: 'Bonjour', at: new Date().toISOString() },
      { role: 'assistant', content: 'Réponse en direct', at: new Date().toISOString(), ms: 1234, model: 'm' });
    await new Promise((resolve) => setImmediate(resolve));
    prompt();
    rows = [...visible(screen, 40).values()];
    plain = rows.map((row) => stripVTControlCharacters(row));
    const now = clockOf(new Date());
    assert.ok(rows[at('> Bonjour')].includes(BAND) && plain[at('> Bonjour')].trimEnd().endsWith(now));
    assert.ok(plain[at('Réponse en direct')].trimEnd().endsWith(now) && !rows[at('Réponse en direct')].includes(BAND));
    assert.equal(plain[at('Travail : 1,2 s')], '  Travail : 1,2 s');
    assert.equal(at('m · 1.2 s'), -1);
  } finally {
    theme.level = level;
    rl.close();
    input.destroy();
    output.destroy();
  }
});

test('sans couleurs et sur une petite fenêtre, les messages restent lisibles sans marges', () => {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  output.isTTY = true;
  output.columns = 20;
  output.rows = 20;
  let screen = '';
  output.on('data', (data) => { screen += data.toString(); });
  const rl = readline.createInterface({ input, output, terminal: true });
  const prompt = createViewport(rl, () => ({ model: 'fixture', permission: 'travail', messages: [] }), () => []);
  prompt.reset(replaySession({ messages: [{ role: 'user', content: 'Question', at: '2026-12-01T21:31:00Z' }, { role: 'assistant', content: 'Réponse', ms: 800 }] }));
  prompt();
  const plain = [...visible(screen, 20).values()];
  assert.ok(!screen.includes(BAND));
  assert.ok(plain.includes('> Question'));
  assert.ok(plain.includes('Réponse'));
  assert.ok(plain.includes('Travail : 0,8 s'));
  rl.close();
  input.destroy();
  output.destroy();
});

test('la validation d’un préfixe @ n’exécute rien et le rendu s’adapte aux lignes longues', () => {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  output.isTTY = true;
  output.columns = 24;
  output.rows = 10;
  let screen = '';
  output.on('data', (data) => { screen += data.toString(); });
  const rl = readline.createInterface({ input, output, terminal: true });
  const prompt = createViewport(rl, () => ({ model: 'fixture', permission: 'lecture', messages: [] }), () => [['@agent', 'Description longue de l’agent']]);
  prompt();
  input.write('@ag');
  input.write('\r');
  assert.equal(rl.line, '@agent ');
  assert.ok(screen.includes('@agent'));
  output.columns = 12;
  output.rows = 8;
  output.emit('resize');
  assert.ok(screen.includes('\x1b[8;'));
  rl.close();
  input.destroy();
  output.destroy();
});

function pasteHarness({ columns = 80, rows = 20, readClipboard, items = [] } = {}) {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  output.isTTY = true;
  output.columns = columns;
  output.rows = rows;
  const harness = { input, output, screen: '', submitted: [] };
  output.on('data', (data) => { harness.screen += data.toString(); });
  const rl = readline.createInterface({ input, output, terminal: true });
  rl.on('line', (line) => harness.submitted.push(line));
  harness.rl = rl;
  harness.prompt = createViewport(rl, () => ({ model: 'fixture', permission: 'lecture', messages: [], sessions: [{ dir: 'a', title: 'Session A' }] }),
    (q) => items.filter(([name]) => name.startsWith(q)), { readClipboard });
  harness.prompt();
  harness.close = () => { rl.close(); input.destroy(); output.destroy(); };
  return harness;
}

test('un collage entre marqueurs reste une seule saisie multi-ligne envoyée par un seul Entrée', () => {
  const h = pasteHarness();
  assert.ok(h.screen.includes('\x1b[?2004h'));
  h.input.write('avant ');
  h.input.write('\x1b[200~ligne 1\r\nligne 2\nligne 3\r\n\x1b[201~');
  assert.deepEqual(h.submitted, []);
  assert.equal(h.rl.line, 'avant ligne 1\nligne 2\nligne 3');
  assert.equal(h.rl.cursor, h.rl.line.length);
  assert.ok(h.screen.includes('[3 lignes]'));
  assert.ok(h.screen.includes('ligne 3'));
  h.input.write('\r');
  assert.deepEqual(h.submitted, ['avant ligne 1\nligne 2\nligne 3']);
  assert.equal(h.rl.history[0], 'avant ligne 1 ligne 2 ligne 3');
  h.prompt();
  assert.equal(h.rl.line, '');
  assert.ok(h.screen.includes('ligne 2'));
  h.close();
});

test('les marqueurs de collage arrivant bruts ou coupés en morceaux sont retirés du texte', () => {
  const h = pasteHarness();
  h.input.emit('keypress', undefined, { sequence: '\x1b[200~' });
  for (const sequence of ['a', '\r', 'b']) h.input.emit('keypress', sequence, { sequence });
  h.input.emit('keypress', undefined, { sequence: '\x1b[201~' });
  assert.equal(h.rl.line, 'a\nb');
  h.input.emit('keypress', '\x1b[200~x\ry\x1b[201~', { sequence: '\x1b[200~x\ry\x1b[201~' });
  assert.equal(h.rl.line, 'a\nbx\ny');
  assert.deepEqual(h.submitted, []);
  h.close();
});

test('un collage dont la fin se perd ne bloque pas le clavier', async () => {
  const h = pasteHarness();
  h.input.write('\x1b[200~perdu');
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(h.rl.line, 'perdu');
  h.close();
});

test('Ctrl+V colle le presse-papiers sans bloquer, un presse-papiers vide ne change rien', async () => {
  let clipboard = 'un\r\ndeux\r\n';
  const h = pasteHarness({ readClipboard: async () => clipboard });
  h.input.write('x');
  h.input.write('\x16');
  assert.equal(h.rl.line, 'x');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.rl.line, 'xun\ndeux');
  assert.ok(h.screen.includes('[2 lignes]'));
  assert.ok(!h.rl.line.includes('\x16'));
  clipboard = '';
  h.input.write('\x16');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.rl.line, 'xun\ndeux');
  assert.deepEqual(h.submitted, []);
  h.close();
});

test('le collage ne casse ni la palette, ni F2, ni les petites fenêtres, et se désactive à suspend et close', () => {
  const h = pasteHarness({ columns: 14, rows: 6, items: [['/model', 'Choisir un modèle']] });
  h.input.write('\x1b[200~a\nb\x1b[201~');
  assert.equal(h.rl.line, 'a\nb');
  assert.match(h.screen, /a (↵|\|) b/);
  h.input.write('\x1b[200~\x1b[201~');
  assert.equal(h.rl.line, 'a\nb');
  h.input.write('\x15');
  h.input.write('/mo');
  assert.ok(h.screen.includes('/model'));
  h.input.write('\x1b[200~del\x1b[201~');
  assert.equal(h.rl.line, '/model');
  h.input.write('\x15');
  h.input.write('\x1bOQ');
  h.input.write('\x1b[200~ignoré\x1b[201~');
  assert.equal(h.rl.line, '');
  h.input.write('\x1bOQ');
  h.screen = '';
  h.prompt.suspend();
  assert.ok(h.screen.includes('\x1b[?2004l'));
  h.prompt.resume();
  assert.ok(h.screen.includes('\x1b[?2004h'));
  h.screen = '';
  h.rl.close();
  assert.ok(h.screen.startsWith('\x1b[?2004l'));
  h.input.destroy();
  h.output.destroy();
});
