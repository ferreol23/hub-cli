import { color, theme, gradient } from './theme.js';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const ASCII_FRAMES = ['|', '/', '-', '\\'];
const VERBS = ['Réflexion', 'Analyse', 'Recherche', 'Rédaction', 'Assemblage'];

let cursorHidden = false;
process.on('exit', () => {
  if (cursorHidden) process.stderr.write('\x1b[?25h');
});

// Indicateur d'attente sur la sortie d'erreur (n'abîme pas ce qu'on redirige vers un fichier)
export function startSpinner(label) {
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
    process.stderr.write(`\r\x1b[2K  ${color.accent(frames[i++ % frames.length])} ${gradient(verb + '…')} ${color.muted(`(${s} s)`)}`);
  };
  draw();
  const timer = setInterval(draw, 90);
  return {
    update(t) {
      text = t;
    },
    stop() {
      clearInterval(timer);
      process.stderr.write('\r\x1b[2K\x1b[?25h');
      cursorHidden = false;
    },
  };
}
