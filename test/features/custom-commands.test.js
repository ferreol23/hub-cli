import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandCommand, isCustomCommand, listCommands } from '../../src/features/custom-commands.js';

test('charge les trois dossiers et développe les arguments sans les réinterpréter', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-commands-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => root);
  const cwd = path.join(root, 'projet');
  const userClaude = path.join(root, '.claude', 'commands');
  const userHub = path.join(root, '.hub-cli', 'commands');
  const project = path.join(cwd, '.claude', 'commands');
  for (const dir of [userClaude, userHub, project]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(userClaude, 'check.md'), 'Claude');
  fs.writeFileSync(path.join(userHub, 'check.md'), 'Hub');
  fs.writeFileSync(path.join(userHub, 'aide.md'), 'Aide');
  assert.equal(expandCommand('check', '', cwd), 'Hub');

  fs.writeFileSync(path.join(project, 'check.md'), '\uFEFF---\r\ndescription: "Vérifie le projet"\r\nargument-hint: <fichier> <cible>\r\n---\r\n$1 → $2 ($3)\nTout : $ARGUMENTS');
  const commands = listCommands(cwd);
  assert.deepEqual(commands.map((command) => command.name), ['aide', 'check']);
  assert.equal(commands[1].description, 'Vérifie le projet');
  assert.equal(commands[1].argumentHint, '<fichier> <cible>');
  const args = String.raw`"C:\mes docs\a.txt" '$1'`;
  assert.equal(expandCommand('/check', args, cwd), `C:\\mes docs\\a.txt → $1 ()\nTout : ${args}`);
  assert.equal(expandCommand('aide', 'vite', cwd), 'Aide\n\nARGUMENTS : vite');
  assert.equal(expandCommand('../introuvable', '', cwd), null);
  assert.equal(isCustomCommand('status', new Set(['status']), new Set()), false);
  assert.equal(isCustomCommand('seo-audit', new Set(), new Set(['seo-audit'])), false);
  assert.equal(isCustomCommand('mon-outil', new Set(), new Set()), true);
});
