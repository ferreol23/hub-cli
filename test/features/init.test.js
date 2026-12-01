import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildInitPrompt, loadProjectMemory } from '../../src/features/init.js';

test('assemble les mémoires présentes dans l’ordre et prépare un prompt /init', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-init-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  assert.equal(loadProjectMemory(cwd), '');
  fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'Troisième');
  fs.writeFileSync(path.join(cwd, 'HUB.md'), '\uFEFFPremière');
  fs.writeFileSync(path.join(cwd, 'CLAUDE.md'), 'Deuxième');
  assert.equal(loadProjectMemory(cwd), '## HUB.md\nPremière\n\n## CLAUDE.md\nDeuxième\n\n## AGENTS.md\nTroisième');
  const prompt = buildInitPrompt(cwd);
  assert.ok(prompt.includes(cwd));
  assert.match(prompt, /HUB\.md/);
  assert.match(prompt, /conventions/);
  assert.match(prompt, /tests/);
});
