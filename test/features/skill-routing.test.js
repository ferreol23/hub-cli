import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { skillPackPrompt, installedSkillPacks } from '../../src/features/skill-routing.js';
import { runAgent } from '../../src/agent/loop.js';

test('un pack du catalogue reste reconnu après installation partielle, sans ajouter les membres absents', () => {
  const installed = { id: 'algolia-install-auth', description: 'Connexion', file: 'C:/skills/algolia/SKILL.md' };
  const packs = installedSkillPacks([installed], [], [{
    id: 'algolia', label: 'Algolia', members: [{ id: installed.id }, { id: 'algolia-common-errors' }],
  }]);
  assert.equal(packs.length, 1);
  assert.deepEqual(packs[0].members, [installed]);
  assert.match(packs[0].description, /1 spécialité installée/);
  assert.ok(skillPackPrompt(packs[0]).includes(installed.file));
  assert.ok(!skillPackPrompt(packs[0]).includes('algolia-common-errors'));
});

test('un pack présente les spécialités ; l’agent lit seulement le skill choisi', async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-pack-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const motion = path.join(cwd, 'after-effects', 'SKILL.md');
  const edit = path.join(cwd, 'premiere', 'SKILL.md');
  for (const file of [motion, edit]) fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(motion, 'CONSIGNES_MOTION : utiliser des images clés.');
  fs.writeFileSync(edit, 'CONSIGNES_MONTAGE : couper entre les plans.');
  const pack = { id: 'adobe', members: [
    { id: 'after-effects', description: 'Animer avec After Effects', file: motion },
    { id: 'premiere', description: 'Monter avec Premiere', file: edit },
  ] };
  const prompt = skillPackPrompt(pack);
  assert.ok(prompt.includes('after-effects') && prompt.includes('premiere'));
  assert.ok(!prompt.includes('CONSIGNES_MOTION') && !prompt.includes('CONSIGNES_MONTAGE'));
  let calls = 0;
  const provider = { id: 'fixture', chat: async (_model, messages) => {
    if (++calls === 1) return { text: '', toolCalls: [
      { id: 'read-selected', name: 'read_file', args: { path: motion } },
    ] };
    assert.match(messages.at(-1).content, /CONSIGNES_MOTION/);
    assert.ok(!messages.some((m) => m.content.includes('CONSIGNES_MONTAGE')));
    return { text: 'Spécialité After Effects choisie.', toolCalls: [] };
  } };
  const result = await runAgent({ provider, model: 'fixture', task: prompt + 'Anime mon logo.',
    cwd, permission: 'readonly', log() {} });
  assert.equal(calls, 2);
  assert.equal(result.requestMessage, result.messages.find((message) => message.role === 'user'));
  assert.equal(result.text, 'Spécialité After Effects choisie.');
  assert.equal(skillPackPrompt(null), '');
});
