import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { clip, glyph, padTo, vlen, wrap, wrapWords, tailToWidth } from './layout.js';
import { color, theme } from './theme.js';
import { clockOf, replaySession, workLabel } from '../session.js';
import { fmtMs } from '../util.js';
import { readClipboard as systemClipboard } from '../secrets.js';
import { spinnerFrame, SPINNER_INTERVAL } from './spinner.js';

// Lines that start a message in printed output (see replaySession).
const MARKER = /^(?:[❯●└◆] |❯$|──|Travail : \d)/;
const NOTICE = /^(?:◆ |─+ ↔ )/;
const WORK = /^Travail : \d/;
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';
const PASTE_LIMIT = 100000;
const TIMED = /^[❯●] (\d{2}:\d{2}) · /;
// Tool calls and their results printed during a turn are not the answer itself.
const TOOL_LINE = /^(?:● |\s+(?:⎿|\|_|└) )/;

// Click reporting only: 1000 sends presses and releases (no motion, no drag), 1006 is the SGR format
// ESC [ < button ; column ; row M|m. Both are switched off before any screen is handed back.
export const MOUSE_ON = '\x1b[?1000h\x1b[?1006h';
export const MOUSE_OFF = '\x1b[?1006l\x1b[?1000l';
const MOUSE_PREFIX = '\x1b[<';
const MOUSE_SEQUENCE = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/;

// HUB_MOUSE: "menus" (default) listens only while a clickable list is on screen, "always" also keeps
// the visible session rows clickable, "off" never asks the terminal for the mouse.
export function mouseMode(value = process.env.HUB_MOUSE) {
  const mode = String(value ?? '').trim().toLowerCase();
  if (['off', '0', 'false', 'no', 'non'].includes(mode)) return 'off';
  if (['always', 'on', '1', 'true', 'toujours'].includes(mode)) return 'always';
  return 'menus';
}

// Node's keypress parser cuts an SGR report into a "\x1b[<" key followed by one key per character
// ("0", ";", "1", ..., "M"). This state machine swallows those keys so none of it reaches the
// editor, then reports { x, y, button, press, release, wheel, motion, modified } (1-based cells).
// It also accepts the whole sequence in one key. Returns true when the key was part of a report.
export function createMouseDecoder(onMouse, { timeout = 250 } = {}) {
  let pending = null;
  let timer;
  const stop = () => { pending = null; clearTimeout(timer); };
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { pending = null; }, timeout); timer.unref?.(); };
  const emit = (params, final) => {
    const [code, x, y] = params.split(';').map(Number);
    if (![code, x, y].every(Number.isSafeInteger) || x < 1 || y < 1) return;
    onMouse({
      x, y, button: code & 3, press: final === 'M' && !(code & 96), release: final === 'm',
      wheel: Boolean(code & 64), motion: Boolean(code & 32), modified: Boolean(code & 28),
    });
  };
  const decode = (text, key = {}) => {
    const sequence = key.sequence ?? text ?? '';
    if (typeof sequence !== 'string') return false;
    const whole = MOUSE_SEQUENCE.exec(sequence);
    if (whole) { stop(); emit(`${whole[1]};${whole[2]};${whole[3]}`, whole[4]); return true; }
    if (pending === null) {
      if (sequence !== MOUSE_PREFIX) return false;
      pending = '';
      arm();
      return true;
    }
    if (/^[0-9;]$/.test(sequence) && pending.length < 24) { pending += sequence; arm(); return true; }
    if ((sequence === 'M' || sequence === 'm') && /^\d+;\d+;\d+$/.test(pending)) {
      const params = pending;
      stop();
      emit(params, sequence);
      return true;
    }
    stop();
    return false;
  };
  decode.reset = stop;
  return decode;
}

// User turns sit on a full-width dark grey band; \x1b[K paints the last column too.
function band(text, width) {
  if (!theme.level) return text;
  const bg = theme.level >= 3 ? '\x1b[48;2;48;48;48m' : '\x1b[48;5;236m';
  return `${bg}${color.text(padTo(text, width - 1))}\x1b[K\x1b[49m`;
}

// One renderer owns the screen. Console output is buffered, never allowed to
// move the cursor into the composer. readline only owns the editing state.
export function createViewport(rl, status, suggestions, { readClipboard = systemClipboard, mouse = process.env.HUB_MOUSE } = {}) {
  const mode = mouseMode(mouse);
  const out = rl.output;
  const originalWrite = out.write;
  const write = (text) => originalWrite.call(out, text);
  const originalRefresh = rl._refreshLine;
  let readlineKeypress;
  let combinedKeypress;
  const stderrWrite = process.stderr.write;
  const spinner = process.env.HUB_NO_SPINNER;
  process.env.HUB_NO_SPINNER = '1';
  let transcript = '';
  let editing = false;
  let suspended = false;
  let closed = false;
  let cached = [];
  let scheduled = false;
  let scroll = 0;
  let handlingEditorKey = false;
  let wrappedVersion;
  let wrappedWidth;
  let wrappedLines = [];
  let palette = [];
  let selected = -1;
  let query = '';
  let sessionCursor = -1;
  // userSpans: { start, end, time, prefixed } offsets of user turns, so wrapped lines keep
  // their band. answerMarks: offset of an answer's first line -> { time, strip }.
  let userSpans = [];
  let answerMarks = new Map();
  let version = 0;
  let turn = null;
  let pasting = false;
  let pasteBuffer = '';
  let pasteTimer;
  let clipboardBusy = false;
  // Clickable rows of the last frame, and whether the terminal is currently reporting clicks.
  let hits = [];
  let mouseOn = false;
  const decodeMouse = createMouseDecoder((event) => onMouse(event));
  const exitMouse = () => { try { write(MOUSE_OFF); } catch { /* the terminal is already gone */ } };
  // Returns the escape sequence to send when the wanted state differs from the current one.
  function trackMouse(wanted) {
    if (wanted === mouseOn) return '';
    mouseOn = wanted;
    if (wanted) process.once('exit', exitMouse);
    else process.off('exit', exitMouse);
    return wanted ? MOUSE_ON : MOUSE_OFF;
  }
  const clean = (value) => stripVTControlCharacters(String(value || '')).replace(/\r/g, '');
  const oneLine = (value) => clean(value).replace(/\n/g, ' ');
  // Removes [index, index + length) from the transcript and moves the marks after it.
  function cut(index, length) {
    transcript = transcript.slice(0, index) + transcript.slice(index + length);
    const move = (offset) => (offset >= index + length ? offset - length : offset);
    for (const span of userSpans) Object.assign(span, { start: move(span.start), end: move(span.end) });
    userSpans = userSpans.filter((span) => span.end > span.start);
    answerMarks = new Map([...answerMarks].filter(([offset]) => offset < index || offset >= index + length).map(([offset, mark]) => [move(offset), mark]));
    version++;
  }
  // user: a span with that time when it is a typed question, undefined for printed output to inspect.
  function append(text, user) {
    const base = transcript.length;
    transcript += text;
    version++;
    if (user) userSpans.push(Object.assign(user, { start: base, end: transcript.length }));
    else if (user === undefined) markReplayed(text, base);
    const extra = transcript.length - 200000;
    if (extra > 0) cut(0, extra);
  }
  // A replayed session prints one marker per message; a message runs until the next marker.
  function markReplayed(text, base) {
    if (!/^(?:❯|● \d{2}:\d{2} · )/m.test(text)) return;
    let open = null;
    let offset = 0;
    for (const line of text.split('\n')) {
      const lineStart = offset > 0 || base === 0 || transcript[base - 1] === '\n';
      if (lineStart && MARKER.test(line)) {
        if (open) userSpans.push({ ...open, end: base + offset });
        const time = line.match(TIMED)?.[1] || '';
        open = line.startsWith('❯') ? { start: base + offset, time, prefixed: Boolean(time) } : null;
        if (line.startsWith('● ')) answerMarks.set(base + offset, { time, strip: true });
      }
      offset += line.length + 1;
    }
    if (open) userSpans.push({ ...open, end: base + text.length });
  }
  // chatPrint cuts lines at the screen width; they are joined back so they can wrap inside the margins.
  // A line clipped with "…" (the banner) was not cut and stays as it is.
  function unwrapPrinted(text) {
    if (!text.includes('\n')) return text;
    const limit = (out.columns || 80) - 1;
    const lines = text.split('\n');
    return lines.reduce((joined, line, i) => {
      if (i === 0) return line;
      const previous = lines[i - 1];
      return joined + (line && !previous.endsWith('…') && vlen(previous) === limit ? '' : '\n') + line;
    }, '');
  }
  // When a turn ends, date its answer and show how long it took.
  function finishTurn() {
    const s = status();
    const added = (s.messages || []).slice(turn.before);
    const after = turn.after;
    const span = turn.span;
    turn = null;
    const question = added.find((m) => m.role === 'user');
    if (question && clockOf(question.at)) span.time = clockOf(question.at);
    const answer = added.findLast((m) => m.role === 'assistant' && m.content);
    if (!answer) { version++; return; }
    let offset = after;
    for (const line of transcript.slice(after).split('\n')) {
      if (line.trim() && !NOTICE.test(line) && !TOOL_LINE.test(line) && !line.startsWith('Fichiers ajoutés')) break;
      offset += line.length + 1;
    }
    if (offset < transcript.length && clockOf(answer.at)) answerMarks.set(offset, { time: clockOf(answer.at) });
    if (!Number.isFinite(answer.ms)) { version++; return; }
    const printed = `  ${answer.model} · ${fmtMs(answer.ms)}`;
    const index = transcript.lastIndexOf(printed);
    if (index >= after) cut(index, printed.length);
    append(`${transcript.endsWith('\n') ? '' : '\n'}${workLabel(answer.ms)}\n`, false);
  }
  function updatePalette() {
    const current = rl.line;
    if (!/^[/@]\S*$/.test(current)) {
      palette = [];
      selected = -1;
      query = current;
      return;
    }
    if (current !== query) selected = -1;
    query = current;
    palette = suggestions(current, 512) || [];
    if (selected < 0 && palette.length) selected = 0;
    selected = palette.length ? Math.max(0, Math.min(selected, palette.length - 1)) : -1;
  }
  function acceptSuggestion(submit) {
    const item = palette[selected];
    if (!item) return false;
    const name = item[0];
    const needsArgument = /^\/(?:cd|rename|run|ask|login|logout|agent|use|find)$/.test(name);
    const value = name.startsWith('@') || needsArgument ? `${name} ` : name;
    rl.line = value;
    rl.cursor = value.length;
    palette = [];
    selected = -1;
    if (submit && !value.endsWith(' ')) {
      readlineKeypress('\r', { name: 'return', sequence: '\r' });
      return true;
    }
    draw();
    return true;
  }

  // Pasted text goes into the line as one block: a newline in it is part of the text, never a submit.
  function insertPasted(raw) {
    const text = stripVTControlCharacters(String(raw || '').replace(/\r\n?/g, '\n').replace(/\t/g, '  '))
      .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '').replace(/\n+$/, '').slice(0, PASTE_LIMIT);
    if (!text || closed || suspended || sessionCursor >= 0) return;
    rl.line = rl.line.slice(0, rl.cursor) + text + rl.line.slice(rl.cursor);
    rl.cursor += text.length;
    if (editing) updatePalette();
    draw();
  }
  function startPaste() {
    pasting = true;
    pasteBuffer = '';
    armPasteTimer();
  }
  function endPaste() {
    clearTimeout(pasteTimer);
    if (!pasting) return;
    pasting = false;
    const text = pasteBuffer;
    pasteBuffer = '';
    insertPasted(text);
  }
  // A lost end marker must not swallow the keyboard for good.
  function armPasteTimer() {
    clearTimeout(pasteTimer);
    pasteTimer = setTimeout(endPaste, 1000);
    pasteTimer.unref();
  }
  function rawPaste(text) {
    for (const part of text.split(/(\x1b\[20[01]~)/)) {
      if (part === PASTE_START) startPaste();
      else if (part === PASTE_END) endPaste();
      else if (part && pasting) pasteBuffer += part;
      else if (part) insertPasted(part);
    }
  }
  async function pasteClipboard() {
    if (clipboardBusy) return;
    clipboardBusy = true;
    try {
      const text = await readClipboard();
      if (text) insertPasted(text);
    } catch { /* clipboard unavailable: nothing to paste */ } finally { clipboardBusy = false; }
  }
  // readline mangles a line holding newlines when it submits it (it rewrites them for its REPL history),
  // so a multi-line composer is submitted here, with a one-line history entry.
  function submitMultiline() {
    const line = rl.line;
    const entry = line.replace(/\s*\n\s*/g, ' ').trim();
    if (entry && rl.history && rl.history[0] !== entry) rl.history.unshift(entry);
    rl.line = '';
    rl.cursor = 0;
    rl.emit('line', line);
  }
  // Returns true when the key belongs to a paste and must not reach readline.
  function onPasteKey(text, key) {
    const sequence = key.sequence ?? text ?? '';
    if (key.name === 'paste-start' || sequence === PASTE_START) { startPaste(); return true; }
    if (key.name === 'paste-end' || sequence === PASTE_END) { endPaste(); return true; }
    if (typeof sequence === 'string' && (sequence.includes(PASTE_START) || sequence.includes(PASTE_END))) { rawPaste(sequence); return true; }
    if (pasting) {
      pasteBuffer += sequence;
      armPasteTimer();
      return true;
    }
    if ((key.ctrl && key.name === 'v') || text === '\x16') {
      if (sessionCursor < 0) pasteClipboard();
      return true;
    }
    return false;
  }

  function schedule() {
    if (scheduled || closed || suspended) return;
    scheduled = true;
    setImmediate(() => { scheduled = false; draw(); });
  }
  function capture(chunk, encoding, callback) {
    if (!handlingEditorKey) {
      append(unwrapPrinted(clean(Buffer.isBuffer(chunk) ? chunk.toString(typeof encoding === 'string' ? encoding : 'utf8') : chunk)));
      scroll = 0;
      schedule();
    }
    const done = typeof encoding === 'function' ? encoding : callback;
    if (done) queueMicrotask(done);
    return true;
  }
  // Messages as Grok shows them: a grey block per question, answers and notices indented
  // under it, the time on the right, one blank row between blocks.
  function layoutMessages(width) {
    const full = width - 1;
    const indent = full >= 24 ? 2 : 0;
    const pad = ' '.repeat(indent);
    const room = Math.max(1, full - 2 * indent);
    const reserveFor = (time) => (time && room - 8 >= 16 ? 8 : 0);
    const timed = (text, time, reserve) => pad + (reserve && time ? `${padTo(text, room - reserve)}   ${time}` : text);
    const rows = [];
    const gap = () => { if (rows.length && rows.at(-1).kind !== 'gap') rows.push({ text: '', kind: 'gap' }); };
    let block = null;
    let blankPending = false;
    let offset = 0;
    let span = 0;
    for (const line of transcript.trimEnd().split('\n')) {
      const start = offset;
      offset += line.length + 1;
      while (span < userSpans.length && userSpans[span].end <= start) span++;
      const user = span < userSpans.length && userSpans[span].start <= start ? userSpans[span] : null;
      if (user) {
        if (block?.span !== user) {
          if (block?.kind === 'user') rows.push({ text: '', kind: 'band' });
          gap();
          rows.push({ text: '', kind: 'band' });
          block = { kind: 'user', span: user, reserve: reserveFor(user.time) };
        }
        const first = start === user.start;
        const content = first ? line.replace(user.prefixed ? TIMED : /^❯(?: |$)/, '') : line;
        wrapWords(content, Math.max(1, room - block.reserve - 2)).forEach((part, i) =>
          rows.push({ text: timed(`${first && !i ? '>' : ' '} ${part}`, first && !i ? user.time : '', block.reserve), kind: 'band' }));
        continue;
      }
      if (block?.kind === 'user') {
        rows.push({ text: '', kind: 'band' });
        block = null;
      }
      if (!line.trim()) {
        blankPending = block?.kind === 'text';
        continue;
      }
      if (NOTICE.test(line) || WORK.test(line)) {
        const notice = NOTICE.test(line);
        gap();
        const text = notice ? `${theme.ascii ? '*' : '◆'} ${line.replace(NOTICE, '')}` : line;
        wrapWords(text, Math.max(1, room - (notice ? 2 : 0))).forEach((part, i) => rows.push({ text: `${pad}${i && notice ? '  ' : ''}${part}`, kind: 'muted' }));
        block = { kind: 'notice' };
        blankPending = false;
        continue;
      }
      const mark = answerMarks.get(start);
      if (block?.kind !== 'text' || mark) {
        gap();
        block = { kind: 'text', reserve: reserveFor(mark?.time) };
      } else if (blankPending) rows.push({ text: '', kind: 'gap' });
      blankPending = false;
      const text = mark?.strip ? line.replace(/^● (?:\d{2}:\d{2} · )?/, '') : line;
      // Rules and lines already cut to the screen width are clipped, not split.
      if (/^─{3}/.test(text) || (!block.reserve && vlen(text) > room && vlen(text) <= full)) {
        rows.push({ text: pad + (vlen(text) <= room ? text : `${wrap(text, Math.max(1, room - 1))[0]}…`), kind: 'plain' });
        continue;
      }
      wrapWords(text, Math.max(1, room - block.reserve)).forEach((part, i) =>
        rows.push({ text: timed(part, mark && !i ? mark.time : '', block.reserve), kind: 'plain' }));
    }
    if (block?.kind === 'user') rows.push({ text: '', kind: 'band' });
    return rows;
  }
  // Left text, right-aligned counter; the counter is dropped before the left side loses half its room.
  function spread(left, right, width, paintLeft, paintRight = color.muted) {
    const room = width - 1;
    const rightWidth = right ? vlen(right) : 0;
    if (!right || rightWidth + 2 > room - Math.min(vlen(left), Math.floor(room / 2))) return paintLeft(clip(left, room));
    const shown = clip(left, room - rightWidth - 2);
    return paintLeft(shown) + ' '.repeat(room - vlen(shown) - rightWidth) + paintRight(right);
  }
  function draw() {
    if (closed || suspended) return;
    const width = Math.max(4, out.columns || 80);
    const height = Math.max(4, out.rows || 24);
    const ruler = glyph().h.repeat(width - 1);
    const s = status();
    const sessions = s.sessions || [];
    sessionCursor = Math.min(sessionCursor, sessions.length - 1);
    const choosing = sessionCursor >= 0;
    const menuOpen = editing && !choosing && palette.length > 0;
    const model = oneLine(s.model);
    // The context gauge has its own slot, so the usage line does not repeat it.
    const reported = oneLine(s.usage || 'API : non communiqué');
    const usage = s.context ? reported.replace(/ · contexte ~[^·]*tok\b/, '') : reported;
    const context = `◌ ${oneLine(s.context || 'Contexte : limite non communiquée').replace(' tokens utilisés', ' tok').replace('maximum : ', 'max ')}`;
    const fits = (...parts) => parts.reduce((n, part) => n + vlen(part) + 3, -3) + 2 <= width - 1;
    const statusLines = fits(model, usage, context) ? [spread(model, `${usage} · ${context}`, width, color.text)]
      : fits(model, context) ? [spread(model, context, width, color.text), color.muted(clip(usage, width - 1))]
      : fits(usage, context) ? [color.text(clip(model, width - 1)), spread(usage, context, width, color.muted)]
      : [color.text(clip(model, width - 1)), color.muted(clip(context, width - 1)), color.muted(clip(usage, width - 1))];

    // Header, usage, composer and mode always stay. The conversation keeps a third
    // of the screen; the session list only takes it over while F2 is open.
    let spare = height - 4 - (height <= 4 ? 0 : choosing ? 1 : Math.max(1, Math.floor((height - 4) / 3)));
    const take = (wanted) => { const n = Math.max(0, Math.min(wanted, spare)); spare -= n; return n; };
    const listed = choosing || sessions.length > 1 ? Math.min(3, sessions.length) : 0;
    let sessionRows = choosing ? take(listed) : 0;
    const ruleAbove = take(1);
    const ruleBelow = take(1);
    const usageRows = take(statusLines.length - 1);
    // A single row would only repeat the header, so the list needs room for two.
    if (!choosing && Math.min(listed, spare - 1) >= 2) sessionRows = take(Math.min(listed, spare - 1));
    const gapRows = take(1);
    const bodyRows = height - 4 - sessionRows - ruleAbove - ruleBelow - usageRows - gapRows;

    if (wrappedVersion !== version || wrappedWidth !== width) {
      wrappedLines = layoutMessages(width);
      wrappedWidth = width;
      wrappedVersion = version;
    }
    const all = wrappedLines;
    scroll = Math.min(scroll, Math.max(0, all.length - bodyRows));
    const end = Math.max(0, all.length - scroll);
    const body = all.slice(Math.max(0, end - bodyRows), end)
      .map((row) => (row.kind === 'band' ? band(row.text, width) : row.kind === 'muted' ? color.muted(row.text) : row.text));
    while (body.length < bodyRows) body.push('');

    const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
    const counters = [s.messages ? plural(s.messages.length, 'message') : '', sessions.length ? plural(sessions.length, 'session') : ''].filter(Boolean).join(' · ');
    const rows = [spread(`■ ${oneLine(path.basename(s.dir || '') || s.dir)} / ${oneLine(s.title || 'Nouvelle conversation')}`, counters, width, color.bold)];
    const activeIndex = sessions.findIndex((item) => item.dir === s.activeDir);
    const focus = choosing ? sessionCursor : Math.max(0, activeIndex);
    const first = Math.max(0, Math.min(focus - sessionRows + 1, sessions.length - sessionRows));
    hits = [];
    const clickable = mode !== 'off' && editing;
    const shownSessions = sessions.slice(first, first + sessionRows);
    if (clickable && (choosing || (mode === 'always' && !menuOpen))) {
      shownSessions.forEach((_, i) => hits.push({ row: rows.length + i + 1, kind: 'session', index: first + i }));
    }
    rows.push(...shownSessions.map((item, i) => {
      const active = item.dir === s.activeDir;
      const label = width > 4 ? `  ${clip(`${active ? glyph().dot : '○'} ${oneLine(item.title)}`, width - 3)}` : clip(oneLine(item.title), width - 1);
      if (first + i === sessionCursor) return `\x1b[7m${label.padEnd(width - 1)}\x1b[27m`;
      return active ? color.accent(label) : color.muted(label);
    }));
    if (gapRows) rows.push(sessionRows ? color.border(ruler) : '');

    // The line under the composer shows the mode, or the keys of whatever is open.
    let hint = `${theme.ascii ? '>>' : '»'} ${oneLine(s.permission)} (Shift+Tab pour changer)`;
    let position = 'F2 sessions · / commandes';
    if (scroll) {
      hint = `Historique · ${scroll} lignes plus haut · Pg↓ revenir`;
      position = '';
    }
    if (choosing) {
      hint = `↑↓ ${clickable ? 'ou clic' : 'choisir'} · Entrée ouvrir · Échap revenir`;
      position = `${sessionCursor + 1}/${sessions.length}`;
    }
    if (menuOpen) {
      const count = Math.min(8, palette.length, bodyRows);
      const top = Math.max(0, Math.min(selected - count + 1, palette.length - count));
      const menu = palette.slice(top, top + count).map(([name, description], i) => {
        const current = i + top === selected;
        const head = `${current ? '>' : ' '} ${oneLine(name)}`.padEnd(21);
        const room = width - 1 - vlen(head);
        const shown = room > 1 ? head : clip(head, width - 1);
        const detail = room > 1 ? clip(oneLine(description), room) : '';
        if (current) return `\x1b[7m${(shown + detail).padEnd(width - 1)}\x1b[27m`;
        return color.text(shown) + color.muted(detail);
      });
      if (clickable) menu.forEach((_, i) => hits.push({ row: rows.length + body.length - count + i + 1, kind: 'command', index: top + i }));
      body.splice(body.length - count, count, ...menu);
      hint = `↑↓ ${clickable ? 'ou clic' : 'choisir'} · taper pour filtrer · Entrée valider · Échap fermer`;
      position = `${selected + 1}/${palette.length}`;
    }
    rows.push(...body);
    rows.push(...statusLines.slice(0, 1 + usageRows));
    if (ruleAbove) rows.push(color.border(ruler));
    let cursor = 3;
    if (editing) {
      const lines = rl.line.split('\n').length;
      const badge = lines > 1 ? `[${lines} lignes]` : '';
      const tag = badge && width - 4 - vlen(badge) >= 12 ? badge : '';
      if (badge && !tag && !scroll && !choosing && !menuOpen) position = `${lines} lignes`;
      const room = width - 3 - (tag ? vlen(tag) + 1 : 0);
      const flat = (text) => clean(text).replace(/\n/g, theme.ascii ? ' | ' : ' ↵ ');
      const left = tailToWidth(flat(rl.line.slice(0, rl.cursor)), room - 1);
      const shown = wrap(left + flat(rl.line.slice(rl.cursor)), room)[0];
      rows.push(`${color.accent(glyph().prompt)} ${tag ? `${padTo(shown, room)} ${color.muted(tag)}` : shown}`);
      cursor = Math.min(room + 2, 3 + vlen(left));
    } else if (turn) {
      const elapsed = Math.max(0, Date.now() - turn.started);
      const mark = spinnerFrame(elapsed, { animate: !spinner });
      const label = s.streaming ? 'Rédaction…' : 'Réflexion…';
      rows.push(spread(`${mark} ${label} · ${Math.floor(elapsed / 1000)} s`,
        'Échap pour interrompre', width, color.accent));
    } else rows.push(color.muted(clip('En cours… Échap pour interrompre', width - 1)));
    const inputRow = rows.length;
    if (ruleBelow) rows.push(color.border(ruler));
    rows.push(spread(hint, position, width, color.muted));
    let frame = `\x1b[?2026h\x1b[?25l${trackMouse(hits.length > 0)}`;
    rows.forEach((line, i) => {
      if (cached[i] !== line) frame += `\x1b[${i + 1};1H\x1b[2K${line}`;
    });
    cached = rows;
    frame += `\x1b[${inputRow};${cursor}H${editing ? '\x1b[?25h' : ''}\x1b[?2026l`;
    write(frame);
  }
  function resize() { cached = []; draw(); }
  function suspend() {
    suspended = true;
    rl._refreshLine = originalRefresh;
    out.write = originalWrite;
    if (process.stderr.isTTY) process.stderr.write = stderrWrite;
    pasting = false;
    clearTimeout(pasteTimer);
    hits = [];
    mouseOn = false;
    process.off('exit', exitMouse);
    write(`\x1b[?2004l${MOUSE_OFF}\x1b[r\x1b[?25h\x1b[?1049l`);
  }
  function resume() {
    suspended = false;
    rl._refreshLine = draw;
    out.write = capture;
    if (process.stderr.isTTY) process.stderr.write = capture;
    write('\x1b[?1049h\x1b[2J\x1b[?2004h');
    cached = [];
    draw();
  }
  function onLine(line) {
    editing = false;
    palette = [];
    selected = -1;
    if (line.trim()) {
      const span = { time: clockOf(new Date()) };
      append(`❯ ${clean(line)}\n`, span);
      turn = { span, after: transcript.length, before: (status().messages || []).length, started: Date.now() };
    }
    scroll = 0;
    draw();
  }
  function onKey(_text, key = {}) {
    if (sessionCursor >= 0 || key.name === 'f2') {
      const s = status();
      const sessions = s.sessions || [];
      if (!sessions.length) { sessionCursor = -1; draw(); return false; }
      if (key.name === 'f2') sessionCursor = sessionCursor >= 0 ? -1 : 0;
      else if (key.name === 'escape') sessionCursor = -1;
      else if (key.name === 'up') sessionCursor = Math.max(0, sessionCursor - 1);
      else if (key.name === 'down') sessionCursor = Math.min(sessions.length - 1, sessionCursor + 1);
      else if (key.name === 'return') {
        const item = sessions[sessionCursor];
        sessionCursor = -1;
        if (item) s.openRecent(item.dir);
      } else if (key.ctrl && key.name === 'c') { sessionCursor = -1; }
      draw();
      return true;
    }
    if (editing && palette.length) {
      if (key.name === 'escape' && palette.length) {
        palette = [];
        selected = -1;
        draw();
        return true;
      }
      if ((key.name === 'up' || key.name === 'down') && palette.length) {
        selected = (selected + (key.name === 'down' ? 1 : -1) + palette.length) % palette.length;
        draw();
        return true;
      }
      if ((key.name === 'tab' || key.name === 'return') && palette.length) {
        if (selected < 0) selected = 0;
        return acceptSuggestion(key.name === 'return');
      }
    }
    if (key.name === 'pageup') scroll += Math.max(1, (out.rows || 24) - 8);
    else if (key.name === 'pagedown') scroll = Math.max(0, scroll - Math.max(1, (out.rows || 24) - 8));
    else return;
    draw();
    return true;
  }
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    out.off('resize', resize);
    rl.input.off('keypress', onKey);
    if (combinedKeypress) rl.input.off('keypress', combinedKeypress);
    rl._refreshLine = originalRefresh;
    rl.close = originalClose;
    out.write = originalWrite;
    if (process.stderr.isTTY) process.stderr.write = stderrWrite;
    if (spinner === undefined) delete process.env.HUB_NO_SPINNER;
    else process.env.HUB_NO_SPINNER = spinner;
    clearTimeout(pasteTimer);
    hits = [];
    mouseOn = false;
    process.off('exit', exitMouse);
    write(`\x1b[?2004l${MOUSE_OFF}\x1b[r\x1b[?25h\x1b[?1049l`);
  }
  // A left click on a listed row does what Enter does on it. Anything else is ignored.
  function onMouse(event) {
    if (!mouseOn || closed || suspended || !editing || pasting) return;
    if (!event.press || event.button !== 0 || event.modified) return;
    const hit = hits.find((item) => item.row === event.y);
    if (!hit) return;
    if (hit.kind === 'session') {
      const s = status();
      const item = (s.sessions || [])[hit.index];
      if (!item) return;
      sessionCursor = -1;
      s.openRecent?.(item.dir);
      draw();
    } else if (palette[hit.index]) {
      selected = hit.index;
      acceptSuggestion(true);
    }
  }
  resume();
  readlineKeypress = rl.input.listeners('keypress').at(-1);
  combinedKeypress = (text, key = {}) => {
    if (!suspended && !pasting && decodeMouse(text, key)) return;
    if (!suspended && onPasteKey(text, key)) return;
    if (!suspended && editing && !key.shift && onKey(text, key)) return;
    if (!suspended && editing && (key.name === 'return' || key.name === 'enter') && rl.line.includes('\n')) {
      submitMultiline();
      return;
    }
    handlingEditorKey = true;
    try { readlineKeypress?.(text, key); }
    finally { handlingEditorKey = false; }
    if (!suspended && editing) { updatePalette(); draw(); }
  };
  if (readlineKeypress) {
    rl.input.off('keypress', readlineKeypress);
    rl.input.prependListener('keypress', combinedKeypress);
  }
  out.on('resize', resize);
  rl.on('line', onLine);
  rl.once('close', close);
  const timer = setInterval(() => { if (!editing && turn) draw(); }, SPINNER_INTERVAL);
  timer.unref();
  // readline normally restores cooked input before emitting "close". On
  // Windows that must happen after leaving the alternate screen, or it can
  // invalidate the parent PowerShell's console output.
  const originalClose = rl.close;
  rl.close = function () {
    close();
    return originalClose.call(this);
  };
  const prompt = () => {
    if (closed) return;
    // Secondary UIs can pause the shared stream without updating readline's
    // paused flag. A visible composer must own an active input handle.
    rl.resume();
    rl.input.resume();
    if (turn) finishTurn();
    editing = true;
    updatePalette();
    draw();
  };
  prompt.suspend = suspend;
  prompt.resume = resume;
  prompt.reset = (text) => {
    sessionCursor = -1;
    const s = status();
    transcript = '';
    userSpans = [];
    answerMarks = new Map();
    turn = null;
    append(clean(text === undefined ? replaySession({ messages: s.messages || [] }) : text) + '\n');
    scroll = 0;
    cached = [];
    draw();
  };
  return prompt;
}
