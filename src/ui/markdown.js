import { color } from './theme.js';
import { glyph, cols, wrap, wrapWords } from './layout.js';
import { stripVTControlCharacters } from 'node:util';

function inline(s) {
  const codes = [];
  let t = s.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  t = t.replace(/\*\*([^*]+)\*\*/g, (_, x) => color.bold(x)).replace(/__([^_]+)__/g, (_, x) => color.bold(x));
  t = t.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)/g, (_, p, x) => p + color.italic(x));
  t = t.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_, x, u) => color.underline(color.accent(x)) + color.muted(` (${u})`));
  // eslint-disable-next-line no-control-regex
  return t.replace(/\u0000(\d+)\u0000/g, (_, i) => color.accent2(codes[i]));
}

// Rendu au fil de l'eau : on peut lui envoyer les morceaux d'une réponse au fur et à mesure
export class MdStream {
  constructor(write, { bullet = true } = {}) {
    this.out = write;
    this.bullet = bullet;
    this.buf = '';
    this.inCode = false;
    this.started = false;
  }
  write(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      this.line(this.buf.slice(0, i).replace(/\r$/, ''));
      this.buf = this.buf.slice(i + 1);
    }
  }
  end() {
    if (this.buf.length) this.line(this.buf);
    this.buf = '';
    if (this.inCode) this.closeCode();
  }
  emit(s) {
    this.out(wrapWords(s, cols()).join('\n') + '\n');
  }
  lead() {
    if (!this.started && this.bullet) {
      this.started = true;
      return color.accent(glyph().dot) + ' ';
    }
    this.started = true;
    return '  ';
  }
  closeCode() {
    this.inCode = false;
    this.emit('  ' + color.muted(glyph().bl + glyph().h.repeat(3)));
  }
  line(l) {
    l = stripVTControlCharacters(l).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
    const g = glyph();
    const fence = l.match(/^\s*```\s*([\w+#.-]*)/);
    if (fence) {
      if (this.inCode) return this.closeCode();
      this.inCode = true;
      return this.emit(this.lead() + color.muted(g.tl + g.h) + (fence[1] ? ' ' + color.accent(fence[1]) : ''));
    }
    if (this.inCode) {
      for (const part of wrap(l, cols() - 4)) this.emit('  ' + color.border(g.v) + ' ' + color.muted(part));
      return;
    }
    if (!l.trim()) return this.emit('');

    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const text = inline(h[2]);
      return this.emit(this.lead() + (h[1].length <= 2 ? color.bold(color.accent(h[2])) : color.bold(color.text(text))));
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(l)) return this.emit(this.lead() + color.muted(g.h.repeat(Math.max(0, Math.min(cols() - 4, 60)))));
    const li = l.match(/^(\s*)([-*+])\s+(.*)$/);
    if (li) return this.emit(this.prefixFor() + li[1] + color.accent(g.bullet) + ' ' + inline(li[3]));
    const ol = l.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
    if (ol) return this.emit(this.prefixFor() + ol[1] + color.accent(ol[2] + '.') + ' ' + inline(ol[3]));
    const q = l.match(/^>\s?(.*)$/);
    if (q) return this.emit(this.prefixFor() + color.muted(g.quote + ' ') + color.italic(color.muted(inline(q[1]))));
    if (/^\s*\|/.test(l)) {
      if (/^\s*\|[\s:|-]+\|?\s*$/.test(l)) return this.emit(this.prefixFor() + color.muted(g.h.repeat(Math.min(cols() - 4, 60))));
      return this.emit(this.prefixFor() + inline(l.replace(/\|/g, color.muted(g.v))));
    }
    return this.emit(this.lead() + inline(l));
  }
  prefixFor() {
    return this.lead();
  }
}

// Rend un texte complet en une seule fois (sans puce devant)
export function renderMarkdown(text, { bullet = false } = {}) {
  let out = '';
  const md = new MdStream((s) => (out += s), { bullet });
  md.write(text);
  md.end();
  return out.replace(/\n+$/, '');
}
