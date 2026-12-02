import readline from 'node:readline';
import { color, theme } from '../ui/theme.js';
import { glyph, cols as termCols } from '../ui/layout.js';
import { GROUPS, OTHER } from './classify.js';
import { collapseToPacks, isPack, packIndex, packStatus } from '../features/skill-packs.js';

// Navigateur interactif de la bibliothèque : groupes → liste de skills → cases à cocher → installer.
// Tout est en fonctions pures (état + touche → nouvel état ; état → lignes à afficher) pour pouvoir les tester sans terminal.

const fit = (s, n) => (s.length <= n ? s.padEnd(n) : s.slice(0, Math.max(0, n - 1)) + '…');

// Coupe une ligne à `max` caractères VISIBLES (les codes couleur ne comptent pas) et referme les couleurs
// eslint-disable-next-line no-control-regex
const ANSI_AT = /^\x1b\[[0-9;?]*[ -/]*[@-~]/;
export function clip(line, max) {
  let out = '';
  let seen = 0;
  for (let i = 0; i < line.length; ) {
    const m = line.slice(i).match(ANSI_AT);
    if (m) {
      out += m[0];
      i += m[0].length;
      continue;
    }
    if (seen >= max) break;
    const cp = String.fromCodePoint(line.codePointAt(i));
    out += cp;
    i += cp.length;
    seen++;
  }
  return out + '\x1b[0m';
}

// Une ligne = un skill seul, ou un pack (toute une famille : Adobe, Anima, Azure…), repéré par sa clé.
export const rowKey = (row) => (isPack(row) ? `pack:${row.id}` : row.id);

export function rowState(s, row) {
  if (isPack(row)) return packStatus(row, s.installedIds).state;
  return s.installedIds.has(row.id) ? 'all' : 'none';
}

// Skills à installer pour ces lignes : les membres manquants des packs, sans doublon.
export function idsToInstall(s, rows) {
  const ids = new Set();
  for (const row of rows) {
    if (isPack(row)) for (const e of packStatus(row, s.installedIds).missing) ids.add(e.id);
    else if (!s.installedIds.has(row.id)) ids.add(row.id);
  }
  return [...ids];
}

export function initialState({ entries, packs = [], installedIds = new Set(), search, pageSize = 12 }) {
  const index = packIndex(packs);
  const rowsByKey = new Map();
  const keysByGroup = new Map();
  for (const e of entries) {
    const row = index.get(e.id) || e;
    const key = rowKey(row);
    rowsByKey.set(key, row);
    if (!keysByGroup.has(e.group)) keysByGroup.set(e.group, new Set());
    keysByGroup.get(e.group).add(key);
  }
  const groups = [...GROUPS, OTHER].filter((g) => keysByGroup.get(g.id)).map((g) => ({ id: g.id, label: g.label, count: keysByGroup.get(g.id).size }));
  const packCount = [...rowsByKey.values()].filter(isPack).length;
  return { view: 'groups', total: rowsByKey.size, skills: entries.length, packCount, groups, gcursor: 0, group: null, query: '', list: [], cursor: 0, top: 0, selected: new Set(), installedIds, search, index, rowsByKey, pageSize, result: null, notice: '' };
}

// Un membre trouvé (par son nom, dans n'importe quel groupe) fait apparaître son pack entier.
function refilter(s) {
  const list = collapseToPacks(s.search(s.query, s.group), s.index || new Map());
  const q = s.query.trim().toLowerCase();
  if (q) list.sort((a, b) => Number(b.id.toLowerCase() === q || b.label?.toLowerCase() === q) -
    Number(a.id.toLowerCase() === q || a.label?.toLowerCase() === q));
  return { ...s, list, cursor: 0, top: 0, notice: '' };
}

function clampScroll(s) {
  const cursor = Math.max(0, Math.min(s.list.length - 1, s.cursor));
  let top = s.top;
  if (cursor < top) top = cursor;
  if (cursor >= top + s.pageSize) top = cursor - s.pageSize + 1;
  return { ...s, cursor, top: Math.max(0, top) };
}

export function reduce(s, key) {
  const name = key.name;
  if (key.ctrl && name === 'c') return { ...s, result: { action: 'quit' } };
  const printable = key.sequence && key.sequence.length === 1 && key.sequence >= ' ' && !key.ctrl && !key.meta && name !== 'escape';

  if (s.view === 'groups') {
    const n = s.groups.length + 1; // 0 = tout le catalogue
    if (name === 'up') return { ...s, gcursor: (s.gcursor - 1 + n) % n };
    if (name === 'down') return { ...s, gcursor: (s.gcursor + 1) % n };
    if (name === 'escape') return { ...s, result: { action: 'quit' } };
    if (name === 'return') {
      const group = s.gcursor === 0 ? null : s.groups[s.gcursor - 1].id;
      return refilter({ ...s, view: 'list', group, query: '' });
    }
    if (printable) return refilter({ ...s, view: 'list', group: null, query: key.sequence });
    return s;
  }

  // vue liste
  if (name === 'up') return clampScroll({ ...s, cursor: s.cursor - 1 });
  if (name === 'down') return clampScroll({ ...s, cursor: s.cursor + 1 });
  if (name === 'pageup') return clampScroll({ ...s, cursor: s.cursor - s.pageSize });
  if (name === 'pagedown') return clampScroll({ ...s, cursor: s.cursor + s.pageSize });
  if (name === 'home') return clampScroll({ ...s, cursor: 0 });
  if (name === 'end') return clampScroll({ ...s, cursor: s.list.length - 1 });
  if (name === 'escape') {
    if (s.query) return refilter({ ...s, query: '' });
    return { ...s, view: 'groups', group: null, query: '', list: [], selected: s.selected };
  }
  if (name === 'backspace') return refilter({ ...s, query: s.query.slice(0, -1) });
  if (name === 'space' || (key.sequence === ' ' && !key.ctrl)) {
    const cur = s.list[s.cursor];
    if (!cur || rowState(s, cur) === 'all') return s;
    const k = rowKey(cur);
    const selected = new Set(s.selected);
    selected.has(k) ? selected.delete(k) : selected.add(k);
    return clampScroll({ ...s, selected, cursor: s.cursor + 1 });
  }
  if (key.ctrl && name === 'a') {
    const selected = new Set(s.selected);
    for (const row of s.list.slice(0, 500)) if (rowState(s, row) !== 'all') selected.add(rowKey(row));
    return { ...s, selected, notice: s.list.length > 500 ? 'les 500 premiers sont cochés' : '' };
  }
  if (key.ctrl && name === 'x') return { ...s, selected: new Set() };
  if (name === 'return') {
    let rows = [...s.selected].map((k) => s.rowsByKey?.get(k) || s.list.find((r) => rowKey(r) === k)).filter(Boolean);
    if (!rows.length) {
      const cur = s.list[s.cursor];
      if (!cur) return s;
      if (rowState(s, cur) === 'all') return { ...s, notice: isPack(cur) ? `Le pack ${cur.label} est déjà installé en entier` : `« ${cur.id} » est déjà installé` };
      rows = [cur];
    }
    const ids = idsToInstall(s, rows);
    if (!ids.length) return { ...s, notice: 'Tout ce qui est coché est déjà installé' };
    return { ...s, result: { action: 'install', ids, packs: rows.filter(isPack).map((p) => p.id) } };
  }
  if (printable) return refilter({ ...s, query: s.query + key.sequence });
  return s;
}

export function render(s, opts = {}) {
  const cols = opts.cols || termCols();
  return renderLines(s, { ...opts, cols }).map((l) => clip(l, cols));
}

function renderLines(s, { cols }) {
  const g = glyph();
  const out = [];
  const packs = s.packCount ? ` (${s.packCount} packs)` : '';
  const title = s.view === 'groups' ? `Bibliothèque de skills · ${s.skills ?? s.total} skills${packs}` : `${s.group ? (s.groups.find((x) => x.id === s.group) || {}).label : 'Tout le catalogue'} · ${s.list.length} résultat(s)`;
  out.push(color.accent(g.h.repeat(3)) + ' ' + color.bold(color.text(title)) + ' ' + color.muted(g.h.repeat(Math.max(3, cols - title.length - 5))));
  if (s.view === 'groups') {
    out.push('');
    const items = [{ label: 'Tout le catalogue (ou tape pour chercher)', count: s.total }, ...s.groups];
    items.forEach((it, i) => {
      const on = i === s.gcursor;
      const label = fit(it.label, 44);
      out.push(`  ${on ? color.accent(g.prompt) : ' '} ${on ? color.bold(color.accent(label)) : color.text(label)} ${color.muted(String(it.count).padStart(5))}`);
    });
    out.push('');
    out.push(color.muted(fit(`  ↑↓ choisir · entrée ouvrir · taper pour chercher · échap quitter${s.selected.size ? ` · ${s.selected.size} coché(s)` : ''}`, cols - 1).trimEnd()));
    return out;
  }
  out.push(`  ${color.muted('filtre :')} ${color.text(s.query)}${color.accent('▏')}${s.query ? '' : color.muted(' (tape pour filtrer par mot)')}`);
  const nameW = 30;
  const descW = Math.max(10, cols - nameW - 12);
  const page = s.list.slice(s.top, s.top + s.pageSize);
  if (!page.length) out.push(color.muted('  Aucun skill ne correspond.'));
  page.forEach((e, i) => {
    const idx = s.top + i;
    const on = idx === s.cursor;
    const sel = s.selected.has(rowKey(e));
    const state = rowState(s, e);
    const done = state === 'all';
    const box = done ? color.ok(theme.ascii ? 'v' : '✓') : sel ? color.accent(theme.ascii ? 'x' : '◉') : state === 'partial' ? color.warn(theme.ascii ? '~' : '◐') : color.muted(theme.ascii ? 'o' : '○');
    let label = e.id;
    if (isPack(e)) {
      const st = packStatus(e, s.installedIds);
      label = `${e.label} · pack ${st.installed ? `${st.installed}/${st.total}` : st.total}`;
    }
    const name = fit(label, nameW);
    const description = isPack(e) ? e.members.map((member) => member.id.startsWith(e.id + '-') ? member.id.slice(e.id.length + 1) : member.id).join(' · ') : e.description;
    out.push(`  ${on ? color.accent(g.prompt) : ' '} ${box} ${on ? color.bold(color.accent(name)) : done ? color.muted(name) : color.text(name)} ${color.muted(fit(description, descW))}`);
  });
  for (let i = page.length; i < s.pageSize; i++) out.push('');
  const cur = s.list[s.cursor];
  out.push(color.muted(g.h.repeat(cols)));
  if (cur && isPack(cur)) {
    const st = packStatus(cur, s.installedIds);
    const repos = [...new Set(cur.members.map((e) => e.repo).filter(Boolean))];
    out.push(`  ${color.accent2('pack ' + cur.label)} ${color.muted(`· ${st.total} skills · ${st.installed} installé(s)${repos.length ? ` · ${repos.length} source(s) : ${repos.join(', ')}` : ''}`)}`);
    // Les membres qui correspondent à la recherche passent devant : on voit pourquoi le pack est là
    const q = s.query.toLowerCase().trim();
    const hit = (e) => q && `${e.id} ${e.description || ''}`.toLowerCase().includes(q);
    const members = [...cur.members.filter(hit), ...cur.members.filter((e) => !hit(e))];
    out.push('  ' + color.text(fit(members.map((e) => e.id).join(', '), cols - 4)));
  } else if (cur) {
    out.push(`  ${color.accent2(cur.repo)} ${color.muted('· licence ' + cur.license + (cur.variants > 1 ? ` · ${cur.variants} variantes fusionnées` : ''))}`);
    out.push('  ' + color.text(fit(cur.description, cols - 4)));
  } else out.push('', '');
  const help = `  ↑↓ · espace cocher · ctrl+a tout · entrée installer${s.selected.size ? ` (${s.selected.size})` : cur && isPack(cur) ? ' le pack' : ''} · échap retour`;
  out.push(s.notice ? '  ' + color.warn(fit(s.notice, cols - 4).trimEnd()) : color.muted(fit(help, cols - 1).trimEnd()));
  return out;
}

// Lance le navigateur dans le terminal. Renvoie { action: 'install', ids, packs } ou { action: 'quit' }.
// ids : un id par skill (les membres manquants des packs cochés), installés ensuite un par un avec leur contrôle de sécurité.
export function runBrowser({ entries, packs, installedIds, search }) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return resolve({ action: 'quit', reason: 'pas de terminal interactif' });
    const rowsAvail = () => Math.max(8, (process.stdout.rows || 30) - 9);
    let state = initialState({ entries, packs, installedIds, search, pageSize: rowsAvail() });
    const wasRaw = process.stdin.isRaw;
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdout.write('\x1b[?1049h\x1b[?25l');
    const draw = () => {
      state = { ...state, pageSize: rowsAvail() };
      process.stdout.write('\x1b[H\x1b[J' + render(state, { rows: process.stdout.rows, cols: termCols() }).join('\n'));
    };
    let finished = false;
    const finish = (res) => {
      if (finished) return;
      finished = true;
      process.stdin.off('keypress', onKey);
      process.stdout.off('resize', draw);
      process.stdin.pause();
      // Node stops the underlying stdin read on the next tick. Restoring cooked
      // mode sooner starts a ReadConsole against the alternate screen on Windows.
      process.nextTick(() => {
        process.stdout.write('\x1b[?25h\x1b[?1049l');
        process.stdin.setRawMode(wasRaw);
        resolve(res);
      });
    };
    const onKey = (_str, key) => {
      state = reduce(state, key || {});
      if (state.result) return finish(state.result);
      draw();
    };
    process.stdin.on('keypress', onKey);
    process.stdout.on('resize', draw);
    draw();
  });
}
