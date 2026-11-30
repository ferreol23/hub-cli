import { makeClient } from './client.js';
import { loadMcp } from './config.js';

const ident = (s) => s.replace(/[^A-Za-z0-9_$]/g, '_').replace(/^(\d)/, '_$1');

// Connecte les serveurs à la demande et garde les connexions ouvertes pendant la tâche
export class McpManager {
  constructor(config = loadMcp()) {
    this.config = config;
    this.clients = new Map();
    this.toolCache = null;
    this.errors = {};
  }
  names() {
    return Object.entries(this.config.servers || {}).filter(([, s]) => !s.disabled).map(([n]) => n);
  }
  async client(name) {
    if (this.clients.has(name)) return this.clients.get(name);
    const cfg = this.config.servers?.[name];
    if (!cfg) throw new Error(`Serveur MCP inconnu : ${name}`);
    const p = (async () => {
      const c = makeClient(name, cfg);
      await c.connect();
      return c;
    })();
    this.clients.set(name, p);
    p.catch(() => this.clients.delete(name));
    return p;
  }
  // [{ server, name, description, schema }]
  async tools({ only } = {}) {
    if (!this.toolCache) {
      const names = this.names();
      const res = await Promise.all(
        names.map(async (n) => {
          try {
            const c = await this.client(n);
            return (await c.listTools()).map((t) => ({ server: n, name: t.name, description: (t.description || '').replace(/\s+/g, ' ').trim(), schema: t.inputSchema || { type: 'object', properties: {} } }));
          } catch (e) {
            this.errors[n] = e.message;
            return [];
          }
        }),
      );
      this.toolCache = res.flat();
    }
    return only ? this.toolCache.filter((t) => t.server === only) : this.toolCache;
  }
  async call(server, tool, args) {
    return (await this.client(server)).callTool(tool, args);
  }
  // Objet utilisable dans le code : mcp.blender.get_scene_info({})
  proxy() {
    const root = {};
    for (const t of this.toolCache || []) {
      const s = (root[ident(t.server)] ||= {});
      s[ident(t.name)] = (args) => this.call(t.server, t.name, args || {});
    }
    return root;
  }
  async closeAll() {
    for (const p of this.clients.values()) (await p.catch(() => null))?.close();
    this.clients.clear();
  }
}
