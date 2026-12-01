import { color, theme } from './theme.js';
import { box, cols, vlen } from './layout.js';

export function pixelF(ascii = theme.ascii) {
  const faceRows = ['#####', '#....', '####.', '#....', '#....', '#....'];
  const face = new Set();
  const depth = new Set();
  faceRows.forEach((row, y) => [...row].forEach((cell, x) => {
    if (cell === '#') {
      face.add(`${x},${y}`);
      depth.add(`${x + 1},${y + 1}`);
    }
  }));
  const pixel = ascii ? '#' : '█';
  return Array.from({ length: 7 }, (_, y) =>
    Array.from({ length: 6 }, (_, x) => {
      const point = `${x},${y}`;
      if (face.has(point)) return color.text(pixel);
      if (depth.has(point)) return color.muted(pixel);
      return ' ';
    }).join(''),
  );
}

export function banner({ version, model, cwd, hint = '/ pour les commandes · @ pour un fichier · ! pour une commande shell' } = {}) {
  const mark = pixelF();
  const details = [
    color.text('HUB-CLI') + color.muted(`  v${version}`),
    ...(model ? [color.muted(model)] : []),
    ...(cwd ? [color.muted(cwd)] : []),
    color.muted(hint),
  ];
  const lines = Array.from({ length: Math.max(mark.length, details.length) }, (_, i) => `${mark[i]}  ${details[i] || ''}`);
  const width = Math.min(cols(), Math.max(36, ...lines.map((line) => vlen(line) + 4)));
  return box(lines, { title: 'workspace', width, paint: color.border });
}
