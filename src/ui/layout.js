import { color, theme } from './theme.js';

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const segments = new Intl.Segmenter('fr', { granularity: 'grapheme' });
function cells(s) {
  if (/^\p{Mark}+$/u.test(s)) return 0;
  return /[\p{Emoji_Presentation}\uFE0F\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFF01-\uFF60\u{20000}-\u{3FFFD}]/u.test(s) ? 2 : 1;
}
export function vlen(s) {
  let n = 0;
  for (const { segment } of segments.segment(String(s).replace(ANSI, ''))) n += cells(segment);
  return n;
}

export const cols = () => process.stdout.columns || 80;

export function glyph() {
  return theme.ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', dot: '*', prompt: '>', branch: '|_', bullet: '-', quote: '|', spark: '*' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', dot: '●', prompt: '>', branch: '⎿', bullet: '•', quote: '▎', spark: '✻' };
}

export const padTo = (s, n) => s + ' '.repeat(Math.max(0, n - vlen(s)));

// Ligne horizontale, avec un libellé facultatif : ──── codex/default ─────────
export function rule(label = '', { width = cols(), paint = color.border, labelPaint = color.accent } = {}) {
  const g = glyph();
  if (!label) return paint(g.h.repeat(width));
  const left = g.h.repeat(3);
  label = clip(label, width - 5);
  const rest = Math.max(0, width - vlen(label) - 5);
  return paint(left) + ' ' + labelPaint(label) + ' ' + paint(g.h.repeat(rest));
}

// Encadré aux coins arrondis, avec un titre dans la bordure du haut
export function box(lines, { title = '', width = cols(), paint = color.accent, pad = 1 } = {}) {
  const g = glyph();
  const inner = width - 2;
  const top = title ? paint(g.h + ' ') + color.bold(color.text(title)) + paint(' ' + g.h.repeat(Math.max(1, inner - vlen(title) - 3))) : paint(g.h.repeat(inner));
  const out = [paint(g.tl) + top + paint(g.tr)];
  for (const l of lines.flatMap(line => wrapWords(line, inner - 2 * pad))) {
    const content = ' '.repeat(pad) + l;
    out.push(paint(g.v) + padTo(content, inner) + paint(g.v));
  }
  out.push(paint(g.bl) + paint(g.h.repeat(inner)) + paint(g.br));
  return out.join('\n');
}

// Retour à la ligne qui garde la couleur, pour les textes longs dans un encadré
export function wrap(text, width) {
  const lines = [''];
  let used = 0;
  for (const part of String(text).replace(/\t/g, '    ').split(/(\x1b\[[\d;]*m)/)) {
    if (part.startsWith('\x1b[')) {
      lines[lines.length - 1] += part;
      continue;
    }
    for (const { segment } of segments.segment(part)) {
      const n = cells(segment);
      if (segment === '\n' || (used && used + n > width)) {
        lines.push('');
        used = 0;
      }
      if (segment !== '\n') {
        lines[lines.length - 1] += segment;
        used += n;
      }
    }
  }
  return lines;
}

export function clip(text, width) {
  const plain = String(text).replace(ANSI, '').replace(/\s+/g, ' ');
  if (vlen(plain) <= width) return plain;
  return width > 1 ? wrap(plain, width - 1)[0] + '…' : '…';
}

export function tailToWidth(text, width) {
  const parts = Array.from(segments.segment(text), ({ segment }) => segment);
  let used = 0;
  let start = parts.length;
  while (start && used + cells(parts[start - 1]) <= width) used += cells(parts[--start]);
  return parts.slice(start).join('');
}

// Garde les mots entiers dans le texte ; les chemins et les URL peuvent se couper.
export function wrapWords(text, width) {
  return String(text).split(/\r?\n/).flatMap(paragraph => {
    if (vlen(paragraph) <= width) return [paragraph];
    const lines = [];
    let line = '';
    for (const word of paragraph.split(/ +/)) {
      if (line && vlen(line) + 1 + vlen(word) > width) {
        lines.push(line);
        line = '';
      }
      const parts = wrap(line ? line + ' ' + word : word, width);
      line = parts.pop();
      lines.push(...parts);
    }
    return [...lines, line];
  });
}
