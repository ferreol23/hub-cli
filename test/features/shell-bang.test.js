import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runBang } from '../../src/features/shell-bang.js';

test('exécute PowerShell dans le bon dossier et garde les accents, stderr et le code', async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-bang-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const result = await runBang("!Write-Output (Get-Location).Path; Write-Output 'du café'; [Console]::Error.WriteLine('erreur'); exit 7", cwd);
  assert.equal(result.code, 7);
  assert.ok(result.output.includes(cwd));
  assert.match(result.output, /du café/);
  assert.match(result.output, /erreur/);
});

test('plafonne la sortie en octets et préserve le code du dernier programme', async () => {
  const result = await runBang("!Write-Output ('é' * 30000); cmd.exe /d /c exit 9", os.tmpdir());
  assert.equal(result.code, 9);
  assert.ok(Buffer.byteLength(result.output) <= 20 * 1024);
  assert.match(result.output, /sortie tronquée/);
  assert.doesNotMatch(result.output, /\uFFFD/);
});

test('refuse les lignes qui ne contiennent pas de commande explicite', async () => {
  assert.equal((await runBang('!', os.tmpdir())).code, 1);
  assert.equal((await runBang('Write-Output inattendu', os.tmpdir())).code, 1);
});

test('affiche les erreurs PowerShell en texte', async () => {
  const result = await runBang("!Write-Error 'échec'", os.tmpdir());
  assert.equal(result.code, 1);
  assert.match(result.output, /échec/);
  assert.doesNotMatch(result.output, /CLIXML/);
});

test('arrête la commande après le délai prévu', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    assert.equal(delay, 60_000);
    queueMicrotask(callback);
  });
  const result = await runBang('!Start-Sleep -Seconds 120', os.tmpdir());
  assert.equal(result.code, 124);
  assert.match(result.output, /arrêtée après 60 s/);
});
