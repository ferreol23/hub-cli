import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, reduce, render } from '../../src/ui/sessions.js';
import { vlen } from '../../src/ui/layout.js';

const sessions = [
  { dir: 'one', name: '2026-12-01-chat', meta: { title: 'Première session', messages: [{ role: 'user', content: 'Projet alpha' }] } },
  { dir: 'two', name: '2026-12-01-run', meta: { title: 'Deuxième session', messages: [{ role: 'user', content: 'Projet beta' }] } },
];

test('le sélecteur filtre, navigue et reprend seulement une session choisie', () => {
  let state = initialState(sessions);
  state = reduce(state, { name: 'down' });
  assert.equal(state.cursor, 1);
  state = reduce(state, { name: 'return' });
  assert.equal(state.result.dir, 'two');

  state = initialState(sessions);
  state = reduce(state, { sequence: 'b', name: 'b' });
  assert.deepEqual(state.items.map((item) => item.dir), ['two']);
});

test('le sélecteur affiche les sessions modifiées le plus récemment en premier', () => {
  const dated = sessions.map((item, index) => ({
    ...item,
    meta: { ...item.meta, updated: index ? '2026-12-01T10:00:00Z' : '2026-12-01T11:00:00Z' },
  }));
  assert.equal(initialState(dated).items[0].dir, 'one');
});

test('Échap efface la recherche avant de fermer le sélecteur', () => {
  let state = initialState(sessions);
  state = reduce(state, { sequence: 'x', name: 'x' });
  state = reduce(state, { name: 'escape' });
  assert.equal(state.result, null);
  assert.equal(state.query, '');
  state = reduce(state, { name: 'escape' });
  assert.deepEqual(state.result, { action: 'quit' });
});

test('Ctrl+N propose une nouvelle conversation depuis le sélecteur', () => {
  const state = reduce(initialState(sessions), { name: 'n', ctrl: true });
  assert.deepEqual(state.result, { action: 'new' });
});

test('Ctrl+A donne accès aux conversations des autres projets', () => {
  const items = sessions.map((s, i) => ({ ...s, meta: { ...s.meta, workdir: i ? 'C:/other' : 'C:/project' } }));
  let state = initialState(items, 12, 'C:/project');
  assert.equal(state.items.length, 1);
  state = reduce(state, { ctrl: true, name: 'a' });
  assert.equal(state.items.length, 2);
});

test('le résumé indique une estimation sans inventer la fenêtre du modèle', () => {
  const lines = render(initialState(sessions), { width: 100, height: 18 });
  assert.ok(lines.every((line) => vlen(line) <= 100));
  assert.ok(lines.some((line) => line.includes('fenêtre fournisseur inconnue')));
});
