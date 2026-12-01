import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { completeMention, expandMentions } from '../../src/features/mentions.js';

test('développe un chemin entre guillemets et conserve les mentions de skills et les adresses', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-mentions-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.mkdirSync(path.join(cwd, 'src'));
  fs.writeFileSync(path.join(cwd, 'src', 'très simple.txt'), 'un café');
  fs.writeFileSync(path.join(cwd, 'src', 'notes.md'), '@skill ou @src/notes.md');

  const result = expandMentions('Lis @"src/très simple.txt" et @src/notes.md, puis @mon-skill. a@b.fr', cwd);
  assert.deepEqual(result.files, ['src/très simple.txt', 'src/notes.md'].map((file) => fs.realpathSync(path.join(cwd, file))));
  assert.match(result.text, /un café/);
  assert.match(result.text, /@skill ou @src\/notes.md/);
  assert.match(result.text, /, puis @mon-skill\. a@b\.fr$/);
  assert.deepEqual(completeMention('@sr', cwd), ['@src/']);
  assert.deepEqual(completeMention('@src/tr', cwd), ['@"src/très simple.txt"']);
});

test('ignore les sorties relatives, les liens sortants, les secrets et les fichiers trop grands', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-mentions-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'projet');
  fs.mkdirSync(cwd);
  const outside = path.join(root, 'ailleurs.txt');
  fs.writeFileSync(outside, 'fichier explicite');
  fs.symlinkSync(root, path.join(cwd, 'lien'), 'junction');
  fs.writeFileSync(path.join(cwd, '.env.test'), 'factice');
  fs.writeFileSync(path.join(cwd, 'gros.txt'), Buffer.alloc(200 * 1024 + 1, 'a'));
  const unchanged = '@../ailleurs.txt @lien/ailleurs.txt @.env.test @gros.txt';

  assert.deepEqual(expandMentions(unchanged, cwd), { text: unchanged, files: [] });
  assert.deepEqual(completeMention('@lien/', cwd), []);
  assert.deepEqual(completeMention('@.env', cwd), []);
  const explicit = expandMentions(`@"${outside}"`, cwd);
  assert.match(explicit.text, /fichier explicite/);
  assert.deepEqual(explicit.files, [fs.realpathSync(outside)]);
});
