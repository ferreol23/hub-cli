import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DATA_DIR, IS_WIN, ensureDir, readJson } from '../util.js';

export const MCP_FILE = path.join(DATA_DIR, 'mcp.json');

export function loadMcp() {
  return readJson(MCP_FILE, { servers: {} });
}

export function saveMcp(cfg) {
  ensureDir(DATA_DIR);
  fs.writeFileSync(MCP_FILE, JSON.stringify(cfg, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  // Ce fichier peut contenir des jetons (en-têtes) : accès limité à ton compte Windows
  if (IS_WIN) spawnSync('icacls', [MCP_FILE, '/inheritance:r', '/grant:r', `${process.env.USERNAME || os.userInfo().username}:F`], { windowsHide: true });
}

export const maskHeaders = (h = {}) => Object.keys(h).map((k) => `${k}=***`).join(', ');

// Petit lecteur TOML : seulement [mcp_servers.NOM] et [mcp_servers.NOM.env]
function parseCodexToml(text) {
  const servers = {};
  let cur = null;
  let target = null;
  const str = (v) => v.trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  const list = (v) => [...v.matchAll(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g)].map((m) => (m[1] ?? m[2]).replace(/\\\\/g, '\\'));
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const h = line.match(/^\[mcp_servers\.("[^"]+"|[^.\]]+)(?:\.(env|http_headers|headers))?\]$/);
    if (h) {
      cur = h[1].replace(/"/g, '');
      servers[cur] ||= {};
      target = h[2] ? (servers[cur][h[2] === 'env' ? 'env' : 'headers'] ||= {}) : servers[cur];
      continue;
    }
    if (line.startsWith('[')) {
      cur = null;
      target = null;
      continue;
    }
    if (!cur || !target) continue;
    const kv = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    if (kv[1] === 'args') target.args = list(kv[2]);
    else if (target === servers[cur] && ['command', 'url'].includes(kv[1])) target[kv[1]] = str(kv[2]);
    else if (target !== servers[cur]) target[kv[1]] = str(kv[2]);
  }
  return Object.fromEntries(Object.entries(servers).filter(([, s]) => s.command || s.url));
}

function clean(s) {
  const out = {};
  if (s.url) {
    out.url = s.url;
    if (s.headers && Object.keys(s.headers).length) out.headers = s.headers;
  } else {
    out.command = s.command;
    if (s.args?.length) out.args = s.args;
    if (s.env && Object.keys(s.env).length) out.env = s.env;
  }
  return out;
}

// Ce que Claude et Codex ont déjà configuré sur ce PC
export function discoverExternal() {
  const home = os.homedir();
  const found = [];
  try {
    const j = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    for (const [n, s] of Object.entries(j.mcpServers || {})) found.push({ from: 'claude', name: n, server: clean(s) });
    for (const v of Object.values(j.projects || {})) for (const [n, s] of Object.entries(v.mcpServers || {})) found.push({ from: 'claude (projet)', name: n, server: clean(s) });
  } catch {
    /* pas de config Claude */
  }
  try {
    const t = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    for (const [n, s] of Object.entries(parseCodexToml(t))) found.push({ from: 'codex', name: n, server: clean(s) });
  } catch {
    /* pas de config Codex */
  }
  return found;
}
