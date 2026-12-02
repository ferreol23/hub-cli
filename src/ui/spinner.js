import { color, theme } from './theme.js';
import { clip, cols } from './layout.js';

// A small rotating/pulsing mark, in the spirit of Claude Code.
const FRAMES = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];
const ASCII_FRAMES = ['|', '/', '-', '\\'];
export const SPINNER_INTERVAL = 100;

export function spinnerFrame(elapsed, { animate = true } = {}) {
  const frames = theme.ascii ? ASCII_FRAMES : FRAMES;
  return frames[animate ? Math.floor(Math.max(0, elapsed) / SPINNER_INTERVAL) % frames.length : 0];
}

let cursorHidden = false;
process.on('exit', () => {
  if (cursorHidden) process.stderr.write('\x1b[?25h');
});

// Indicateur d'attente sur la sortie d'erreur (n'abîme pas ce qu'on redirige vers un fichier)
export function startSpinner(label, { interruptible = false } = {}) {
  if (!process.stderr.isTTY || process.env.HUB_NO_SPINNER) return { stop() {}, update() {} };
  const t0 = Date.now();
  let text = label;
  process.stderr.write('\x1b[?25l');
  cursorHidden = true;
  const draw = () => {
    const elapsed = Date.now() - t0;
    const s = Math.floor(elapsed / 1000);
    const verb = text || 'Réflexion…';
    const hint = interruptible ? ' · esc pour interrompre' : '';
    process.stderr.write('\r\x1b[2K' + color.accent(clip(`${spinnerFrame(elapsed)} ${verb} · ${s} s${hint}`, cols())));
  };
  draw();
  const timer = setInterval(draw, SPINNER_INTERVAL);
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
