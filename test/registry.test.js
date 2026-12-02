import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from '../src/registry.js';

test('avec une clé Anthropic, les modèles Claude passent par l’API au lieu du compte', async (t) => {
  const previous = process.env.ANTHROPIC_API_KEY;
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
    if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previous;
  });
  process.env.ANTHROPIC_API_KEY = 'test-only';
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ data: [
      { id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }, { id: 'claude-sonnet-5' }, { id: 'claude-haiku-5-5' },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  assert.equal((await resolve('sonnet')).id, 'anthropic/claude-sonnet-5-5');
  assert.equal((await resolve('claude/opus')).id, 'anthropic/claude-opus-5-5');
  assert.equal((await resolve('claude/claude-sonnet-5')).id, 'anthropic/claude-sonnet-5');
  assert.equal((await resolve('codex/default')).id, 'codex/default');
  assert.ok(calls.every((url) => url.startsWith('https://api.anthropic.com/v1/models')));

  delete process.env.ANTHROPIC_API_KEY;
  const withoutKey = await resolve('claude/sonnet');
  if (withoutKey.provider.id === 'claude') assert.equal(withoutKey.id, 'claude/sonnet');
});
