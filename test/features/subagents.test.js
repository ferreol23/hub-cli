import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listAgents, runSubagent } from '../../src/features/subagents.js';

test('charge les agents et appelle une boucle isolée avec le modèle demandé', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-agents-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => root);
  const cwd = path.join(root, 'projet');
  const userAgents = path.join(root, '.claude', 'agents');
  const projectAgents = path.join(cwd, '.claude', 'agents');
  fs.mkdirSync(userAgents, { recursive: true });
  fs.mkdirSync(projectAgents, { recursive: true });
  fs.writeFileSync(path.join(userAgents, 'global.md'), 'Consigne globale');
  fs.writeFileSync(path.join(userAgents, 'audit.md'), 'Autre version');
  fs.writeFileSync(path.join(projectAgents, 'check.md'), '---\nname: audit\ndescription: Relis le code.\ntools:\n  - Read\n  - Grep\nmodel: mini\n---\nConsigne locale.');
  const agents = listAgents(cwd);
  assert.deepEqual(agents.map((agent) => agent.name), ['audit', 'explore', 'general', 'global']);
  const agent = agents.find((item) => item.name === 'audit');
  assert.deepEqual(agent.tools, ['Read', 'Grep']);
  assert.equal(agent.description, 'Relis le code.');

  const result = await runSubagent({ agent, task: 'Vérifie le projet.', cwd, runAgent: async ({ task, history, cwd: received, model }) => {
    assert.deepEqual(history, []);
    assert.equal(received, cwd);
    assert.equal(model, 'mini');
    assert.match(task, /Consigne locale\./);
    assert.match(task, /Vérifie le projet\./);
    return { text: 'Terminé.', messages: ['interne'] };
  } });
  assert.equal(result, 'Terminé.');
});

test('explore filtre les outils et refuse un appel hors liste dans la boucle native', async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-explore-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const disallowedFile = path.join(cwd, 'interdit.txt');
  await assert.rejects(runSubagent({
    agent: 'explore',
    task: 'Explore ce dossier.',
    cwd,
    provider: {
      async chat(model, messages, { tools }) {
        assert.ok(tools.some((tool) => tool.name === 'read_file'));
        assert.ok(tools.every((tool) => tool.risk === 'read'));
        assert.equal(messages.length, 1);
        return { text: '', toolCalls: [{ id: 'test', name: 'write_file', args: { path: disallowedFile, content: 'factice' } }] };
      },
    },
  }), /Outil non autorisé : write_file/);
  assert.equal(fs.existsSync(disallowedFile), false);
});

test('explore fonctionne avec un fournisseur CLI en mode lecture seule', async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-explore-cli-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  let options;
  const result = await runSubagent({
    agent: 'explore',
    task: 'Inspecte le projet.',
    cwd,
    model: 'default',
    provider: {
      id: 'codex',
      async agent(model, task, opts) {
        options = { model, task, ...opts };
        return 'Analyse terminée.';
      },
    },
  });
  assert.equal(result, 'Analyse terminée.');
  assert.equal(options.model, 'default');
  assert.equal(options.cwd, cwd);
  assert.equal(options.mode, 'readonly');
  assert.match(options.task, /Explore le projet en lecture seule/);
  assert.match(options.task, /Inspecte le projet/);
});
