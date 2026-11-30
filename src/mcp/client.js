import { spawn, spawnSync } from 'node:child_process';
import { IS_WIN, which, stripAnsi } from '../util.js';

const PROTOCOL = '2025-06-18';
const CLIENT_INFO = { name: 'hub-cli', version: '0.3.0' };

function textOf(result) {
  const parts = (result?.content || []).map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? `[image ${c.mimeType || ''}]` : c.type === 'resource' ? c.resource?.text || `[ressource ${c.resource?.uri || ''}]` : JSON.stringify(c)));
  const out = parts.join('\n') || (result?.structuredContent ? JSON.stringify(result.structuredContent) : '');
  return result?.isError ? `Erreur du serveur MCP : ${out}` : out;
}

class Rpc {
  constructor(name) {
    this.name = name;
    this.nextId = 1;
    this.pending = new Map();
  }
  settle(msg) {
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(`${this.name} : ${msg.error.message || JSON.stringify(msg.error)}`));
    else p.resolve(msg.result);
  }
  request(method, params, timeoutMs = 60000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.name} : pas de réponse à ${method} après ${timeoutMs / 1000} s${this.stderrTail ? ' — ' + this.stderrTail() : ''}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: '2.0', id, method, params }).catch((e) => {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(e);
      });
    });
  }
  notify(method, params) {
    return this.send({ jsonrpc: '2.0', method, params });
  }
  async handshake() {
    await this.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT_INFO }, 90000);
    await this.notify('notifications/initialized', {});
  }
  async listTools() {
    const tools = [];
    let cursor;
    do {
      const r = await this.request('tools/list', cursor ? { cursor } : {});
      tools.push(...(r.tools || []));
      cursor = r.nextCursor;
    } while (cursor);
    return tools;
  }
  async callTool(name, args, timeoutMs = 300000) {
    return textOf(await this.request('tools/call', { name, arguments: args || {} }, timeoutMs));
  }
}

export class StdioClient extends Rpc {
  constructor(name, cfg) {
    super(name);
    this.cfg = cfg;
    this.buf = '';
    this.err = '';
  }
  stderrTail() {
    return stripAnsi(this.err).trim().split('\n').slice(-3).join(' ').slice(0, 300);
  }
  async connect() {
    let cmd = this.cfg.command;
    let args = this.cfg.args || [];
    // npx, npm et les scripts .cmd ne se lancent pas directement sous Windows
    const resolved = which(cmd);
    if (IS_WIN && (/\.(cmd|bat)$/i.test(resolved || '') || ['npx', 'npm', 'pnpm', 'yarn'].includes(cmd.toLowerCase()))) {
      args = ['/d', '/s', '/c', cmd, ...args];
      cmd = 'cmd.exe';
    }
    this.child = spawn(cmd, args, { env: { ...process.env, ...(this.cfg.env || {}) }, cwd: this.cfg.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child.stdout.setEncoding('utf8').on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && (msg.result !== undefined || msg.error)) this.settle(msg);
          else if (msg.id !== undefined && msg.method) this.send({ jsonrpc: '2.0', id: msg.id, result: {} }).catch(() => {});
        } catch {
          /* ligne qui n'est pas du JSON-RPC */
        }
      }
    });
    this.child.stderr.setEncoding('utf8').on('data', (d) => (this.err = (this.err + d).slice(-4000)));
    const dead = new Promise((_, rej) => {
      this.child.on('error', (e) => rej(new Error(`${this.name} : impossible de lancer « ${cmd} » (${e.message})`)));
      this.child.on('close', (code) => {
        for (const p of this.pending.values()) p.reject(new Error(`${this.name} : le serveur s'est arrêté (code ${code}) ${this.stderrTail()}`));
        this.pending.clear();
        rej(new Error(`${this.name} : le serveur s'est arrêté (code ${code}) ${this.stderrTail()}`));
      });
    });
    dead.catch(() => {});
    await Promise.race([this.handshake(), dead]);
  }
  send(msg) {
    return new Promise((resolve, reject) => {
      if (!this.child?.stdin.writable) return reject(new Error(`${this.name} : serveur non connecté`));
      this.child.stdin.write(JSON.stringify(msg) + '\n', (e) => (e ? reject(e) : resolve()));
    });
  }
  close() {
    try {
      // Sous Windows, kill() ne ferme que le lanceur : taskkill /T ferme aussi ses enfants (sinon ils restent en mémoire)
      if (IS_WIN && this.child?.pid) spawnSync('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true });
      else this.child?.kill();
    } catch {
      /* déjà arrêté */
    }
  }
}

export class HttpClient extends Rpc {
  constructor(name, cfg) {
    super(name);
    this.cfg = cfg;
    this.session = null;
  }
  async connect() {
    await this.handshake();
  }
  async send(msg) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': PROTOCOL,
      ...(this.cfg.headers || {}),
    };
    if (this.session) headers['mcp-session-id'] = this.session;
    const res = await fetch(this.cfg.url, { method: 'POST', headers, body: JSON.stringify(msg), signal: AbortSignal.timeout(300000) });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.session = sid;
    if (res.status === 401 || res.status === 403) throw new Error(`${this.name} : accès refusé (HTTP ${res.status}). Ce serveur demande une connexion que hub-cli ne gère pas (OAuth) : ajoute un en-tête Authorization avec « hub-cli mcp add ... --header ».`);
    if (!res.ok && res.status !== 202) throw new Error(`${this.name} : HTTP ${res.status}`);
    if (msg.id === undefined) return;
    const type = res.headers.get('content-type') || '';
    if (type.includes('text/event-stream')) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).replace(/\r$/, '');
          buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          try {
            const m = JSON.parse(line.slice(5).trim());
            if (m.id === msg.id) {
              this.settle(m);
              reader.cancel().catch(() => {});
              return;
            }
          } catch {
            /* évènement sans JSON */
          }
        }
      }
    } else {
      const m = await res.json();
      for (const item of Array.isArray(m) ? m : [m]) if (item.id === msg.id) this.settle(item);
    }
  }
  close() {
    if (this.session) fetch(this.cfg.url, { method: 'DELETE', headers: { 'mcp-session-id': this.session, ...(this.cfg.headers || {}) } }).catch(() => {});
  }
}

export function makeClient(name, cfg) {
  return cfg.url ? new HttpClient(name, cfg) : new StdioClient(name, cfg);
}
