import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openai } from '../../src/providers/api.js';

test('transmet le signal d’annulation à la requête API sans contacter le réseau', async (t) => {
  const previousKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test-only';
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
  });
  const controller = new AbortController();
  let receivedSignal;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    receivedSignal = options.signal;
    return new Response('data: {"choices":[{"delta":{"content":"réponse"}}]}\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    });
  });

  const result = await openai.ask('test-model', [{ role: 'user', content: 'test' }], { signal: controller.signal });
  assert.equal(result, 'réponse');
  assert.equal(receivedSignal, controller.signal);
});
