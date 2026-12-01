import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { chatPrompt } from '../../src/ui/chat.js';

test('le footer interactif affiche le statut sans exception ni dépassement', () => {
  const input = new EventEmitter();
  const output = new PassThrough();
  output.columns = 80;
  output.rows = 24;
  output.isTTY = true;
  let rendered = '';
  output.on('data', (chunk) => { rendered += chunk.toString(); });
  const rl = {
    input, output, terminal: true, line: '',
    getPrompt: () => '> ',
    getCursorPos: () => ({ cols: 2, rows: 0 }),
    setPrompt() {},
    prompt() { output.write('> '); },
    on() {},
    once() {},
  };
  const draw = chatPrompt(rl, () => ({
    model: 'codex/default',
    dir: 'hub-cli',
    permission: 'lecture seule · ~0 tok',
  }), () => []);

  assert.doesNotThrow(draw);
  const plain = stripVTControlCharacters(rendered);
  assert.match(plain, /codex\/default · hub-cli · lecture seule/);
  assert.match(plain, /\/ pour commandes/);
  assert.ok(plain.split(/\r?\n/).every((line) => [...line].length <= 80));
  output.destroy();
});
