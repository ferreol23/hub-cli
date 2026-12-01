import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordUsage, usageLabel } from '../../src/features/usage.js';

test('cumule les compteurs mesurés sans inventer un prix ni compter une valeur absente', () => {
  const meta = { messages: [] };
  assert.match(usageLabel(meta), /non communiqué/);
  recordUsage(meta, { inputTokens: 12, outputTokens: 3 });
  recordUsage(meta, { inputTokens: 8, outputTokens: 2, cacheReadTokens: undefined });
  assert.equal(meta.usage.inputTokens, 20);
  assert.equal(meta.usage.outputTokens, 5);
  assert.equal(meta.usage.requests, 2);
  assert.match(usageLabel(meta), /25 tok mesurés/);
});
