import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { clip, vlen, wrap, tailToWidth } from './layout.js';
import { color } from './theme.js';

// One renderer owns the screen. Console output is buffered, never allowed to
// move the cursor into the composer. readline only owns the editing state.
export function createViewport(rl, status, suggestions) {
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
  let wrappedText;
  let wrappedWidth;
  let wrappedLines = [];
  let palette = [];
  let selected = -1;
  let query = '';
  const clean = (value) => stripVTControlCharacters(String(value || '')).replace(/\r/g, '');
  const oneLine = (value) => clean(value).replace(/\n/g, ' ');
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

  function schedule() {
    if (scheduled || closed || suspended) return;
    scheduled = true;
    setImmediate(() => { scheduled = false; draw(); });
  }
  function capture(chunk, encoding, callback) {
    if (!handlingEditorKey) {
      transcript = (transcript + clean(Buffer.isBuffer(chunk) ? chunk.toString(typeof encoding === 'string' ? encoding : 'utf8') : chunk)).slice(-200000);
      scroll = 0;
      schedule();
    }
    const done = typeof encoding === 'function' ? encoding : callback;
    if (done) queueMicrotask(done);
    return true;
  }
  function draw() {
    if (closed || suspended) return;
    const width = Math.max(4, out.columns || 80);
    const height = Math.max(4, out.rows || 24);
    const footer = Math.min(6, height - 2);
    const bodyRows = height - footer - 1;
    const s = status();
    if (wrappedText !== transcript || wrappedWidth !== width) {
      wrappedLines = wrap(transcript.trimEnd(), width - 1);
      wrappedWidth = width;
      wrappedText = transcript;
    }
    const all = wrappedLines;
    scroll = Math.min(scroll, Math.max(0, all.length - bodyRows));
    const end = Math.max(0, all.length - scroll);
    const body = all.slice(Math.max(0, end - bodyRows), end);
    while (body.length < bodyRows) body.push('');
    const rows = [
      color.bold(clip(`▣ ${oneLine(path.basename(s.dir || '') || s.dir)} / ${oneLine(s.title || 'Nouvelle conversation')}`, width - 1)),
      ...body,
    ];
    const info = [
      '─'.repeat(width - 1),
      `${s.model} · ${s.permission}`,
      s.usage || 'API : non communiqué',
      `◌ ${s.context || 'Contexte : limite non communiquée'}`,
      scroll ? `Historique · ${scroll} lignes plus haut · Pg↓ revenir` : '/model · /effort · /skills · /sessions · Pg↑ historique',
    ];
    if (editing && palette.length) {
      const count = Math.min(8, palette.length, bodyRows);
      const top = Math.max(0, selected - count + 1);
      const menu = palette.slice(top, top + count).map(([name, description], i) => {
        const label = clip(`${i + top === selected ? '❯' : ' '} ${name.padEnd(18)} ${oneLine(description)}`, width - 1);
        return i + top === selected ? `\x1b[7m${label.padEnd(width - 1)}\x1b[27m` : label;
      });
      rows.splice(rows.length - count, count, ...menu);
      info[4] = '↑↓ choisir · taper pour filtrer · Entrée valider · Échap fermer';
    }
    rows.push(...info.slice(0, footer - 1).flatMap((line) => line.split('\n')).slice(0, footer - 1).map((line) => {
      const match = line.startsWith('›');
      return match ? color.bold(color.accent(clip(oneLine(line), width - 1))) : color.muted(clip(oneLine(line), width - 1));
    }));
    let cursor = 3;
    if (editing) {
      const before = rl.line.slice(0, rl.cursor);
      const room = width - 3;
      const left = tailToWidth(before, room - 1);
      rows.push(`${color.accent('❯')} ${wrap(oneLine(left + rl.line.slice(rl.cursor)), room)[0]}`);
      cursor = Math.min(width - 1, 3 + vlen(left));
    } else rows.push(color.muted(clip('En cours… Échap pour interrompre', width - 1)));
    let frame = '\x1b[?2026h\x1b[?25l';
    rows.forEach((line, i) => {
      if (cached[i] !== line) frame += `\x1b[${i + 1};1H\x1b[2K${line}`;
    });
    cached = rows;
    frame += `\x1b[${height};${cursor}H${editing ? '\x1b[?25h' : ''}\x1b[?2026l`;
    write(frame);
  }
  function resize() { cached = []; draw(); }
  function suspend() {
    suspended = true;
    rl._refreshLine = originalRefresh;
    out.write = originalWrite;
    if (process.stderr.isTTY) process.stderr.write = stderrWrite;
    write('\x1b[r\x1b[?25h\x1b[?1049l');
  }
  function resume() {
    suspended = false;
    rl._refreshLine = draw;
    out.write = capture;
    if (process.stderr.isTTY) process.stderr.write = capture;
    write('\x1b[?1049h\x1b[2J');
    cached = [];
    draw();
  }
  function onLine(line) {
    editing = false;
    palette = [];
    selected = -1;
    transcript += `❯ ${oneLine(line)}\n`;
    scroll = 0;
    draw();
  }
  function onKey(_text, key = {}) {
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
    closed = true;
    clearInterval(timer);
    out.off('resize', resize);
    rl.input.off('keypress', onKey);
    if (combinedKeypress) rl.input.off('keypress', combinedKeypress);
    rl._refreshLine = originalRefresh;
    out.write = originalWrite;
    if (process.stderr.isTTY) process.stderr.write = stderrWrite;
    if (spinner === undefined) delete process.env.HUB_NO_SPINNER;
    else process.env.HUB_NO_SPINNER = spinner;
    write('\x1b[r\x1b[?25h\x1b[?1049l');
  }
  resume();
  readlineKeypress = rl.input.listeners('keypress').at(-1);
  combinedKeypress = (text, key = {}) => {
    if (!suspended && editing && !key.shift && onKey(text, key)) return;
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
  const timer = setInterval(() => { if (!editing) draw(); }, 250);
  timer.unref();
  const prompt = () => { editing = true; updatePalette(); draw(); };
  prompt.suspend = suspend;
  prompt.resume = resume;
  prompt.reset = (text) => {
    const s = status();
    transcript = text === undefined ? (s.messages || []).map((m) => `${m.role === 'user' ? '❯' : '●'} ${clean(m.content)}\n`).join('') : clean(text) + '\n';
    scroll = 0;
    cached = [];
    draw();
  };
  return prompt;
}
