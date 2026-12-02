import { color, theme } from './theme.js';
import { cols, clip } from './layout.js';

export function pixelF(ascii = theme.ascii) {
  // Wide strokes compensate for the terminal's tall character cells.
  const rows = ascii
    ? ['########', '##      ', '######  ', '##      ', '##      ']
    : ['████████', '██      ', '██████  ', '██      ', '██      '];
  return rows.map((row) => color.text(row));
}

export function banner({ version, model, effort, cwd, hint } = {}) {
  const mark = theme.ascii ? ['#####', '###  ', '#    '] : ['█████', '███  ', '█    '];
  const details = [
    `HUB-CLI v${version}`,
    model && `${model}${effort ? ` · effort ${effort}` : ''}`,
    cwd,
    hint,
  ].filter(Boolean);
  const room = Math.max(1, cols() - 8);
  return Array.from({ length: Math.max(mark.length, details.length) }, (_, i) =>
    `${color.accent(mark[i] || '     ')}  ${color.text(clip(details[i] || '', room))}`).join('\n');
}
