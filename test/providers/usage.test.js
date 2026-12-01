import test from 'node:test';
import assert from 'node:assert/strict';
import { openai, anthropic, google } from '../../src/providers/api.js';

const cases = [
  { provider: openai, key: 'OPENAI_API_KEY', events: [
    { choices: [{ delta: { content: 'réponse' } }] },
    { choices: [], usage: { prompt_tokens: 20, completion_tokens: 4, cost: 0.001 } },
  ], expected: { inputTokens: 20, outputTokens: 4, cost: 0.001 } },
  { provider: anthropic, key: 'ANTHROPIC_API_KEY', events: [
    { type: 'message_start', message: { usage: { input_tokens: 20, output_tokens: 1 } } },
    { type: 'content_block_delta', delta: { text: 'réponse' } },
    { type: 'message_delta', usage: { output_tokens: 4 } },
  ], expected: { inputTokens: 20, outputTokens: 4, cacheReadTokens: undefined, cacheWriteTokens: undefined } },
  { provider: google, key: 'GEMINI_API_KEY', events: [
    { candidates: [{ content: { parts: [{ text: 'réponse' }] } }], usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 4, thoughtsTokenCount: 2 } },
  ], expected: { inputTokens: 20, outputTokens: 6, cacheReadTokens: undefined } },
];

for (const c of cases) {
  test(`${c.provider.id} : compteurs réels, SSE fragmenté et dernier événement sans saut de ligne`, async (t) => {
    const previous = process.env[c.key];
    process.env[c.key] = 'test-only';
    t.after(() => { if (previous === undefined) delete process.env[c.key]; else process.env[c.key] = previous; });
    const bytes = new TextEncoder().encode(c.events.map((e) => `data: ${JSON.stringify(e)}`).join('\r\n\r\n'));
    t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
        controller.close();
      },
    })));
    const usage = [];
    const text = await c.provider.ask('fixture', [{ role: 'user', content: 'test' }], { onUsage: (u) => usage.push(u) });
    assert.equal(text, 'réponse');
    assert.deepEqual(usage.at(-1), c.expected);
  });
}
