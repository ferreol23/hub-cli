import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter } from '../skills.js';

// Les dossiers sont lus du moins prioritaire au plus prioritaire.
export function readDefinitions(dirs, toDefinition) {
  const definitions = new Map();
  for (const dir of dirs) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue;
      throw error;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
      const file = path.join(dir, entry.name);
      const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      const definition = toDefinition(entry.name.slice(0, -3), file, parseFrontmatter(text));
      if (definition?.name) definitions.set(definition.name, definition);
    }
  }
  return [...definitions.values()].sort((a, b) => a.name.localeCompare(b.name));
}
