import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { cleanSecret, createSecretInput, promptSecret, readClipboard } from '../src/secrets.js';

function terminal() {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.isRaw = false;
  stdin.setRawMode = (mode) => { stdin.isRaw = mode; };
  const stdout = new PassThrough();
  let screen = '';
  stdout.on('data', (data) => { screen += data.toString(); });
  return { stdin, stdout, screen: () => screen };
}

test('cleanSecret retire marqueurs, séquences de touches et retours à la ligne', () => {
  assert.equal(cleanSecret('\x1b[200~sk-abc\r\n-def\x1b[201~\n'), 'sk-abc-def');
  assert.equal(cleanSecret('a\x1b[Ab\x1bOQc\t'), 'abc');
});

test('la saisie masquée gère collage entre marqueurs, collage brut, Ctrl+V, effacement, Entrée et Ctrl+C', () => {
  let input = createSecretInput();
  assert.equal(input.push('\x1b[200~sk-ab\r\ncd'), undefined);
  assert.equal(input.push('\x1b'), undefined);
  assert.equal(input.push('[201~'), undefined);
  assert.equal(input.value, 'sk-abcd');
  assert.equal(input.push('ef\x7f\x7f\r'), 'done');
  assert.equal(input.value, 'sk-abcd');

  input = createSecretInput();
  assert.equal(input.push('sk-12\r\n34\r\n'), 'done');
  assert.equal(input.value, 'sk-1234');

  input = createSecretInput();
  assert.equal(input.push('sk-12\r\n34'), undefined);
  assert.equal(input.value, 'sk-1234');
  assert.equal(input.push('\x16'), 'paste');
  input.add('-fin\r\n');
  assert.equal(input.value, 'sk-1234-fin');
  assert.equal(input.push('\x03'), 'cancel');
});

test('promptSecret ne montre jamais la clé, accepte les collages et restaure le terminal', async () => {
  const t = terminal();
  const pending = promptSecret('Clé : ', { stdin: t.stdin, stdout: t.stdout, clipboard: async () => 'sk-presse\r\npapier\r\n' });
  assert.equal(t.stdin.isRaw, true);
  t.stdin.write('\x1b[200~sk-colle\r\nmarqueurs\x1b[201~');
  t.stdin.write('\x16');
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  t.stdin.write('\r');
  assert.equal(await pending, 'sk-collemarqueurssk-pressepapier');
  assert.ok(t.screen().includes('\x1b[?2004h'));
  assert.ok(t.screen().includes('\x1b[?2004l'));
  for (const part of ['sk-', 'colle', 'presse']) assert.ok(!t.screen().includes(part));
  assert.equal(t.stdin.isRaw, false);
  assert.equal(t.stdin.listenerCount('data'), 0);
});

test('Ctrl+C annule la saisie masquée, ignore un presse-papiers tardif et restaure tout', async () => {
  const t = terminal();
  t.stdin.isRaw = true;
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const pending = promptSecret('Clé : ', { stdin: t.stdin, stdout: t.stdout, clipboard: () => slow });
  t.stdin.write('abc\x16');
  t.stdin.write('\x03');
  await assert.rejects(pending, /Annulé/);
  release('tardif');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(t.stdin.isRaw, true);
  assert.equal(t.stdin.listenerCount('data'), 0);
  assert.ok(t.screen().includes('\x1b[?2004l'));
  assert.ok(!t.screen().includes('abc'));
});

test('readClipboard lit le vrai presse-papiers Windows puis le remet comme il était', { skip: process.platform !== 'win32' }, async (context) => {
  const powershell = (command, text) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
    { env: { ...process.env, HUB_TEST_CLIP: text ?? '' }, windowsHide: true, encoding: 'utf8' });
  const original = await readClipboard();
  if (!original && powershell('if (Get-Clipboard) { "full" }').trim()) return context.skip('presse-papiers non textuel : laissé intact');
  try {
    powershell('Set-Clipboard -Value $env:HUB_TEST_CLIP', 'ligne é1\r\nligne 2 ✓');
    assert.equal(await readClipboard(), 'ligne é1\r\nligne 2 ✓');
    powershell('Set-Clipboard -Value $env:HUB_TEST_CLIP', 'x');
    assert.equal(await readClipboard(10), '');
  } finally {
    powershell(original ? 'Set-Clipboard -Value $env:HUB_TEST_CLIP' : 'Set-Clipboard -Value $null', original);
  }
  assert.equal(await readClipboard(), original);
});
