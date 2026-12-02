import readline from 'node:readline';
import { color, OK, KO, WARN, pad, fmtMs } from '../util.js';
import { rule } from '../ui/layout.js';
import { syncCatalog, buildIndex, loadIndex, hasCatalog, groupCounts, loadSources, addSource, searchCatalog, getEntry, CATALOG_DIR } from './catalog.js';
import { GROUPS, OTHER, groupLabel } from './classify.js';
import { installAny } from './api.js';
import { installCatalogEntry, installedMeta, listInstalled, uninstall, scaffoldSkill, agentsDir, TARGETS } from './install.js';
import { riskLabel, riskRank } from './scan.js';
import { runBrowser } from './browser.js';
import { scanAll } from '../skills.js';
import { buildSkillPacks, packIndex, collapseToPacks, isPack, findPack, packStatus } from '../features/skill-packs.js';

// Packs (Adobe, Anima, Azure…) calculés une fois par index chargé.
const packCache = new WeakMap();
function packsOf(idx) {
  if (!packCache.has(idx)) packCache.set(idx, buildSkillPacks(idx.entries));
  return packCache.get(idx);
}

const installedNow = () => new Set([...listInstalled().map((s) => s.id), ...scanAll().skills.map((s) => s.id)]);

const bar = (n, max, w = 24) => '█'.repeat(Math.max(n ? 1 : 0, Math.round((n / max) * w)));

function needCatalog() {
  if (!hasCatalog()) throw new Error('Le catalogue est vide. Lance d\'abord : hub-cli skills catalog sync   (quelques minutes, ~400 Mo)');
  return loadIndex();
}

export async function catalogCommand(args) {
  const sub = args._[1] || 'stats';
  if (sub === 'sync') {
    const only = args._.slice(2);
    const list = only.length ? only : loadSources().map((s) => s.repo);
    console.log(color.muted(`  Téléchargement de l'index de ${list.length} dépôt(s) GitHub (seuls les SKILL.md sont récupérés)…\n`));
    let failed = 0;
    const t0 = Date.now();
    await syncCatalog({
      only: only.length ? only : undefined,
      onProgress: (p) => {
        if (!p.ok) failed++;
        console.log(`  ${p.ok ? OK : KO} ${color.muted(String(p.done).padStart(2) + '/' + p.total)} ${pad(p.repo, 54)} ${p.ok ? color.muted(fmtMs(p.ms)) : color.err(p.error.slice(0, 60))}`);
      },
    });
    console.log(color.muted('\n  Construction de l\'index (déduplication par nom, classement par groupe)…'));
    const idx = buildIndex();
    console.log(`\n  ${OK} ${color.bold(color.accent(String(idx.total)))} skills uniques ${color.muted(`(${idx.rawTotal} fichiers SKILL.md lus, ${idx.rawTotal - idx.total} doublons fusionnés) · ${fmtMs(Date.now() - t0)}`)}`);
    if (failed) console.log(`  ${WARN} ${failed} dépôt(s) en échec : relance « hub-cli skills catalog sync » (les autres sont conservés)`);
    console.log(color.muted('  Suite : hub-cli skills browse   ou   /add skills dans le chat'));
    return;
  }
  if (sub === 'reindex') {
    const idx = buildIndex();
    return console.log(`  ${OK} index reconstruit sans téléchargement : ${idx.total} skills uniques`);
  }
  if (sub === 'sources') {
    const idx = loadIndex();
    const counts = new Map((idx?.sources || []).map((s) => [s.repo, s.skills]));
    for (const s of loadSources()) console.log(`  ${pad(s.repo, 56)} ${pad(color.muted(s.kind), 24)} ${pad(color.muted(s.license), 18)} ${color.accent(String(counts.get(s.repo) ?? '—').padStart(5))}`);
    console.log(color.muted(`\n  ajouter un dépôt : hub-cli skills catalog add-source owner/repo   (puis catalog sync owner/repo)`));
    return;
  }
  if (sub === 'add-source') {
    if (!args._[2]) throw new Error('hub-cli skills catalog add-source owner/repo');
    console.log(addSource(args._[2]) ? `  ${OK} ${args._[2]} ajouté. Lance : hub-cli skills catalog sync ${args._[2]}` : `  ${color.muted('déjà dans la liste')}`);
    return;
  }
  // stats
  const idx = needCatalog();
  const counts = groupCounts(idx);
  const max = Math.max(...counts.values());
  console.log(rule('bibliothèque de skills'));
  for (const g of [...GROUPS, OTHER]) {
    const n = counts.get(g.id) || 0;
    if (n) console.log(`  ${pad(color.text(g.label), 36)} ${color.accent(bar(n, max))} ${color.muted(String(n))}`);
  }
  console.log(`\n  ${color.bold(color.accent(String(idx.total)))} skills uniques, ${idx.sources.length} sources ${color.muted('· mis à jour le ' + idx.generatedAt.slice(0, 10))}`);
  console.log(color.muted(`  dossier : ${CATALOG_DIR}`));
}

// ---------- bibliothèque : chercher, parcourir, installer, retirer, créer ----------

const hint = (s) => console.log(color.muted(s));

function askLine(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => {
      rl.close();
      resolve(a);
    });
  });
}

function showScan(scan, id) {
  const c = riskRank(scan.level) >= 3 ? color.err : riskRank(scan.level) === 2 ? color.warn : color.muted;
  console.log(`  ${c('Sécurité de')} ${color.bold(color.text(id))} : ${c(riskLabel(scan.level))} ${color.muted(`(${scan.files} fichiers, ${scan.scripts} script(s))`)}`);
  for (const f of scan.findings.filter((x) => x.level !== 'low').slice(0, 6)) {
    const lc = f.level === 'high' ? color.err : color.warn;
    console.log(`    ${lc(f.level === 'high' ? '✗' : '!')} ${color.muted(f.file + (f.line ? ':' + f.line : ''))}  ${f.why}${f.excerpt ? color.muted('  « ' + f.excerpt + ' »') : ''}`);
  }
}

function makeOptions(args) {
  const targets = (args.flags.for || 'claude').split(/[,\s]+/).filter(Boolean);
  const bad = targets.filter((t) => !TARGETS.includes(t));
  if (bad.length) throw new Error(`Agent inconnu : ${bad.join(', ')}. Possibles : ${TARGETS.join(', ')}`);
  return {
    targets,
    slashOnly: !args.flags.auto,
    force: Boolean(args.flags.force),
    skills: args.flags.skills,
    all: Boolean(args.flags.all),
    pick: process.stdin.isTTY
      ? async (cands) => {
          cands.forEach((c, i) => console.log(`  ${color.accent(String(i + 1).padStart(3))}  ${pad(c.name, 34)} ${color.muted(c.description.slice(0, 60))}`));
          const a = (await askLine(color.muted('\n  Lesquels ? (ex. 1,3,5 ou « tous ») ')) || '').trim().toLowerCase();
          if (a === 'tous' || a === 'all') return cands;
          return a.split(/[,\s]+/).map((n) => cands[parseInt(n, 10) - 1]).filter(Boolean);
        }
      : undefined,
    policy: {
      accept: async (scan, id) => {
        showScan(scan, id);
        if (riskRank(scan.level) >= 3) {
          if (args.flags['force-risky']) {
            console.log(`  ${WARN} ${color.warn('risque élevé accepté avec --force-risky')}`);
            return true;
          }
          console.log(`  ${KO} refusé. Relis le skill, et si tu lui fais confiance : --force-risky`);
          return false;
        }
        if (args.flags.yes) return true;
        if (!process.stdin.isTTY) {
          console.log(`  ${KO} refusé (risque moyen, aucune confirmation possible ici). Ajoute --yes si tu l'acceptes.`);
          return false;
        }
        return /^(o|y)/i.test(await askLine(`  Installer quand même ? ${color.muted('[o/N]')} `));
      },
    },
  };
}

function printResults(results, targets) {
  let ok = 0;
  for (const r of results) {
    if (r.installed) {
      ok++;
      console.log(`  ${OK} ${color.bold(color.text(r.id))} ${r.updated ? 'mis à jour' : 'installé'} ${color.muted('· ' + riskLabel(r.scan.level))} ${r.links?.length ? color.muted('· lié à ' + r.links.join(', ')) : ''}`);
    } else if (r.already) console.log(`  ${color.muted('= ' + r.id + ' : ' + r.reason)}`);
    else console.log(`  ${KO} ${r.id} : ${r.reason}`);
  }
  if (ok) {
    console.log(`\n  ${OK} ${color.bold(String(ok))} skill(s) installé(s) dans ${agentsDir()}`);
    console.log(color.muted(`  Utilisation : /${results.find((r) => r.installed).id}  dans hub-cli chat${targets.includes('claude') ? ' (et dans Claude Code)' : ''}. Mode « slash » : pas annoncé au modèle, donc 0 token tant que tu ne l'appelles pas.`));
  }
  return ok;
}

export async function installIds(ids, args) {
  const idx = needCatalog();
  const opts = makeOptions(args);
  const results = [];
  for (const [i, id] of ids.entries()) {
    const entry = idx.entries.find((e) => e.id === id);
    if (!entry) {
      results.push({ id, installed: false, reason: 'introuvable dans le catalogue' });
      continue;
    }
    process.stdout.write(color.muted(`  [${i + 1}/${ids.length}] ${id}… `));
    try {
      const r = await installCatalogEntry(entry, opts);
      console.log(r.installed ? String(OK) : '');
      results.push(r);
    } catch (e) {
      console.log(String(KO));
      results.push({ id, installed: false, reason: e.message });
    }
  }
  console.log();
  return printResults(results, opts.targets);
}

function groupFromFlag(g) {
  if (!g) return undefined;
  const k = g.toLowerCase();
  const hit = [...GROUPS, OTHER].find((x) => x.id === k || x.label.toLowerCase().includes(k));
  if (!hit) throw new Error(`Groupe inconnu : ${g}. Groupes : ${[...GROUPS, OTHER].map((x) => x.id).join(', ')}`);
  return hit.id;
}

export async function libraryCommand(args) {
  const sub = args._[0];
  const rest = args._.slice(1);

  if (sub === 'search') {
    const idx = needCatalog();
    const q = rest.join(' ');
    const group = groupFromFlag(args.flags.group);
    const known = new Set([...listInstalled().map((s) => s.id)]);
    // Recherche complète puis regroupement : un membre trouvé affiche son pack entier, sans perdre de résultat au plafond.
    const rows = collapseToPacks(searchCatalog(q, { group, limit: Infinity }), packIndex(packsOf(idx)));
    const hits = rows.slice(0, args.flags.all ? 200 : 25);
    if (!hits.length) return console.log(color.muted(`  Rien pour « ${q} »${group ? ' dans ce groupe' : ''}. hub-cli skills catalog pour voir les groupes.`));
    for (const e of hits) {
      if (isPack(e)) {
        const st = packStatus(e, known);
        const mark = st.state === 'all' ? OK : st.state === 'partial' ? color.warn('~') : ' ';
        console.log(`  ${mark} ${pad(color.bold(color.text('pack:' + e.id)), 40)} ${pad(color.muted(`${st.total} skills${st.installed ? `, ${st.installed} installé(s)` : ''}`), 34)} ${e.description.slice(0, 70)}`);
      } else console.log(`  ${known.has(e.id) ? OK : ' '} ${pad(color.bold(color.text(e.id)), 40)} ${pad(color.muted(groupLabel(e.group)), 34)} ${e.description.slice(0, 70)}`);
    }
    console.log(color.muted(`\n  ${hits.length} résultat(s)${rows.length > hits.length ? ` affichés sur ${rows.length}` : ''} · installer : hub-cli skills add <id | pack:nom>   ou   hub-cli skills browse`));
    return;
  }

  if (sub === 'browse' || (sub === 'add' && !rest.length)) {
    const idx = needCatalog();
    const installedIds = installedNow();
    // Pas de plafond : le navigateur regroupe les packs après la recherche, un plafond couperait des familles.
    const res = await runBrowser({ entries: idx.entries, packs: packsOf(idx), installedIds, search: (q, g) => searchCatalog(q, { group: g || undefined, limit: Infinity }) });
    if (res.reason) throw new Error(`Le navigateur a besoin d'un vrai terminal (${res.reason}). Utilise : hub-cli skills search <mot>  puis  hub-cli skills add <id>`);
    if (res.action !== 'install') return console.log(color.muted('  Rien installé.'));
    const packNote = res.packs?.length ? ` dont ${res.packs.length} pack(s) : ${res.packs.join(', ')}` : '';
    console.log(color.muted(`\n  Installation de ${res.ids.length} skill(s)${packNote}…\n`));
    return installIds(res.ids, args);
  }

  // « pack:adobe » (ou « adobe » quand ce n'est ni un skill du catalogue ni un chemin) : installe les membres manquants
  const packFor = (src) => {
    if (!hasCatalog()) return null;
    const explicit = /^pack:/i.test(src);
    if (!explicit && (getEntry(src) || /[/\\.:]/.test(src))) return null;
    const pack = findPack(packsOf(loadIndex()), src);
    if (explicit && !pack) throw new Error(`Pack inconnu : ${src} (cherche avec : hub-cli skills search <mot>)`);
    return pack;
  };

  if (sub === 'add') {
    const packs = [];
    const others = [];
    for (const src of rest) {
      const pack = packFor(src);
      pack ? packs.push(pack) : others.push(src);
    }
    if (packs.length) {
      const installed = installedNow();
      const ids = [...new Set(packs.flatMap((p) => packStatus(p, installed).missing.map((e) => e.id)))];
      for (const p of packs) console.log(color.muted(`  pack ${p.label} : ${p.members.length} skills, ${packStatus(p, installed).missing.length} à installer`));
      if (ids.length) {
        console.log();
        await installIds(ids, args);
      } else console.log(`  ${OK} déjà installé en entier`);
      if (!others.length) return;
    }
    const opts = makeOptions(args);
    const all = [];
    for (const src of others) {
      process.stdout.write(color.muted(`  ${src}… `));
      try {
        const r = await installAny(src, opts);
        console.log(r.some((x) => x.installed || x.already) ? String(OK) : String(KO));
        all.push(...r);
      } catch (e) {
        console.log(String(KO));
        all.push({ id: src, installed: false, reason: e.message });
      }
    }
    console.log();
    printResults(all, opts.targets);
    if (!all.some((r) => r.installed || r.already)) process.exitCode = 1;
    return;
  }

  if (sub === 'info') {
    const pack = rest[0] ? packFor(rest[0]) : null;
    if (pack) {
      const installed = installedNow();
      const st = packStatus(pack, installed);
      console.log(`${color.bold(color.accent('pack:' + pack.id))} ${color.muted(`${pack.label} · ${st.total} skills · ${st.installed} installé(s)`)}\n`);
      for (const e of pack.members) console.log(`  ${installed.has(e.id) ? OK : ' '} ${pad(color.text(e.id), 40)} ${pad(color.muted(groupLabel(e.group)), 34)} ${color.muted(e.repo || '')}`);
      console.log(color.muted(`\n  installer ce qui manque : hub-cli skills add pack:${pack.id}`));
      return;
    }
    const e = getEntry(rest[0] || '');
    if (!e) throw new Error(`Pas dans le catalogue : ${rest[0] || '(vide)'} (cherche avec : hub-cli skills search <mot>)`);
    const inst = installedMeta(e.id);
    console.log(`${color.bold(color.accent(e.id))} ${inst ? OK + color.muted(' installé') : ''}\n  ${e.description}\n`);
    console.log(`  ${color.muted('groupe     ')} ${groupLabel(e.group)}\n  ${color.muted('source     ')} ${e.repo}  ${color.muted('(' + e.kind + ')')}\n  ${color.muted('licence    ')} ${e.license}\n  ${color.muted('variantes  ')} ${e.variants}\n  ${color.muted('lien       ')} https://github.com/${e.repo}/tree/HEAD/${e.path}`);
    return;
  }

  if (sub === 'remove' || sub === 'uninstall') {
    if (!rest.length) throw new Error('hub-cli skills remove <id> [<id>…]');
    for (const id of rest) {
      try {
        const r = uninstall(id);
        console.log(`  ${OK} ${id} retiré ${color.muted('(' + r.how + (r.links.length ? ', liens : ' + r.links.join(', ') : '') + ')')}`);
      } catch (e) {
        console.log(`  ${KO} ${e.message}`);
      }
    }
    return;
  }

  if (sub === 'installed') {
    const list = listInstalled();
    if (!list.length) return console.log(color.muted('  Aucun skill installé par hub-cli. hub-cli skills browse pour en ajouter.'));
    for (const s of list) console.log(`  ${pad(color.bold(color.text(s.id)), 40)} ${pad(color.muted(s.meta.mode === 'auto' ? 'auto' : 'slash'), 12)} ${pad(color.muted('risque ' + s.meta.risk), 18)} ${color.muted(String(s.meta.source || '').slice(0, 50))}`);
    console.log(color.muted(`\n  ${list.length} skill(s) · ${agentsDir()}`));
    return;
  }

  if (sub === 'new') {
    const name = rest[0];
    if (!name) throw new Error('hub-cli skills new <nom> --description "quand l\'utiliser"');
    const targets = (args.flags.for || 'claude').split(/[,\s]+/).filter(Boolean);
    const r = scaffoldSkill({ id: name, description: args.flags.description, targets });
    console.log(`  ${OK} skill « ${r.id} » créé : ${r.dest}\\SKILL.md`);
    console.log(color.muted(`  Écris tes instructions dedans, puis tape /${r.id} dans hub-cli chat (ou dans Claude Code).`));
    return;
  }
  return false;
}

export { needCatalog, searchCatalog, getEntry, groupLabel, packsOf };
