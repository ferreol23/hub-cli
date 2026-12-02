import path from 'node:path';
import readline from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import { clip, cols, glyph, rule, vlen, wrap } from './layout.js';
import { color } from './theme.js';
import { createViewport } from './viewport.js';

export function toolCall(name, argument) {
  const label = clip(`${name}(${stripVTControlCharacters(String(argument))})`, cols() - 2);
  return color.accent(glyph().dot) + ' ' + color.bold(color.text(label));
}

export function toolResult(result) {
  const prefix = `  ${glyph().branch}  `;
  const width = Math.max(1, cols() - vlen(prefix));
  const lines = wrap(stripVTControlCharacters(String(result)).replace(/\r/g, '').trim() || '(vide)', width);
  const shown = lines.slice(0, 3);
  if (lines.length > 3) shown[2] = wrap(shown[2], Math.max(1, width - 3))[0] + '...';
  return shown.map((line, i) => color.muted((i ? ' '.repeat(vlen(prefix)) : prefix) + line)).join('\n');
}

// The viewport keeps the last column free, so printed lines never wrap twice.
export const chatPrint = (text) => console.log(wrap(text, Math.max(1, cols() - 1)).join('\n'));

export function chatPrompt(rl, status, suggestions) {
  if (rl.terminal && typeof rl._refreshLine === 'function') return createViewport(rl, status, suggestions);
  const output = rl.output;
  let visible = false;

  function drawFooter() {
    if (!visible || !rl.terminal) return;
    const { model, dir, permission } = status();
    const width = cols();
    const room = Math.max(2, width - vlen(permission) - 6);
    const name = path.basename(dir) || dir;
    const modelLabel = clip(model, room - Math.min(vlen(name), Math.floor(room / 2)));
    const folder = clip(name, room - vlen(modelLabel));
    const rows = [rule(), color.muted(`${modelLabel} · ${folder} · ${permission}`)];
    if (rl.line.startsWith('/')) {
      const limit = Math.min(8, Math.max(0, (output.rows || 24) - 5));
      for (const [cmd, description] of suggestions(rl.line, limit)) {
        const label = clip(cmd, width - 2);
        const available = width - vlen(label) - 4;
        rows.push('  ' + color.text(label) + (available > 1 ? '  ' + color.muted(clip(description, available)) : ''));
      }
    } else if (!rl.line) {
      rows.push(color.muted(clip('Pose ta question · / pour commandes · @ pour joindre un fichier · /resume pour reprendre', width - 2)));
    }
    const cursor = rl.getCursorPos();
    const endRow = Math.floor((vlen(rl.getPrompt()) + vlen(rl.line)) / width);
    const down = Math.max(0, endRow - cursor.rows);
    if (down) readline.moveCursor(output, 0, down);
    output.write('\r\n\x1b[0J' + rows.join('\r\n'));
    readline.moveCursor(output, 0, -(rows.length + down));
    readline.cursorTo(output, cursor.cols);
  }

  // Readline traite la touche en premier (historique, Tab, curseur, collage).
  rl.input.on('keypress', drawFooter);
  output.on('resize', drawFooter);
  function hide() {
    if (visible && rl.terminal) readline.clearScreenDown(output);
    visible = false;
  }
  rl.on('line', hide);
  rl.once('close', () => {
    hide();
    rl.input.off('keypress', drawFooter);
    output.off('resize', drawFooter);
  });
  return () => {
    if (!rl.terminal) return;
    visible = true;
    output.write(rule() + '\n');
    rl.setPrompt(color.accent('>') + ' ');
    rl.prompt();
    drawFooter();
  };
}
