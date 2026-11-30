import readline from 'node:readline';
import { color, theme } from '../ui/theme.js';
import { glyph, cols as termCols } from '../ui/layout.js';
import { GROUPS, OTHER } from './classify.js';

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

export function initialState({ entries, installedIds = new Set(), search, pageSize = 12 }) {
  const counts = new Map();
  for (const e of entries) counts.set(e.group, (counts.get(e.group) || 0) + 1);
  const groups = [...GROUPS, OTHER].filter((g) => counts.get(g.id)).map((g) => ({ id: g.id, label: g.label, count: counts.get(g.id) }));
  return { view: 'groups', total: entries.length, groups, gcursor: 0, group: null, query: '', list: [], cursor: 0, top: 0, selected: new Set(), installedIds, search, pageSize, result: null, notice: '' };
}

function refilter(s) {
  const list = s.search(s.query, s.group);
  return { ...s, list, cursor: 0, top: 0 };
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
    if (!cur || s.installedIds.has(cur.id)) return s;
    const selected = new Set(s.selected);
    selected.has(cur.id) ? selected.delete(cur.id) : selected.add(cur.id);
    return clampScroll({ ...s, selected, cursor: s.cursor + 1 });
  }
  if (key.ctrl && name === 'a') {
    const selected = new Set(s.selected);
    for (const e of s.list.slice(0, 500)) if (!s.installedIds.has(e.id)) selected.add(e.id);
    return { ...s, selected, notice: s.list.length > 500 ? 'les 500 premiers sont cochés' : '' };
  }
  if (key.ctrl && name === 'x') return { ...s, selected: new Set() };
  if (name === 'return') {
    const ids = [...s.selected];
    if (!ids.length) {
      const cur = s.list[s.cursor];
      if (!cur) return s;
      if (s.installedIds.has(cur.id)) return { ...s, notice: `« ${cur.id} » est déjà installé` };
      ids.push(cur.id);
    }
    return { ...s, result: { action: 'install', ids } };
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
  const title = s.view === 'groups' ? `Bibliothèque de skills · ${s.total} skills` : `${s.group ? (s.groups.find((x) => x.id === s.group) || {}).label : 'Tout le catalogue'} · ${s.list.length} résultat(s)`;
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
    const sel = s.selected.has(e.id);
    const done = s.installedIds.has(e.id);
    const box = done ? color.ok(theme.ascii ? 'v' : '✓') : sel ? color.accent(theme.ascii ? 'x' : '◉') : color.muted(theme.ascii ? 'o' : '○');
    const name = fit(e.id, nameW);
    out.push(`  ${on ? color.accent(g.prompt) : ' '} ${box} ${on ? color.bold(color.accent(name)) : done ? color.muted(name) : color.text(name)} ${color.muted(fit(e.description, descW))}`);
  });
  for (let i = page.length; i < s.pageSize; i++) out.push('');
  const cur = s.list[s.cursor];
  out.push(color.muted(g.h.repeat(cols)));
  if (cur) {
    out.push(`  ${color.accent2(cur.repo)} ${color.muted('· licence ' + cur.license + (cur.variants > 1 ? ` · ${cur.variants} variantes fusionnées` : ''))}`);
    out.push('  ' + color.text(fit(cur.description, cols - 4)));
  } else out.push('', '');
  const help = `  ↑↓ · espace cocher · ctrl+a tout · entrée installer${s.selected.size ? ` (${s.selected.size})` : ''} · échap retour`;
  out.push(s.notice ? '  ' + color.warn(fit(s.notice, cols - 4).trimEnd()) : color.muted(fit(help, cols - 1).trimEnd()));
  return out;
}

// Lance le navigateur dans le terminal. Renvoie { action: 'install', ids } ou { action: 'quit' }.
export function runBrowser({ entries, installedIds, search }) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return resolve({ action: 'quit', reason: 'pas de terminal interactif' });
    const rowsAvail = () => Math.max(8, (process.stdout.rows || 30) - 9);
    let state = initialState({ entries, installedIds, search, pageSize: rowsAvail() });
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdout.write('\x1b[?1049h\x1b[?25l');
    const draw = () => {
      state = { ...state, pageSize: rowsAvail() };
      process.stdout.write('\x1b[H\x1b[J' + render(state, { rows: process.stdout.rows, cols: termCols() }).join('\n'));
    };
    const finish = (res) => {
      process.stdin.off('keypress', onKey);
      process.stdout.off('resize', draw);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\x1b[?25h\x1b[?1049l');
      resolve(res);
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
