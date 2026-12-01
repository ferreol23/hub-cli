import { color, theme } from './theme.js';
import { box, cols, vlen } from './layout.js';

export function pixelF(ascii = theme.ascii) {
  // Wide strokes compensate for the terminal's tall character cells.
  const rows = ascii
    ? ['########', '##      ', '######  ', '##      ', '##      ']
    : ['████████', '██      ', '██████  ', '██      ', '██      '];
  return rows.map((row) => color.text(row));
}

export function banner({ version, model, cwd, hint = '/ pour les commandes · @ pour un fichier · ! pour une commande shell' } = {}) {
  const mark = pixelF();
  const details = [
    color.text('HUB-CLI') + color.muted(`  v${version}`),
    ...(model ? [color.muted(model)] : []),
    ...(cwd ? [color.muted(cwd)] : []),
    color.muted(hint),
  ];
  const lines = Array.from({ length: Math.max(mark.length, details.length) }, (_, i) => `${mark[i] || '        '}  ${details[i] || ''}`);
  const width = Math.min(cols(), Math.max(36, ...lines.map((line) => vlen(line) + 4)));
  return box(lines, { title: 'workspace', width, paint: color.border });
}
