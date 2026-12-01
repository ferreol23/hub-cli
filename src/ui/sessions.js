import readline from 'node:readline';
import { clip, cols, glyph } from './layout.js';
import { color } from './theme.js';

const messagesOf = (item) => item.meta?.messages || [];
const titleOf = (item) => item.meta?.title || item.name;
const firstUserOf = (item) => messagesOf(item).find((message) => message.role === 'user')?.content || '';

export function initialState(sessions, pageSize = 12) {
  const source = sessions
    .filter((item) => messagesOf(item).length)
    .sort((a, b) => Date.parse(b.meta?.updated || b.meta?.created || 0) - Date.parse(a.meta?.updated || a.meta?.created || 0));
  return {
    source,
    items: source,
    cursor: 0,
    top: 0,
    pageSize,
    query: '',
    result: null,
  };
}

function filter(state, query) {
  const q = query.toLowerCase();
  const items = state.source.filter((item) => {
    const searchable = [
      item.name,
      titleOf(item),
      item.meta?.model,
      ...messagesOf(item).map((message) => message.content),
    ].join('\n').toLowerCase();
    return searchable.includes(q);
  });
  return { ...state, query, items, cursor: 0, top: 0 };
}

function scroll(state) {
  const cursor = Math.max(0, Math.min(Math.max(0, state.items.length - 1), state.cursor));
  let top = state.top;
  if (cursor < top) top = cursor;
  if (cursor >= top + state.pageSize) top = cursor - state.pageSize + 1;
  return { ...state, cursor, top: Math.max(0, top) };
}

export function reduce(state, key) {
  const name = key.name;
  if (key.ctrl && name === 'c') return { ...state, result: { action: 'quit' } };
  if (key.ctrl && name === 'n') return { ...state, result: { action: 'new' } };
  if (name === 'up') return scroll({ ...state, cursor: state.cursor - 1 });
  if (name === 'down') return scroll({ ...state, cursor: state.cursor + 1 });
  if (name === 'pageup') return scroll({ ...state, cursor: state.cursor - state.pageSize });
  if (name === 'pagedown') return scroll({ ...state, cursor: state.cursor + state.pageSize });
  if (name === 'home') return scroll({ ...state, cursor: 0 });
  if (name === 'end') return scroll({ ...state, cursor: state.items.length - 1 });
  if (name === 'escape') {
    if (state.query) return filter(state, '');
    return { ...state, result: { action: 'quit' } };
  }
  if (name === 'backspace') return filter(state, state.query.slice(0, -1));
  if (name === 'return') {
    const item = state.items[state.cursor];
    return item ? { ...state, result: { action: 'resume', dir: item.dir } } : state;
  }
  if (key.sequence && !key.ctrl && !key.meta && key.sequence >= ' ') return filter(state, state.query + key.sequence);
  return state;
}

export function render(state, { width = cols(), height = process.stdout.rows || 30 } = {}) {
  const g = glyph();
  const maxRows = Math.max(1, Math.min(state.pageSize, height - 9));
  const page = state.items.slice(state.top, state.top + maxRows);
  const out = [
    color.accent(g.h.repeat(3)) + ' ' + color.bold(color.text('Sessions')) + ' ' + color.muted(g.h.repeat(Math.max(3, width - 13))),
    `${color.muted('Rechercher :')} ${color.text(clip(state.query, Math.max(1, width - 19)))}${color.accent('▏')}`,
    color.muted(`${state.items.length} session(s) · les sessions vides sont masquées`),
  ];
  if (!page.length) out.push(color.muted('  Aucune session trouvée.'));
  page.forEach((item, i) => {
    const index = state.top + i;
    const messages = messagesOf(item);
    const title = clip(titleOf(item).replace(/\s+/g, ' '), Math.max(8, Math.min(34, Math.floor(width * 0.4))));
    const model = clip(item.meta?.model || '?', Math.max(6, Math.floor(width * 0.2)));
    const kind = item.meta?.kind === 'run' ? 'agent' : 'chat';
    const count = `${messages.length} msg`;
    const first = index === state.cursor ? color.accent(g.prompt) : ' ';
    const meta = color.muted(`${kind} · ${model} · ${count}`);
    out.push(`${first} ${index === state.cursor ? color.bold(color.text(title)) : color.text(title)}  ${meta}`);
  });
  const selected = state.items[state.cursor];
  out.push(color.muted(g.h.repeat(width)));
  if (selected) {
    const msgs = messagesOf(selected);
    const last = msgs.slice(-2).map((message) => `${message.role === 'user' ? 'Moi' : 'Assistant'} : ${message.content || ''}`);
    const preview = last.join(' · ').replace(/\s+/g, ' ');
    const estimatedTokens = Math.ceil(msgs.reduce((sum, message) => sum + (message.content?.length || 0), 0) / 4);
    out.push(color.text(clip(preview || titleOf(selected), Math.max(1, width - 2))));
    out.push(color.muted(clip(`Contexte estimé ~${estimatedTokens} tok · fenêtre fournisseur inconnue · ${selected.meta?.workdir || '?'}`, Math.max(1, width - 1))));
  } else {
    out.push('', '');
  }
  out.push(color.muted(clip('↑↓ naviguer · Entrée reprendre · taper pour chercher · Ctrl+N nouvelle · Échap retour', Math.max(1, width - 1))));
  return out;
}

export function runSessionPicker(sessions) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return resolve({ action: 'quit', reason: 'pas de terminal interactif' });
    const pageSize = Math.max(1, (process.stdout.rows || 30) - 9);
    let state = initialState(sessions, pageSize);
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdout.write('\x1b[?1049h\x1b[?25l');
    const draw = () => {
      state = { ...state, pageSize: Math.max(1, (process.stdout.rows || 30) - 9) };
      process.stdout.write('\x1b[H\x1b[J' + render(state).join('\n'));
    };
    const finish = (result) => {
      process.stdin.off('keypress', onKey);
      process.stdout.off('resize', draw);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\x1b[?25h\x1b[?1049l');
      resolve(result);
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
