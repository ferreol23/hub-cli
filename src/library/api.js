import path from 'node:path';
import { slug } from '../util.js';
import { getEntry, searchCatalog, hasCatalog } from './catalog.js';
import { resolveSource, installStaged, installCatalogEntry } from './install.js';

// Un seul point d'entrée pour installer : id du catalogue, dossier, .zip, lien ou owner/repo[/chemin][@ref].
// Sert à la ligne de commande, au navigateur, aux /commandes du chat et à l'outil « skill_install » des agents.
//
// opts : { skills: [noms], all, pick(candidats) -> sous-liste, targets, slashOnly, force, policy: { accept(scan,id) } }
export async function installAny(source, opts = {}) {
  const entry = hasCatalog() ? getEntry(source) : null;
  if (entry) return [await installCatalogEntry(entry, opts)];

  const cands = await resolveSource(source);
  let chosen = cands;
  if (opts.skills?.length) {
    const want = opts.skills.map((s) => slug(s, 64));
    chosen = cands.filter((c) => want.includes(slug(c.name, 64)) || want.includes(slug(path.basename(c.rel || ''), 64)));
    if (!chosen.length) throw new Error(`Aucun skill nommé ${opts.skills.join(', ')} dans cette source. Disponibles : ${cands.map((c) => c.name).join(', ')}`);
  } else if (!opts.all && cands.length > 1) {
    if (!opts.pick) throw new Error(`${cands.length} skills dans cette source : ${cands.slice(0, 12).map((c) => c.name).join(', ')}${cands.length > 12 ? '…' : ''}. Précise avec --skill <nom> ou prends tout avec --all.`);
    chosen = await opts.pick(cands);
  }
  const results = [];
  for (const c of chosen) {
    try {
      const f = await c.fetch();
      results.push(await installStaged({ ...opts, id: slug(c.name, 64), stageDir: f.stageDir, meta: f.meta }));
    } catch (e) {
      results.push({ id: slug(c.name, 64), installed: false, reason: e.message });
    }
  }
  return results;
}

export { searchCatalog, getEntry, hasCatalog };
