import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactMessages, costReport, estimateTokens, statusReport } from '../../src/features/context.js';

test('estime les tokens et résume seulement les anciens messages', async () => {
  const messages = Array.from({ length: 7 }, (_, i) => ({ role: 'user', content: `mot${i}` }));
  assert.equal(estimateTokens(messages), 7);
  const compacted = await compactMessages(messages, (older) => {
    assert.deepEqual(older, messages.slice(0, 3));
    return 'Une décision.';
  });
  assert.deepEqual(compacted, [{ role: 'user', content: 'Résumé de la conversation :\nUne décision.' }, ...messages.slice(-4)]);
  assert.equal(messages.length, 7);
  assert.deepEqual(await compactMessages(messages, () => ''), messages);
});

test('ne sépare pas un résultat de son appel d’outil', async () => {
  const messages = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'b' },
    { role: 'assistant', content: '', toolCalls: [{ id: '1' }] },
    { role: 'tool', id: '1', content: 'résultat' },
    ...Array.from({ length: 3 }, () => ({ role: 'user', content: 'suite' })),
  ];
  const output = await compactMessages(messages, () => 'Résumé.');
  assert.deepEqual(output.slice(1), messages.slice(2));
});

test('affiche la durée et les compteurs cumulés, et omet un prix inconnu', (t) => {
  t.mock.method(Date, 'now', () => 120000);
  const usage = { inputTokens: 300, outputTokens: 50, durationMs: 9000 };
  assert.match(statusReport({ created: new Date(0).toISOString(), model: 'test', usage }, []), /2 min/);
  assert.match(statusReport({ created: new Date(0).toISOString(), usage }, []), /300 tokens en entrée/);
  assert.match(costReport(usage), /50 tokens en sortie/);
  assert.match(costReport(usage), /9 s/);
  assert.doesNotMatch(costReport(usage), /prix|coût/i);
  assert.match(costReport({ ...usage, cost: 0, currency: 'EUR' }), /0 EUR/);
});
