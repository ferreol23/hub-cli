import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './util.js';
import { codex, claude, opencode, higgsfield } from './providers/cli.js';
import { anthropic, openai, google, xai, openrouter } from './providers/api.js';
import { hasKey } from './secrets.js';

// Ordre d'affichage : d'abord les comptes (sans clé), ensuite les clés API
export const PROVIDERS = [codex, claude, opencode, higgsfield, anthropic, openai, google, xai, openrouter];

const CONFIG = path.join(DATA_DIR, 'config.json');
export const getConfig = () => readJson(CONFIG, {});
export const setConfig = (patch) => writeJson(CONFIG, { ...getConfig(), ...patch });

export function provider(id) {
  return PROVIDERS.find((p) => p.id === id);
}

// Liste complète : [{ id: 'oc/opencode/big-pickle', provider, model, note }]
export async function allModels({ only } = {}) {
  const list = PROVIDERS.filter((p) => p.ask && (!only || p.id === only));
  const results = await Promise.all(
    list.map(async (p) => {
      try {
        return (await p.models()).map((m) => ({ ...m, provider: p.id, model: m.id, id: `${p.id}/${m.id}` }));
      } catch {
        return [];
      }
    }),
  );
  return results.flat();
}

const CLAUDE_FAMILIES = ['opus', 'sonnet', 'haiku'];

// Avec une clé Anthropic, les modèles Claude passent par l'API et plus par le compte Claude Code.
// L'API liste les modèles du plus récent au plus ancien : un alias prend le plus récent de sa famille.
async function claudeThroughKey(spec) {
  const name = spec.startsWith('claude/') ? spec.slice('claude/'.length) : spec;
  if (!CLAUDE_FAMILIES.includes(name)) {
    return spec.startsWith('claude/') ? { provider: anthropic, model: name, id: `anthropic/${name}` } : null;
  }
  const hit = (await anthropic.models()).find((m) => m.id.includes(`-${name}-`) || m.id.endsWith(`-${name}`));
  if (!hit) throw new Error(`Aucun modèle ${name} disponible avec ta clé Anthropic.`);
  return { provider: anthropic, model: hit.id, id: `anthropic/${hit.id}` };
}

// "codex/default", "oc/opencode/big-pickle", ou juste "big-pickle" si c'est sans ambiguïté
export async function resolve(spec) {
  if (hasKey('anthropic') && (spec.startsWith('claude/') || CLAUDE_FAMILIES.includes(spec))) {
    const viaKey = await claudeThroughKey(spec);
    if (viaKey) return viaKey;
  }
  const slash = spec.indexOf('/');
  if (slash > 0) {
    const p = provider(spec.slice(0, slash));
    if (p?.ask) return { provider: p, model: spec.slice(slash + 1), id: spec };
  }
  const all = await allModels();
  const hits = all.filter((m) => m.model === spec || m.model.endsWith('/' + spec) || m.id === spec);
  if (hits.length === 1) return { provider: provider(hits[0].provider), model: hits[0].model, id: hits[0].id };
  if (hits.length > 1) throw new Error(`« ${spec} » est ambigu : ${hits.map((h) => h.id).join(', ')}`);
  throw new Error(`Modèle inconnu : « ${spec} ». Voir : hub-cli models`);
}

export async function defaultModel() {
  const cfg = getConfig().defaultModel;
  if (cfg) return cfg;
  return 'codex/default';
}
