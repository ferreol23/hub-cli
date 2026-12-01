import { makeTools } from '../agent/tools.js';

const MODES = ['normal', 'plan', 'auto-accept'];
const READ_TOOLS = new Set(makeTools('.').filter((tool) => tool.risk === 'read').map((tool) => tool.name));

export const PLAN_SYSTEM_PROMPT = 'Mode plan, en lecture seule. Examine le projet avec les outils de lecture et propose un plan concret. Ne modifie aucun fichier, ne lance aucune commande et attends la validation du plan avant de l’appliquer.';

export function isAllowed(tool, mode) {
  if (mode === 'normal' || mode === 'auto-accept') return true;
  if (mode !== 'plan') return false;
  return typeof tool === 'string' ? READ_TOOLS.has(tool) : tool?.risk === 'read';
}

export function cycleMode(mode) {
  return MODES[(MODES.indexOf(mode) + 1) % MODES.length];
}
