import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IS_WIN = process.platform === 'win32';
const CONFIG = path.join(IS_WIN ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming') : path.join(os.homedir(), '.config'), 'hub-cli', 'config.json');

// Les 7 rôles de couleur : tout le reste de l'interface s'en sert
export const ROLES = {
  accent: 'couleur principale (titres, puces, invite)',
  accent2: 'couleur secondaire (code, dégradé du logo)',
  ok: 'succès',
  warn: 'avertissement, confirmation',
  err: 'erreur',
  muted: 'texte discret (détails, durées)',
  text: 'texte normal',
};

export const THEMES = {
  gris: { accent: '#D1D5DB', accent2: '#9CA3AF', ok: '#E5E7EB', warn: '#CFB878', err: '#D58585', muted: '#9CA3AF', text: '#D1D5DB' },
  claude: { accent: '#D97757', accent2: '#E8A87C', ok: '#D1D5DB', warn: '#E5B567', err: '#E26D5C', muted: '#8B8378', text: '#F0EBE3' },
  grok: { accent: '#FFFFFF', accent2: '#9AA4B2', ok: '#D1D5DB', warn: '#F2CC60', err: '#FF7B72', muted: '#6E7681', text: '#E6EDF3' },
  violet: { accent: '#A78BFA', accent2: '#F472B6', ok: '#D1D5DB', warn: '#FBBF24', err: '#F87171', muted: '#7C7F93', text: '#EDEDF5' },
  ocean: { accent: '#4CC9F0', accent2: '#4895EF', ok: '#D1D5DB', warn: '#FFD166', err: '#EF476F', muted: '#6C7A89', text: '#E8F1F2' },
  sunset: { accent: '#FF7E5F', accent2: '#FEB47B', ok: '#D1D5DB', warn: '#FFD166', err: '#FF4D6D', muted: '#9A7B6F', text: '#FFF1E6' },
  rose: { accent: '#FF6FB5', accent2: '#C77DFF', ok: '#D1D5DB', warn: '#FFC971', err: '#FF5A7A', muted: '#9C7A94', text: '#FFEAF4' },
  matrix: { accent: '#F4F4F5', accent2: '#A1A1AA', ok: '#D1D5DB', warn: '#D4BF81', err: '#D58585', muted: '#71717A', text: '#D4D4D8' },
  mono: { accent: '#D0D0D0', accent2: '#8A8A8A', ok: '#B0B0B0', warn: '#B0B0B0', err: '#E0E0E0', muted: '#707070', text: '#E8E8E8' },
};

export const DEFAULT_THEME = 'gris';

// Noms de couleurs acceptés en plus des codes #rrggbb
const NAMES = {
  rouge: '#EF4444', red: '#EF4444', orange: '#F97316', jaune: '#FACC15', yellow: '#FACC15',
  cyan: '#22D3EE', bleu: '#3B82F6', blue: '#3B82F6', marine: '#1D4ED8', violet: '#8B5CF6', purple: '#8B5CF6', mauve: '#C084FC',
  rose: '#EC4899', pink: '#EC4899', marron: '#A16207', brown: '#A16207', blanc: '#FFFFFF', white: '#FFFFFF', gris: '#9CA3AF', gray: '#9CA3AF', noir: '#111111', black: '#111111', or: '#FBBF24', gold: '#FBBF24',
};

export function parseColor(input) {
  if (!input) return null;
  const s = String(input).trim().toLowerCase();
  if (NAMES[s]) return NAMES[s];
  const m = s.replace(/^#/, '').match(/^([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return '#' + h.toUpperCase();
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  } catch {
    return {};
  }
}

function writeConfig(patch) {
  const cfg = { ...readConfig(), ...patch };
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete cfg[k];
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

// 0 = pas de couleur (redirection, NO_COLOR), 2 = 256 couleurs, 3 = 16 millions de couleurs
function detectLevel() {
  if (process.env.NO_COLOR) return 0;
  const force = process.env.FORCE_COLOR;
  if (!process.stdout.isTTY && !(force && force !== '0')) return 0;
  if (process.env.COLORTERM === 'truecolor' || process.env.COLORTERM === '24bit' || process.env.WT_SESSION || process.env.TERM_PROGRAM || force === '3') return 3;
  if (process.env.TERM === 'dumb') return 0;
  return IS_WIN ? 3 : 2;
}

export const state = { level: detectLevel(), name: DEFAULT_THEME, overrides: {}, ascii: false, colors: { ...THEMES[DEFAULT_THEME] } };

function recompute() {
  state.colors = { ...(THEMES[state.name] || THEMES[DEFAULT_THEME]), ...state.overrides };
}

export function loadTheme() {
  const cfg = readConfig();
  state.name = THEMES[cfg.theme] ? cfg.theme : DEFAULT_THEME;
  state.overrides = Object.fromEntries(Object.entries(cfg.colors || {}).filter(([k, v]) => ROLES[k] && parseColor(v)).map(([k, v]) => [k, parseColor(v)]));
  state.ascii = Boolean(cfg.ascii) || process.env.HUB_ASCII === '1';
  recompute();
}

export function setTheme(name, { persist = true } = {}) {
  if (!THEMES[name]) throw new Error(`Thème inconnu : ${name}. Thèmes : ${Object.keys(THEMES).join(', ')}`);
  state.name = name;
  state.overrides = {};
  recompute();
  if (persist) writeConfig({ theme: name, colors: undefined });
}

export function setColor(role, value, { persist = true } = {}) {
  if (!ROLES[role]) throw new Error(`Rôle inconnu : ${role}. Rôles : ${Object.keys(ROLES).join(', ')}`);
  const hex = parseColor(value);
  if (!hex) throw new Error(`Couleur illisible : « ${value} ». Utilise #rrggbb, #rgb ou un nom (rouge, bleu, violet, orange…).`);
  state.overrides[role] = hex;
  recompute();
  if (persist) writeConfig({ colors: state.overrides });
}

export function resetTheme() {
  state.name = DEFAULT_THEME;
  state.overrides = {};
  recompute();
  writeConfig({ theme: DEFAULT_THEME, colors: undefined });
}

export function setAscii(on) {
  state.ascii = Boolean(on);
  writeConfig({ ascii: state.ascii || undefined });
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function to256([r, g, b]) {
  if (r === g && g === b) return r < 8 ? 16 : r > 248 ? 231 : Math.round(((r - 8) / 247) * 24) + 232;
  return 16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5);
}

const fgCode = (hex) => {
  const c = rgb(hex);
  return state.level >= 3 ? `38;2;${c[0]};${c[1]};${c[2]}` : `38;5;${to256(c)}`;
};
const bgCode = (hex) => {
  const c = rgb(hex);
  return state.level >= 3 ? `48;2;${c[0]};${c[1]};${c[2]}` : `48;5;${to256(c)}`;
};

const paint = (role) => (s) => (state.level ? `\x1b[${fgCode(state.colors[role])}m${s}\x1b[39m` : String(s));
const style = (on, off) => (s) => (state.level ? `\x1b[${on}m${s}\x1b[${off}m` : String(s));

export const color = {
  border: (s) => state.level ? `\x1b[${fgCode('#3F3F46')}m${s}\x1b[39m` : String(s),
  accent: paint('accent'),
  accent2: paint('accent2'),
  ok: paint('ok'),
  warn: paint('warn'),
  err: paint('err'),
  muted: paint('muted'),
  text: paint('text'),
  bold: style(1, 22),
  italic: style(3, 23),
  underline: style(4, 24),
  // anciens noms, gardés pour que tout le code existant suive le thème
  dim: paint('muted'),
  cyan: paint('accent'),
  green: paint('ok'),
  yellow: paint('warn'),
  red: paint('err'),
};

// Pastille : texte sombre sur fond de la couleur d'un rôle
export function chip(role, s) {
  return state.level ? `\x1b[${bgCode(state.colors[role])};38;2;17;17;17m ${s} \x1b[0m` : `[${s}]`;
}

// Dégradé de gauche à droite entre deux couleurs (rôles ou #hex)
export function gradient(text, from = 'accent', to = 'accent2') {
  if (state.level < 3) return state.level ? `\x1b[${fgCode(state.colors[from] || from)}m${text}\x1b[39m` : text;
  const a = rgb(state.colors[from] || from);
  const b = rgb(state.colors[to] || to);
  const chars = [...text];
  return (
    chars
      .map((ch, i) => {
        if (ch === ' ') return ch;
        const t = chars.length > 1 ? i / (chars.length - 1) : 0;
        const c = a.map((v, k) => Math.round(v + (b[k] - v) * t));
        return `\x1b[38;2;${c[0]};${c[1]};${c[2]}m${ch}`;
      })
      .join('') + '\x1b[39m'
  );
}

// Petite bande de 7 carrés pour montrer une palette
export function swatch(colors) {
  return Object.keys(ROLES)
    .map((r) => (state.level ? `\x1b[${bgCode(colors[r])}m  \x1b[0m` : '  '))
    .join('');
}

export const theme = state;
loadTheme();
