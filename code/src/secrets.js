import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DATA_DIR, IS_WIN, ensureDir, readJson } from './util.js';

const FILE = path.join(DATA_DIR, 'secrets.json');

// Variables d'environnement acceptées en plus du fichier
const ENV_NAMES = {
  anthropic: ['ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  xai: ['XAI_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY'],
  brave: ['BRAVE_API_KEY'],
  tavily: ['TAVILY_API_KEY'],
};

function lockDown(file) {
  if (IS_WIN) {
    const user = process.env.USERNAME || os.userInfo().username;
    spawnSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], { windowsHide: true });
  } else {
    fs.chmodSync(file, 0o600);
  }
}

function load() {
  return readJson(FILE, {});
}

export function getKey(provider) {
  for (const name of ENV_NAMES[provider] || []) {
    if (process.env[name]) return process.env[name];
  }
  return load()[provider] || null;
}

export function hasKey(provider) {
  return Boolean(getKey(provider));
}

export function setKey(provider, key) {
  ensureDir(DATA_DIR);
  const data = load();
  data[provider] = key;
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  lockDown(FILE);
}

export function removeKey(provider) {
  const data = load();
  if (!(provider in data)) return false;
  delete data[provider];
  fs.writeFileSync(FILE, JSON.stringify(data, null, 2) + '\n', 'utf8');
  return true;
}

export function secretsFile() {
  return FILE;
}

// Saisie masquée : rien n'est affiché, même pas des étoiles
export function promptSecret(label) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      let buf = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (d) => (buf += d));
      stdin.on('end', () => resolve(buf.trim()));
      return;
    }
    process.stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(value.trim());
        }
        if (c === '\u0003') {
          stdin.setRawMode(false);
          process.stdout.write('\n');
          return reject(new Error('Annulé'));
        }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on('data', onData);
  });
}
