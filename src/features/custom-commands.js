import os from 'node:os';
import path from 'node:path';
import { readDefinitions } from './markdown-definitions.js';

export function isCustomCommand(name, builtins, skills) {
  return !builtins.has(name) && !skills.has(name);
}

export function listCommands(cwd) {
  const home = os.homedir();
  const dirs = [
    path.join(home, '.claude', 'commands'),
    path.join(home, '.hub-cli', 'commands'),
    path.resolve(cwd, '.claude', 'commands'),
  ];
  return readDefinitions(dirs, (name, file, { meta, body }) => ({
    name: name.toLowerCase(),
    description: meta.description || '',
    argumentHint: meta['argument-hint'] || '',
    file,
    body: body.trim(),
  }));
}

export function expandCommand(name, args, cwd) {
  const command = listCommands(cwd).find((item) => item.name === name.replace(/^\//, '').toLowerCase());
  if (!command) return null;
  const raw = args?.trim() || '';
  const positional = Array.from(raw.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g), (match) => match[1] ?? match[2] ?? match[3]);
  const placeholders = /\$(ARGUMENTS\b|[1-9]\d*\b)/g;
  if (!command.body.match(placeholders) && raw) return `${command.body}\n\nARGUMENTS : ${raw}`;
  return command.body.replace(placeholders, (_, key) => key === 'ARGUMENTS' ? raw : positional[Number(key) - 1] ?? '');
}
