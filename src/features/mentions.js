import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';

const MAX_BYTES = 200 * 1024;
const windows = process.platform === 'win32';
const utf8 = new TextDecoder('utf-8', { fatal: true });

function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function isProtected(file) {
  const normal = file.toLowerCase().replace(/\\/g, '/');
  const base = path.posix.basename(normal);
  return /(?:^|\/)\.(?:ssh|aws|gnupg)(?:\/|$)/.test(normal)
    || /^(?:\.env|id_rsa|id_ed25519)/.test(base)
    || ['secrets.json', 'credentials', '.credentials.json', 'auth.json'].includes(base);
}

function resolveMention(root, name) {
  const absolute = windows ? /^(?:[a-z]:[/\\]|[/\\]{2})/i.test(name) : path.isAbsolute(name);
  if (windows && (/^[/\\]{2}[?.][/\\]/.test(name) || /:/.test(name.replace(/^[a-z]:/i, '')))) return null;
  if (!absolute && (path.isAbsolute(name) || (windows && /^[a-z]:/i.test(name)))) return null;

  const requested = path.resolve(root, name);
  if (isProtected(requested) || (!absolute && !inside(root, requested))) return null;
  const resolved = fs.realpathSync(requested);
  if (isProtected(resolved) || (!absolute && !inside(root, resolved))) return null;
  return resolved;
}

function readMention(root, name) {
  try {
    const file = resolveMention(root, name);
    if (!file) return null;
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_BYTES) return null;
    const fd = fs.openSync(file, 'r');
    try {
      const bytes = Buffer.allocUnsafe(MAX_BYTES + 1);
      const read = fs.readSync(fd, bytes, 0, bytes.length, 0);
      const contents = bytes.subarray(0, read);
      if (read > MAX_BYTES || contents.includes(0)) return null;
      return { file, content: utf8.decode(contents) };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function expandMentions(text, cwd) {
  const files = new Set();
  let root;
  try {
    root = fs.realpathSync(cwd);
  } catch {
    return { text, files: [] };
  }
  const expanded = text.replace(/(^|[\s([{])@(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"'()<>{}\[\]`]+))/g, (match, boundary, doubleQuoted, singleQuoted, bare) => {
    const name = doubleQuoted ?? singleQuoted ?? bare;
    let result = readMention(root, name);
    let suffix = '';
    if (!result && bare) {
      suffix = bare.match(/[.,;:!?]+$/)?.[0] || '';
      if (suffix) result = readMention(root, bare.slice(0, -suffix.length));
    }
    if (!result) return match;
    files.add(result.file);
    return `${boundary}\n[Fichier : ${result.file}]\n${result.content}\n[Fin du fichier]${suffix}`;
  });
  return { text: expanded, files: [...files] };
}

export function completeMention(prefix, cwd) {
  const marker = prefix.startsWith('@') ? '@' : '';
  const token = prefix.slice(marker.length);
  const quote = /^["']/.test(token) ? token[0] : '';
  const name = quote ? token.slice(1).split(quote)[0] : token;
  const split = Math.max(name.lastIndexOf('/'), windows ? name.lastIndexOf('\\') : -1) + 1;
  const base = name.slice(0, split);
  const needle = name.slice(split);
  try {
    const root = fs.realpathSync(cwd);
    const dir = resolveMention(root, base || '.');
    if (!dir) return [];
    const matches = [];
    for (const entry of fs.readdirSync(dir).sort((a, b) => a.localeCompare(b))) {
      if (!(windows ? entry.toLowerCase().startsWith(needle.toLowerCase()) : entry.startsWith(needle))) continue;
      const candidate = base + entry;
      try {
        const file = resolveMention(root, candidate);
        if (!file) continue;
        const stat = fs.statSync(file);
        if (!stat.isDirectory() && (!stat.isFile() || stat.size > MAX_BYTES)) continue;
        const suffix = stat.isDirectory() ? (base.endsWith('\\') ? '\\' : '/') : '';
        const delimiter = quote || (/[\s"'()<>{}\[\]`]/.test(candidate) ? (candidate.includes('"') ? "'" : '"') : '');
        if (delimiter && candidate.includes(delimiter)) continue;
        matches.push(`${marker}${delimiter}${candidate}${suffix}${suffix ? '' : delimiter}`);
      } catch {
        // Une entrée peut disparaître ou ne pas être lisible.
      }
    }
    return matches;
  } catch {
    return [];
  }
}
