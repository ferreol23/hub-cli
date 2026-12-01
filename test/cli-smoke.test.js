import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('ouvre le chat interactif, affiche le statut et quitte sans appeler de modèle', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-cli-smoke-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = fileURLToPath(new URL('../bin/hub-cli.js', import.meta.url));
  const result = spawnSync(process.execPath, [bin], {
    cwd: root,
    env: { ...process.env, APPDATA: root, HOME: root, NO_COLOR: '1' },
    input: '/sessions\n/status\n/exit\n',
    encoding: 'utf8',
    timeout: 10000,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /hub-cli/);
  assert.match(result.stdout, /codex\/default/);
  assert.match(result.stdout, /Aucune session/);
  assert.ok(fs.existsSync(path.join(root, 'hub-cli', 'sessions')));
});
