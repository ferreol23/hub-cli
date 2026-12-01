import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortSessions } from '../src/session.js';

test('trie les sessions par dernière activité sans modifier la liste reçue', () => {
  const sessions = [
    { name: 'ancienne', meta: { created: '2026-11-30T10:00:00Z', updated: '2026-11-30T12:00:00Z' } },
    { name: 'récente', meta: { created: '2026-11-30T11:00:00Z', updated: '2026-11-30T13:00:00Z' } },
  ];
  const result = sortSessions(sessions);
  assert.deepEqual(result.map((session) => session.name), ['récente', 'ancienne']);
  assert.equal(sessions[0].name, 'ancienne');
});
