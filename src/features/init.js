import fs from 'node:fs';
import path from 'node:path';

export function buildInitPrompt(cwd) {
  return [
    `Analyse le projet dans le dossier ${path.resolve(cwd)} et prépare le contenu d’un HUB.md à sa racine.`,
    'Lis la documentation, les fichiers de configuration et les scripts utiles. Si HUB.md existe déjà, garde les consignes encore valables.',
    'Résume la structure du projet, les conventions à suivre et les commandes exactes pour installer, compiler et lancer les tests. Ajoute les vérifications si elles existent.',
    'Appuie-toi sur les fichiers du projet : ne devine pas de commandes. Affiche le contenu proposé dans ta réponse et ne prétends pas avoir créé le fichier.',
  ].join('\n');
}

export function loadProjectMemory(cwd) {
  const sections = [];
  for (const name of ['HUB.md', 'CLAUDE.md', 'AGENTS.md']) {
    const file = path.resolve(cwd, name);
    try {
      if (!fs.statSync(file).isFile()) continue;
      const contents = fs.readFileSync(file, 'utf8').trim();
      if (contents) sections.push(`## ${name}\n${contents}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return sections.join('\n\n');
}
