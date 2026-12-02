// Recover product families learned from the catalog even when only one family
// has been installed (vendor signatures require several families to infer).
export function installedSkillPacks(skills, localPacks, catalogPacks = []) {
  const index = new Map(skills.map((skill) => [skill.id, skill]));
  const result = new Map(localPacks.map((pack) => [pack.id, { ...pack, members: [...pack.members] }]));
  const owners = new Map(localPacks.flatMap((pack) => pack.members.map((skill) => [skill.id, pack.id])));
  for (const pack of catalogPacks) {
    const members = pack.members.map((entry) => index.get(entry.id))
      .filter((skill) => skill && (!owners.has(skill.id) || owners.get(skill.id) === pack.id));
    if (!members.length) continue;
    const existing = result.get(pack.id);
    const merged = new Map([...(existing?.members || []), ...members].map((skill) => [skill.id, skill]));
    result.set(pack.id, { ...pack, members: [...merged.values()] });
    for (const skill of members) owners.set(skill.id, pack.id);
  }
  return [...result.values()].map((pack) => ({
    ...pack, description: `${pack.members.length} spécialité${pack.members.length > 1 ? 's' : ''} installée${pack.members.length > 1 ? 's' : ''} · choix automatique`,
  }));
}

// Send descriptions and paths, not all the bodies of a pack.
export function skillPackPrompt(pack) {
  if (!pack?.members?.length) return '';
  return [
    `Pack de skills demandé : /${pack.id}.`,
    'Choisis dans cette liste la ou les spécialités pertinentes pour la demande. Lis leur fichier SKILL.md avec tes outils avant de les appliquer.',
    'N’applique pas toutes les spécialités à la fois. Leurs fichiers annexes sont relatifs au dossier contenant leur SKILL.md.',
    'Si aucun skill ne convient ou si tu ne peux pas lire les fichiers, indique-le sans prétendre les avoir utilisés.',
    ...pack.members.map((skill) => JSON.stringify({
      id: skill.id, description: skill.description || '', file: skill.file,
    })),
    '',
  ].join('\n');
}
