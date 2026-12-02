import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockOf, replaySession, sortSessions, restoreChatMessages } from '../src/session.js';

test('restaure les demandes visibles sans écraser un résumé de compaction', () => {
  const previous = { role: 'user', content: 'Ancienne demande', skillPack: 'adobe' };
  const expanded = { ...previous, content: 'Consignes privées du pack\nAncienne demande' };
  const question = { role: 'user', content: 'Anime le logo', skillPack: 'adobe' };
  const requestMessage = { role: 'user', content: 'Consignes du pack\nAnime le logo' };
  const answer = { role: 'assistant', content: 'Terminé' };
  assert.deepEqual(restoreChatMessages({ messages: [expanded, requestMessage, answer], requestMessage },
    [expanded], [previous], question), [previous, question, answer]);
  const summary = { role: 'user', content: 'Résumé du travail déjà fait : conserver les décisions.' };
  assert.deepEqual(restoreChatMessages({ messages: [expanded, summary, answer], requestMessage },
    [expanded], [previous], question), [previous, summary, answer]);
});

test('la relecture date les messages enregistrés et n’invente rien pour les anciens', () => {
  const at = '2026-12-01T21:31:00Z';
  const text = replaySession({
    events: [{ text: 'Effort : auto → high', after: 1 }],
    messages: [
      { role: 'user', content: 'Ancienne question' },
      { role: 'assistant', content: 'Ancienne réponse' },
      { role: 'user', content: 'Question', at },
      { role: 'assistant', content: '', at, toolCalls: [{ id: '1' }] },
      { role: 'tool', content: 'résultat', at },
      { role: 'assistant', content: 'Réponse', at, ms: 5900 },
    ],
  });
  assert.equal(text, [
    '❯ Ancienne question',
    '◆ Effort : auto → high',
    '● Ancienne réponse',
    `❯ ${clockOf(at)} · Question`,
    '└ résultat',
    `● ${clockOf(at)} · Réponse`,
    'Travail : 5,9 s',
  ].join('\n'));
  assert.match(clockOf(at), /^\d{2}:\d{2}$/);
  assert.equal(clockOf(undefined), '');
  assert.equal(clockOf('pas une date'), '');
});

test('trie les sessions par dernière activité sans modifier la liste reçue', () => {
  const sessions = [
    { name: 'ancienne', meta: { created: '2026-11-30T10:00:00Z', updated: '2026-11-30T12:00:00Z' } },
    { name: 'récente', meta: { created: '2026-11-30T11:00:00Z', updated: '2026-11-30T13:00:00Z' } },
  ];
  const result = sortSessions(sessions);
  assert.deepEqual(result.map((session) => session.name), ['récente', 'ancienne']);
  assert.equal(sessions[0].name, 'ancienne');
});
