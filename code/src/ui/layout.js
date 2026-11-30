import { color, theme } from './theme.js';

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const vlen = (s) => [...String(s).replace(ANSI, '')].length;

export const cols = () => Math.max(40, Math.min(process.stdout.columns || 80, 110));

export function glyph() {
  return theme.ascii
    ? { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', dot: '*', prompt: '>', branch: '|_', bullet: '-', quote: '|', spark: '*' }
    : { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│', dot: '●', prompt: '❯', branch: '⎿', bullet: '•', quote: '▎', spark: '✻' };
}

export const padTo = (s, n) => s + ' '.repeat(Math.max(0, n - vlen(s)));

// Ligne horizontale, avec un libellé facultatif : ──── codex/default ─────────
export function rule(label = '', { width = cols(), paint = color.muted, labelPaint = color.accent } = {}) {
  const g = glyph();
  if (!label) return paint(g.h.repeat(width));
  const left = g.h.repeat(3);
  const rest = Math.max(3, width - vlen(label) - 5);
  return paint(left) + ' ' + labelPaint(label) + ' ' + paint(g.h.repeat(rest));
}

// Encadré aux coins arrondis, avec un titre dans la bordure du haut
export function box(lines, { title = '', width = cols(), paint = color.accent, pad = 1 } = {}) {
  const g = glyph();
  const inner = width - 2;
  const top = title ? paint(g.h + ' ') + color.bold(color.text(title)) + paint(' ' + g.h.repeat(Math.max(1, inner - vlen(title) - 3))) : paint(g.h.repeat(inner));
  const out = [paint(g.tl) + top + paint(g.tr)];
  for (const l of lines) {
    const content = ' '.repeat(pad) + l;
    out.push(paint(g.v) + padTo(content, inner) + paint(g.v));
  }
  out.push(paint(g.bl) + paint(g.h.repeat(inner)) + paint(g.br));
  return out.join('\n');
}

// Retour à la ligne qui garde la couleur, pour les textes longs dans un encadré
export function wrap(text, width) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (vlen(cur) + vlen(w) + 1 > width && cur) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? cur + ' ' + w : w;
  }
  if (cur) lines.push(cur);
  return lines;
}
