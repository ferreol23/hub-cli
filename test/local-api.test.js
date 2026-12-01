import test from 'node:test';
import assert from 'node:assert/strict';
import { localApi } from '../src/local-api.js';

test('API locale : authentification, liste autorisée, validation et réponse mesurée', async (t) => {
  const token = 'local-test-only-'.repeat(3);
  const server = localApi({ token, models: ['mock/chat'], sessions: () => [], lookup: () => ({
    kind: 'api', ask: async (_model, _messages, { onUsage }) => { onUsage({ outputTokens: 2 }); return 'ok'; },
  }) });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/v1`;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  assert.equal((await fetch(url + '/models')).status, 401);
  assert.deepEqual(await (await fetch(url + '/models', { headers })).json(), { models: ['mock/chat'] });
  const post = (body) => fetch(url + '/chat', { headers, method: 'POST', body: JSON.stringify(body) });
  assert.equal((await post({ model: 'other' })).status, 400);
  assert.equal((await post({ model: 'mock/chat', messages: [null] })).status, 400);
  const result = await post({ model: 'mock/chat', messages: [{ role: 'user', content: 'test' }] });
  assert.deepEqual(await result.json(), { model: 'mock/chat', text: 'ok', usage: { outputTokens: 2 } });
});
