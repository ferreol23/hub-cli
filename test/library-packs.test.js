import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSkillPacks, packIndex, collapseToPacks, findPack, packStatus, packOf } from '../src/features/skill-packs.js';
import { initialState, reduce, render } from '../src/library/browser.js';

const VENDOR = 'vendor/plugins';
const TEMPLATE = ['install-auth', 'sdk-patterns', 'common-errors', 'hello-world', 'rate-limits'];
const entry = (id, repo, group, description = `Skill ${id}`) => ({ id, name: id, description, repo, path: `skills/${id}`, license: 'MIT', kind: 'test', variants: 1, group });

function catalog() {
  const list = [];
  for (const vendor of ['anima', 'adobe', 'linear', 'acme']) for (const s of TEMPLATE) list.push(entry(`${vendor}-${s}`, VENDOR, s === 'install-auth' ? 'security' : 'code'));
  list.push(
    entry('adobe-automation', 'composio/skills', 'agents', 'Automate Adobe tasks via Rube MCP'),
    entry('after-effects', 'me/skills', 'video', 'Expressions and export for After Effects'),
    entry('premiere-bridge', 'me/skills', 'video', 'Drive Premiere Pro from the terminal'),
    entry('acme-tools', 'other/skills', 'autres', 'Generic helpers for toolboxes'),
    entry('linear-issues', 'someone/tools', 'business', 'Triage issues'),
    entry('linear-projects', 'someone/tools', 'business', 'Plan projects'),
    entry('animation-performance', 'other/skills', 'design', 'Keep animations smooth'),
    entry('animate', 'other/skills', 'video', 'Animate things'),
    entry('angular-architect', 'a/skills', 'code', 'Angular architecture'),
    entry('angular-ui-patterns', 'b/skills', 'design', 'Angular UI patterns'),
    entry('markstream-angular', 'c/skills', 'code', 'Markstream for Angular'),
  );
  // Préfixes génériques qui portent le même gabarit : ne doivent jamais devenir des packs
  for (const p of ['code', 'ai', 'test']) for (const s of ['best-practices', 'unit-testing', 'style-guide']) list.push(entry(`${p}-${s}`, 'generic/skills', 'code'));
  return list;
}

const ids = (pack) => pack.members.map((e) => e.id);

test('buildSkillPacks : familles éditeur, produits connus, et ce qui ne doit pas être regroupé', () => {
  const entries = catalog();
  const packs = buildSkillPacks(entries);
  const byId = Object.fromEntries(packs.map((p) => [p.id, p]));

  assert.deepEqual(Object.keys(byId).sort(), ['acme', 'adobe', 'angular', 'anima', 'linear']);
  for (const p of packs) {
    assert.equal(typeof p.label, 'string');
    assert.match(p.description, new RegExp(`${p.members.length} skills`));
  }
  // Adobe : gabarit éditeur + autres dépôts + produits Adobe sans le mot « adobe »
  assert.deepEqual(ids(byId.adobe), ['adobe-automation', 'adobe-common-errors', 'adobe-hello-world', 'adobe-install-auth', 'adobe-rate-limits', 'adobe-sdk-patterns', 'after-effects', 'premiere-bridge']);
  // Anima n'avale pas animation / animate
  assert.deepEqual(ids(byId.anima), TEMPLATE.map((s) => `anima-${s}`).sort());
  // Angular réunit plusieurs dépôts et groupes, mais pas un skill qui ne fait que finir par « angular »
  assert.deepEqual(ids(byId.angular), ['angular-architect', 'angular-ui-patterns']);
  // Un autre dépôt rejoint une famille éditeur s'il cite le produit ou en a plusieurs ; un nom seul ne suffit pas
  assert.ok(!ids(byId.acme).includes('acme-tools'));
  assert.ok(ids(byId.linear).includes('linear-issues') && ids(byId.linear).includes('linear-projects'));
  assert.equal(byId.linear.label, 'Linear');

  // Les membres sont les objets d'origine, chaque skill dans au plus un pack, rien n'est modifié
  const original = entries.find((e) => e.id === 'after-effects');
  assert.equal(byId.adobe.members.find((e) => e.id === 'after-effects'), original);
  const all = packs.flatMap(ids);
  assert.equal(all.length, new Set(all).size);
  assert.equal(entries.length, catalog().length);
});

test('buildSkillPacks marche sur les skills installés (sans dépôt) et ne renvoie que des packs', () => {
  const installed = ['after-effects', 'premiere-bridge', 'blender-animation', 'blender-cameras', 'gsap-core', 'remotion-video', 'seo', 'code-review'].map((id) => ({ id, description: `d ${id}`, file: `/s/${id}/SKILL.md` }));
  const packs = buildSkillPacks(installed);
  assert.deepEqual(packs.map((p) => p.id), ['adobe', 'blender']);
  assert.deepEqual(ids(packs[0]), ['after-effects', 'premiere-bridge']);
  assert.equal(findPack(packs, '/adobe'), packs[0]);
  assert.equal(findPack(packs, 'pack:Blender'), packs[1]);
  assert.equal(packOf(packs, 'premiere-bridge').id, 'adobe');
  assert.equal(packOf(packs, 'seo'), null);
  assert.deepEqual(buildSkillPacks([]), []);
});

test('packStatus et collapseToPacks : un membre trouvé ramène tout le pack, une seule fois', () => {
  const packs = buildSkillPacks(catalog());
  const adobe = findPack(packs, 'adobe');
  const st = packStatus(adobe, new Set(['after-effects', 'adobe-install-auth']));
  assert.equal(st.state, 'partial');
  assert.equal(st.installed, 2);
  assert.equal(st.missing.length, adobe.members.length - 2);
  assert.equal(packStatus(adobe, new Set(ids(adobe))).state, 'all');

  const hits = catalog().filter((e) => ['premiere-bridge', 'animate', 'adobe-rate-limits'].includes(e.id));
  const rows = collapseToPacks(hits, packIndex(packs));
  assert.deepEqual(rows.map((r) => r.id), ['adobe', 'animate']);
  assert.equal(rows[0].members.length, adobe.members.length);
});

// Recherche factice comme searchCatalog : nom/description, filtre de groupe, sans plafond
const fakeSearch = (entries) => (q, g) => entries.filter((e) => (!g || e.group === g) && (!q || `${e.id} ${e.description}`.toLowerCase().includes(q.toLowerCase())));
const key = (name, extra = {}) => ({ name, sequence: name.length === 1 ? name : undefined, ...extra });
const type = (s, text) => [...text].reduce((st, ch) => reduce(st, key(ch)), s);

test('navigateur : une ligne par pack, dans chaque groupe où un membre apparaît', () => {
  const entries = catalog();
  const s0 = initialState({ entries, packs: buildSkillPacks(entries), search: fakeSearch(entries) });
  assert.equal(s0.packCount, 5);
  assert.equal(s0.skills, entries.length);
  const video = s0.groups.find((g) => g.id === 'video');
  assert.equal(video.count, 2); // pack Adobe (after-effects, premiere-bridge) + animate
  // Ouvrir « design » montre le pack Angular entier, même si un seul membre est dans ce groupe
  const gi = s0.groups.findIndex((g) => g.id === 'design') + 1;
  let s = { ...s0, gcursor: gi };
  s = reduce(s, key('return'));
  const angular = s.list.find((r) => r.id === 'angular');
  assert.deepEqual(ids(angular), ['angular-architect', 'angular-ui-patterns']);
  assert.ok(s.list.some((r) => r.id === 'animation-performance'));
  // Chercher un membre par son nom affiche le pack
  s = type(reduce(s0, key('p')), 'remiere');
  assert.deepEqual(s.list.map((r) => r.id), ['adobe']);
  const lines = render(s, { cols: 100 }).join('\n');
  assert.match(lines, /Adobe · pack 8/);
  assert.match(lines, /premiere-bridge/);
});

test('navigateur : entrée sur un pack partiellement installé n\'installe que les membres manquants', () => {
  const entries = catalog();
  const packs = buildSkillPacks(entries);
  const installedIds = new Set(['after-effects', 'adobe-sdk-patterns']);
  let s = initialState({ entries, packs, installedIds, search: fakeSearch(entries) });
  s = type(s, 'adobe');
  assert.equal(s.list[0].id, 'adobe');
  assert.match(render(s, { cols: 100 }).join('\n'), /Adobe · pack 2\/8/);
  const done = reduce(s, key('return'));
  assert.equal(done.result.action, 'install');
  assert.deepEqual(done.result.packs, ['adobe']);
  assert.deepEqual(done.result.ids.sort(), ids(packs.find((p) => p.id === 'adobe')).filter((id) => !installedIds.has(id)).sort());

  // Cocher le pack + un skill seul, sans doublon
  let m = reduce(s, key('space'));
  assert.ok(m.selected.has('pack:adobe'));
  m = type(reduce(m, key('escape')), 'animate');
  m = reduce({ ...m, cursor: m.list.findIndex((r) => r.id === 'animate') }, key('space'));
  const r = reduce(m, key('return')).result;
  assert.equal(r.ids.length, 7);
  assert.ok(r.ids.includes('animate'));

  // Pack installé en entier : rien à faire, un message
  const full = initialState({ entries, packs, installedIds: new Set(ids(packs.find((p) => p.id === 'adobe'))), search: fakeSearch(entries) });
  const f = reduce(type(full, 'adobe'), key('return'));
  assert.equal(f.result, null);
  assert.match(f.notice, /déjà installé/);
});

test('skills search / info pack: : pas de perte au-delà de 2000 résultats (catalogue réel simulé)', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-cli-packs-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const entries = catalog();
  // 2100 skills mieux classés que premiere-bridge pour « terminal » : l'ancien plafond de 2000 aurait perdu le pack Adobe
  for (let i = 0; i < 2100; i++) entries.push(entry(`terminal-x${String(i).padStart(4, '0')}`, 'filler/skills', 'code', 'terminal filler'));
  entries.sort((a, b) => a.id.localeCompare(b.id));
  const dir = path.join(root, 'hub-cli', 'catalog');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ generatedAt: new Date().toISOString(), total: entries.length, rawTotal: entries.length, sources: [], entries }));
  const cmd = new URL('../src/library/cmd.js', import.meta.url).href;
  const script = `const { libraryCommand } = await import(${JSON.stringify(cmd)});
    await libraryCommand({ _: ['search', 'premiere'], flags: {} });
    console.log('=====');
    await libraryCommand({ _: ['info', 'pack:adobe'], flags: {} });
    console.log('=====');
    await libraryCommand({ _: ['search', 'terminal'], flags: {} });`;
  const env = { ...process.env, APPDATA: root, HOME: root, USERPROFILE: root, HUB_SKILLS_HOME: root, NO_COLOR: '1', XDG_CONFIG_HOME: root };
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: root, env, encoding: 'utf8', timeout: 20000 });
  assert.equal(res.status, 0, res.stderr);
  const [search, info, big] = res.stdout.split('=====');
  assert.match(search, /pack:adobe\s+8 skills/);
  assert.doesNotMatch(search, /^\s+after-effects/m); // le membre n'a pas sa propre ligne
  assert.match(big, /25 résultat\(s\) affichés sur 2101/); // 2100 + le pack Adobe, rien de perdu
  assert.match(info, /pack:adobe/);
  for (const id of ['after-effects', 'premiere-bridge', 'adobe-automation', 'adobe-install-auth']) assert.match(info, new RegExp(id));
  assert.match(info, /hub-cli skills add pack:adobe/);
});
