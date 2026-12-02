import test from 'node:test';
import assert from 'node:assert/strict';
import { anthropic, google } from '../../src/providers/api.js';
import { choiceItems } from '../../src/ui/choice.js';

test('les noms lisibles sont séparés des descriptions, les identifiants restent recherchables', async (t) => {
  const fetch = globalThis.fetch;
  const key = process.env.ANTHROPIC_API_KEY;
  const googleKey = process.env.GEMINI_API_KEY;
  t.after(() => {
    globalThis.fetch = fetch;
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key;
    if (googleKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = googleKey;
  });
  process.env.ANTHROPIC_API_KEY = 'fixture-only';
  process.env.GEMINI_API_KEY = 'fixture-only';
  globalThis.fetch = async () => new Response(JSON.stringify({
    data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' }],
    models: [{ name: 'models/gemini-fixture', displayName: 'Gemini Fixture', supportedGenerationMethods: ['generateContent'] }],
  }));
  const [claude] = await anthropic.models();
  const [gemini] = await google.models();
  assert.equal(claude.displayName, 'Claude Sonnet 5.5');
  assert.equal(gemini.displayName, 'Gemini Fixture');
  assert.ok(!claude.note && !gemini.note);
  const items = [{ id: `anthropic/${claude.id}`, label: claude.displayName }];
  assert.deepEqual(choiceItems(items, 'claude-sonnet-5-5'), items);
  assert.deepEqual(choiceItems(items, 'sonnet 5.5'), items);
  assert.deepEqual(choiceItems(items, 'opus'), []);
});
