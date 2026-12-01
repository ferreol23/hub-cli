import http from 'node:http';
import { timingSafeEqual, createHash } from 'node:crypto';
import { provider } from './registry.js';
import { listSessions } from './session.js';

const digest = (value) => createHash('sha256').update(value).digest();
const fail = (status, message) => Object.assign(new Error(message), { status });

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw fail(415, 'JSON attendu.');
  const parts = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    if (bytes > 256 * 1024) throw fail(413, 'Requête trop grande.');
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw fail(400, 'JSON invalide.'); }
}

// Opt-in, loopback only. The HTTP surface does not inherit the interactive
// shell, file tools, MCP permissions or Windows elevation.
export function localApi({ token, models = [], sessions = listSessions, lookup = provider }) {
  if (!token || token.length < 32) throw new Error('HUB_API_TOKEN : au moins 32 caractères requis.');
  const expected = digest(`Bearer ${token}`);
  let active = false;
  return http.createServer(async (req, res) => {
    const send = (status, payload) => {
      if (res.destroyed) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
    };
    try {
      if (req.headers.origin) throw fail(403, 'Les requêtes depuis une page web sont désactivées.');
      if (!timingSafeEqual(expected, digest(req.headers.authorization || ''))) throw fail(401, 'Authentification requise.');
      if (req.method === 'GET' && req.url === '/v1/models') return send(200, { models });
      if (req.method === 'GET' && req.url === '/v1/sessions') {
        return send(200, { sessions: sessions().map(({ name, meta }) => ({ id: name, title: meta.title, model: meta.model, updated: meta.updated })) });
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat') throw fail(404, 'Route inconnue.');
      const body = await readBody(req);
      if (!body || !models.includes(body.model)) throw fail(400, 'Modèle non autorisé dans HUB_API_MODELS.');
      if (!Array.isArray(body.messages) || !body.messages.length || !body.messages.every((m) =>
        m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string')) throw fail(400, 'Messages invalides.');
      const slash = body.model.indexOf('/');
      const backend = lookup(body.model.slice(0, slash));
      if (slash < 1 || backend?.kind !== 'api' || !backend.ask) throw fail(400, 'Fournisseur API requis.');
      if (active) throw fail(429, 'Une réponse est déjà en cours.');
      active = true;
      const abort = new AbortController();
      const stop = () => abort.abort();
      const timeout = setTimeout(stop, 120000);
      res.once('close', stop);
      try {
        let usage;
        const text = await backend.ask(body.model.slice(slash + 1), body.messages, { signal: abort.signal, onUsage: (u) => { usage = u; } });
        send(200, { model: body.model, text, usage: usage || null });
      } finally {
        clearTimeout(timeout);
        res.off('close', stop);
        active = false;
      }
    } catch (e) { send(e.status || 502, { error: e.status ? e.message : 'Le fournisseur n’a pas pu répondre.' }); }
  });
}
