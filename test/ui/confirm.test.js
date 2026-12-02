import test from 'node:test';
import assert from 'node:assert/strict';
import readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { askConfirmation } from '../../src/ui/confirm.js';

function terminal(t) {
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  const output = new PassThrough();
  output.resume();
  const rl = readline.createInterface({ input, output, terminal: true });
  t.after(() => { rl.close(); input.destroy(); output.destroy(); });
  return { input, rl };
}

for (const [label, key] of [['Ctrl+C', '\x03'], ['Échap', '\x1b']]) {
  test(`${label} refuse une confirmation et laisse la commande suivante fonctionner`, async (t) => {
    const { input, rl } = terminal(t);
    const lines = [];
    rl.on('line', (line) => lines.push(line));
    const pending = askConfirmation(rl, 'Autoriser ? ');
    input.write(key);
    assert.equal(await pending, '');
    assert.notEqual(rl.closed, true);
    input.write('/status\r');
    assert.deepEqual(lines, ['/status']);
    assert.equal(rl.listenerCount('SIGINT'), 0);
    const next = askConfirmation(rl, 'Autoriser encore ? ');
    input.write('o\r');
    assert.equal(await next, 'o');
    assert.deepEqual(lines, ['/status']);
  });
}

test('fermer le terminal résout aussi la confirmation en refus', async (t) => {
  const { rl } = terminal(t);
  const pending = askConfirmation(rl, 'Autoriser ? ');
  rl.close();
  assert.equal(await pending, '');
  assert.equal(await askConfirmation(rl, 'Fermé ? '), '');
});
