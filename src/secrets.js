import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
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

const CLIPBOARD_SCRIPT = '$t = Get-Clipboard -Format Text -Raw; [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("$t")))';
const CLIPBOARD_LIMIT = 1000000;

// Texte du presse-papiers Windows, sans bloquer la boucle d'événements. Vide si rien, si ce n'est pas du texte,
// si le délai est dépassé ou hors Windows (les autres terminaux collent eux-mêmes).
export function readClipboard(timeout = 3000) {
  if (!IS_WIN) return Promise.resolve('');
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', CLIPBOARD_SCRIPT],
      { windowsHide: true, timeout, maxBuffer: CLIPBOARD_LIMIT * 8, encoding: 'utf8' }, (error, stdout) => {
        if (error) return resolve('');
        try { resolve(Buffer.from(String(stdout).trim(), 'base64').toString('utf8').slice(0, CLIPBOARD_LIMIT)); }
        catch { resolve(''); }
      });
  });
}

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
const CONTROL_SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|[^[])/g;

// Une clé collée ne contient ni marqueurs de collage, ni séquences de touches, ni retours à la ligne.
export function cleanSecret(text) {
  return String(text).replace(/\x1b\[20[01]~/g, '').replace(CONTROL_SEQUENCE, '').replace(/[\r\n\t]/g, '').replace(/[\x00-\x1f\x7f]/g, '');
}

// Machine d'état de la saisie masquée, sans entrée-sortie : push(chunk) renvoie 'done' (Entrée), 'cancel' (Ctrl+C),
// 'paste' (Ctrl+V : coller le presse-papiers) ou rien.
export function createSecretInput() {
  let value = '';
  let pasting = false;
  let held = '';
  return {
    get value() { return value; },
    add(text) { value += cleanSecret(text); },
    push(chunk) {
      let rest = String(chunk);
      let paste = false;
      while (rest) {
        if (pasting) {
          // Le marqueur de fin peut être coupé entre deux blocs : tout est gardé jusqu'à ce qu'il arrive.
          held += rest;
          const end = held.indexOf(PASTE_END);
          if (end < 0) break;
          value += cleanSecret(held.slice(0, end));
          rest = held.slice(end + PASTE_END.length);
          held = '';
          pasting = false;
          continue;
        }
        const start = rest.indexOf(PASTE_START);
        const typed = (start < 0 ? rest : rest.slice(0, start)).replace(CONTROL_SEQUENCE, '');
        const chars = Array.from(typed);
        for (let i = 0; i < chars.length; i++) {
          const c = chars[i];
          if (c === '\u0003') return 'cancel';
          if (c === '\u0016') paste = true;
          else if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
          // Du texte collé sans marqueurs arrive d'un bloc : seul le retour final valide la saisie.
          else if (c === '\r' || c === '\n') { if (/^[\r\n]*$/.test(chars.slice(i + 1).join(''))) return 'done'; }
          else value += cleanSecret(c);
        }
        if (start < 0) break;
        pasting = true;
        rest = rest.slice(start + PASTE_START.length);
      }
      return paste ? 'paste' : undefined;
    },
  };
}

// Saisie masquée : rien n'est affiché, même pas des étoiles. Accepte le collage (Ctrl+V, clic droit, collage
// entre marqueurs) ; Ctrl+C annule et rend le terminal comme il était.
export function promptSecret(label, { stdin = process.stdin, stdout = process.stdout, clipboard = readClipboard } = {}) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      let buf = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (d) => (buf += d));
      stdin.on('end', () => resolve(buf.trim()));
      return;
    }
    stdout.write(label);
    const wasRaw = Boolean(stdin.isRaw);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    stdout.write('\x1b[?2004h');
    const input = createSecretInput();
    let finished = false;
    const finish = (outcome) => {
      if (finished) return;
      finished = true;
      stdin.off('data', onData);
      stdout.write('\x1b[?2004l');
      stdin.pause();
      stdin.setRawMode(wasRaw);
      stdout.write('\n');
      if (outcome === 'done') resolve(input.value.trim());
      else reject(new Error('Annulé'));
    };
    const onData = (chunk) => {
      if (finished) return;
      const outcome = input.push(chunk);
      if (outcome === 'done' || outcome === 'cancel') finish(outcome);
      else if (outcome === 'paste') {
        Promise.resolve(clipboard()).then((text) => { if (!finished) input.add(text || ''); }, () => {});
      }
    };
    stdin.on('data', onData);
  });
}
