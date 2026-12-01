import { color, theme } from './theme.js';
import { clip, cols } from './layout.js';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const ASCII_FRAMES = ['|', '/', '-', '\\'];
const VERBS = ['Réflexion', 'Analyse', 'Recherche', 'Rédaction', 'Assemblage'];

let cursorHidden = false;
process.on('exit', () => {
  if (cursorHidden) process.stderr.write('\x1b[?25h');
});

// Indicateur d'attente sur la sortie d'erreur (n'abîme pas ce qu'on redirige vers un fichier)
export function startSpinner(label, { interruptible = false } = {}) {
  if (!process.stderr.isTTY || process.env.HUB_NO_SPINNER) return { stop() {}, update() {} };
  const frames = theme.ascii ? ASCII_FRAMES : FRAMES;
  const t0 = Date.now();
  let i = 0;
  let text = label;
  process.stderr.write('\x1b[?25l');
  cursorHidden = true;
  const draw = () => {
    const s = Math.floor((Date.now() - t0) / 1000);
    const verb = text || VERBS[Math.floor(s / 3) % VERBS.length];
    const hint = interruptible ? ' · esc pour interrompre' : '';
    process.stderr.write('\r\x1b[2K' + color.muted(clip(`${frames[i++ % frames.length]} ${verb} · ${s} s${hint}`, cols())));
  };
  draw();
  const timer = setInterval(draw, 90);
  let stopped = false;
  return {
    update(t) {
      text = t;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      process.stderr.write('\r\x1b[2K\x1b[?25h');
      cursorHidden = false;
    },
  };
}
