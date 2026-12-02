import readline from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import { clip } from './layout.js';
import { color } from './theme.js';
import { MOUSE_OFF, MOUSE_ON, createMouseDecoder, mouseMode } from './viewport.js';

const clean = (text) => stripVTControlCharacters(String(text)).replace(/[\r\n]/g, ' ');
export function choiceItems(items, query) {
  const q = query.toLowerCase();
  return items.filter((item) => `${item.label} ${item.detail || ''} ${item.id}`.toLowerCase().includes(q));
}

// The rows of the list start under the title, the search line and a blank line.
const FIRST_ITEM_ROW = 4;

// A left click on an item picks it, like Enter. The terminal reports clicks only while this menu is open.
export async function choose({ title, items, current, highlighted = current, input = process.stdin, output = process.stdout, mouse = process.env.HUB_MOUSE }) {
  if (!input.isTTY || !output.isTTY) return null;
  const clickable = mouseMode(mouse) !== 'off';
  const raw = input.isRaw;
  readline.emitKeypressEvents(input);
  input.setRawMode(true);
  input.resume();
  const releaseMouse = () => { try { output.write(MOUSE_OFF); } catch { /* the terminal is already gone */ } };
  output.write(`\x1b[?1049h\x1b[r\x1b[?25l${clickable ? MOUSE_ON : ''}`);
  if (clickable) process.once('exit', releaseMouse);
  let query = '';
  let cursor = Math.max(0, items.findIndex((item) => item.id === highlighted));
  let filtered = items;
  let top = 0;
  const draw = () => {
    filtered = choiceItems(items, query);
    cursor = Math.max(0, Math.min(cursor, filtered.length - 1));
    const width = Math.max(4, (output.columns || 80) - 1);
    const count = Math.max(1, (output.rows || 24) - 6);
    top = Math.max(0, cursor - count + 1);
    const rows = [
      color.bold(clip(clean(title), width)),
      clip(`Rechercher : ${query}`, width), '',
      ...filtered.slice(top, top + count).map((item, i) => {
        const text = clip(`${i + top === cursor ? '>' : ' '} ${i + top + 1}. ${clean(item.label)}${item.id === current ? ' (actuel)' : ''}  ${clean(item.detail || '')}`, width);
        return i + top === cursor ? `\x1b[7m${text.padEnd(width)}\x1b[27m` : color.muted(text);
      }),
      ...(filtered.length ? [] : ['Aucun résultat.']),
      '', clip(`↑↓ ${clickable ? 'ou clic ' : ''}choisir · Entrée valider · taper pour chercher · Échap retour`, width),
    ];
    output.write('\x1b[H\x1b[J' + rows.join('\r\n'));
  };
  return new Promise((resolve) => {
    function finish(value) {
      input.off('keypress', keypress);
      output.off('resize', draw);
      decodeMouse.reset();
      process.off('exit', releaseMouse);
      input.setRawMode(raw);
      input.pause();
      output.write(`${clickable ? MOUSE_OFF : ''}\x1b[?25h\x1b[?1049l`);
      resolve(value);
    }
    const decodeMouse = createMouseDecoder((event) => {
      if (!clickable || !event.press || event.button !== 0 || event.modified) return;
      const index = top + event.y - FIRST_ITEM_ROW;
      if (event.y >= FIRST_ITEM_ROW && filtered[index] && event.y < FIRST_ITEM_ROW + Math.max(1, (output.rows || 24) - 6)) finish(filtered[index].id);
    });
    function keypress(text, key = {}) {
      if (decodeMouse(text, key)) return;
      if (key.ctrl && key.name === 'c') return finish(null);
      if (key.name === 'escape') {
        if (!query) return finish(null);
        query = ''; cursor = 0;
      } else if (key.name === 'return') {
        if (filtered[cursor]) return finish(filtered[cursor].id);
      } else if (key.name === 'up') cursor--;
      else if (key.name === 'down') cursor++;
      else if (key.name === 'backspace') { query = [...query].slice(0, -1).join(''); cursor = 0; }
      else if (text && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(text)) { query += text; cursor = 0; }
      draw();
    }
    input.on('keypress', keypress);
    output.on('resize', draw);
    draw();
  });
}
