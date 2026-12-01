import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAgent } from '../../src/agent/loop.js';

for (const permission of ['readonly', 'ask']) {
  test(`chat avec outils : écriture puis lecture en mode ${permission}`, async (t) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-access-'));
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
    let step = 0;
    let confirmations = 0;
    const file = 'note.txt';
    const backend = { id: 'fixture', chat: async (_model, msgs, { tools }) => {
      if (++step === 1) {
        assert.equal(tools.some((tool) => tool.name === 'write_file'), permission === 'ask');
        return { text: '', toolCalls: [{ id: '1', name: 'write_file', args: { path: file, content: 'bonjour' } }] };
      }
      if (step === 2 && permission === 'ask') return { text: '', toolCalls: [{ id: '2', name: 'read_file', args: { path: file } }] };
      assert.match(msgs.at(-1).content, permission === 'ask' ? /bonjour/ : /Refusé/);
      return { text: 'terminé', toolCalls: [] };
    } };
    const result = await runAgent({ provider: backend, model: 'fixture', task: 'test', cwd, permission,
      log() {}, confirm: async () => { confirmations++; return true; } });
    assert.equal(result.text, 'terminé');
    assert.equal(confirmations, permission === 'ask' ? 1 : 0);
    assert.equal(fs.existsSync(path.join(cwd, file)), permission === 'ask');
  });
}
