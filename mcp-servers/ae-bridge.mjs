#!/usr/bin/env node
// Serveur MCP (stdio) : pilote After Effects 2027 avec le pont existant `premiere-bridge/scripts/ae.mjs`.
// Rien n'est ré-implémenté ici : on appelle ce script, qui envoie l'ExtendScript à AfterFX.exe -r.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import readline from 'node:readline';
import { spawn } from 'node:child_process';

const AE_SCRIPT = process.env.AE_BRIDGE_SCRIPT || path.join(os.homedir(), '.agents', 'skills', 'premiere-bridge', 'scripts', 'ae.mjs');

const TOOLS = [
  { name: 'ae_status', description: 'After Effects est-il ouvert et prêt à répondre ?', inputSchema: { type: 'object', properties: {} } },
  { name: 'ae_start', description: 'Ouvre After Effects 2027 s\'il est fermé et attend qu\'il réponde (peut prendre une minute).', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'ae_run',
    description: 'Exécute du code ExtendScript dans After Effects. Le code est le CORPS d\'une fonction : il peut faire `return` (objet, tableau, texte). Exemple : `return app.project.numItems;`',
    inputSchema: { type: 'object', properties: { code: { type: 'string' }, desc: { type: 'string', description: 'courte description de l\'action' }, timeout: { type: 'integer', description: 'secondes (60 par défaut)' } }, required: ['code'] },
  },
];

function runAe(args) {
  return new Promise((resolve) => {
    if (!fs.existsSync(AE_SCRIPT)) return resolve({ isError: true, text: `Pont introuvable : ${AE_SCRIPT}` });
    const child = spawn(process.execPath, [AE_SCRIPT, ...args], { windowsHide: true });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (out += d));
    child.on('error', (e) => resolve({ isError: true, text: e.message }));
    child.on('close', (code) => resolve({ isError: code !== 0, text: out.trim() || `(code ${code})` }));
  });
}

async function callTool(name, a = {}) {
  if (name === 'ae_status') return runAe(['status']);
  if (name === 'ae_start') return runAe(['start']);
  if (name === 'ae_run') {
    const args = ['run', a.code];
    if (a.desc) args.push('--desc', a.desc);
    if (a.timeout) args.push('--timeout', String(a.timeout));
    return runAe(args);
  }
  return { isError: true, text: `Outil inconnu : ${name}` };
}

const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return;
  }
  if (m.id === undefined) return;
  if (m.method === 'initialize') {
    return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'ae-bridge', version: '1.0.0' } } });
  }
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } });
  if (m.method === 'tools/call') {
    const r = await callTool(m.params?.name, m.params?.arguments);
    return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: r.text }], isError: r.isError } });
  }
  if (m.method === 'ping') return send({ jsonrpc: '2.0', id: m.id, result: {} });
  send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Méthode inconnue : ${m.method}` } });
});
