import { test } from 'node:test';
import assert from 'node:assert/strict';
import { supportedEfforts, effortOptions, contextLabel, changeNotice } from '../../src/features/model-options.js';

test('propose uniquement les efforts documentés pour Codex et les modèles OpenAI connus', () => {
  assert.deepEqual(supportedEfforts({ provider: 'codex', model: 'default' }), []);
  assert.deepEqual(supportedEfforts({ provider: 'codex', model: 'default', efforts: ['low', 'xhigh'] }), ['low', 'xhigh']);
  assert.deepEqual(supportedEfforts({ provider: 'openai', model: 'gpt-5' }), ['low', 'medium', 'high']);
  assert.deepEqual(supportedEfforts({ provider: 'openai', model: 'gpt-6' }), ['low', 'medium', 'high']);
  assert.deepEqual(supportedEfforts({ provider: 'openai', model: 'o3' }), ['low', 'medium', 'high']);
  assert.deepEqual(supportedEfforts({ provider: 'openai', model: 'mystery' }), []);
  assert.deepEqual(supportedEfforts({ provider: 'google', model: 'gemini' }), []);
  assert.deepEqual(supportedEfforts({ provider: 'anthropic', model: 'claude' }), []);
  assert.deepEqual(supportedEfforts({ provider: 'openai', model: 'unknown' }), []);
});

test('mappe uniquement les efforts validés pour Codex et les modèles OpenAI ciblés', () => {
  assert.deepEqual(effortOptions({ provider: 'codex', model: 'default', efforts: ['high'] }, 'high'), { reasoningEffort: 'high' });
  assert.deepEqual(effortOptions({ provider: 'codex', model: 'default', efforts: ['low'] }, 'high'), {});
  assert.deepEqual(effortOptions({ provider: 'openai', model: 'gpt-5' }, 'high'), { reasoningEffort: 'high' });
  assert.deepEqual(effortOptions({ provider: 'openai', model: 'unknown' }, 'high'), {});
  assert.deepEqual(effortOptions({ provider: 'google', model: 'gemini' }, 'high'), {});
});

test('n’affiche estimation et fenêtre que pour des entiers connus', () => {
  assert.equal(contextLabel({ estimatedTokens: 1200, contextWindow: 32000 }), '~1 200 tokens utilisés (maximum : 32 000, 4 %)');
  assert.equal(contextLabel({ estimatedTokens: 1200 }), '~1 200 tokens utilisés ; limite non communiquée');
  assert.equal(contextLabel({ estimatedTokens: 1.5, contextWindow: 32000 }), 'maximum : 32 000, pourcentage indisponible');
  assert.equal(contextLabel({ estimatedTokens: 1200, contextWindow: Infinity }), '~1 200 tokens utilisés ; limite non communiquée');
  assert.equal(contextLabel({ estimatedTokens: -1, contextWindow: 0 }), '~-1 tokens utilisés ; limite non communiquée');
});

test('annonce les changements de modèle ou d’effort', () => {
  assert.equal(changeNotice('model', 'gpt-5', 'gpt-6'), 'Passage au modèle gpt-6.');
  assert.equal(changeNotice('effort', 'low', 'high'), 'Passage à l’effort high.');
  assert.equal(changeNotice('model', 'gpt-5', 'gpt-5'), '');
});
