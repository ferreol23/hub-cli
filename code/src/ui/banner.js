import { color, gradient, theme } from './theme.js';
import { box, glyph, cols } from './layout.js';

// Logo en blocs, 3 lignes, dégradé de gauche à droite
const LOGO = ['█ █ █ █ ██▄', '███ █ █ ███', '█ █ ███ ██▀'];
const LOGO_ASCII = ['H H U U BB ', 'HHH U U BBB', 'H H UUU BB '];

export function banner({ version, model, cwd, name = 'Ferreol', hint = '/aide pour les commandes' } = {}) {
  const logo = theme.ascii ? LOGO_ASCII : LOGO;
  const info = [
    color.bold(color.text(`Bienvenue ${name}`)),
    `${color.muted('modèle  ')}${color.accent(model || '—')}`,
    `${color.muted('dossier ')}${color.text(shorten(cwd || process.cwd(), Math.max(20, cols() - 34)))}`,
  ];
  const lines = ['', ...logo.map((row, i) => '  ' + gradient(row, 'accent', 'accent2') + '    ' + info[i]), '', '  ' + color.muted(hint), ''];
  return box(lines, { title: `${glyph().spark} hub-cli v${version}`, paint: color.accent });
}

function shorten(p, max) {
  return p.length <= max ? p : '…' + p.slice(p.length - max + 1);
}
