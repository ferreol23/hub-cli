// Providers report cumulative totals for a request, not increments per chunk.
export function usageLabel(meta) {
  const u = meta.usage || {};
  const pending = meta.pendingUsage || {};
  const measured = (u.requests || 0) || Number.isFinite(pending.inputTokens) || Number.isFinite(pending.outputTokens);
  const tokens = (u.inputTokens || 0) + (u.outputTokens || 0) + (pending.inputTokens || 0) + (pending.outputTokens || 0);
  const context = Math.ceil((meta.messages || []).reduce((n, m) => n + (m.content?.length || 0), 0) / 4);
  const cost = Number.isFinite(u.cost) ? `${u.cost.toFixed(4)} USD rapportés` : 'coût non communiqué';
  return `API : ${measured ? `${tokens.toLocaleString('fr-FR')} tok mesurés` : 'non communiqué'} · contexte ~${context} tok · ${cost}`;
}

export function recordUsage(meta, usage) {
  if (!usage || !Object.values(usage).some((n) => Number.isFinite(n))) return;
  meta.usage ||= {};
  for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
    if (Number.isFinite(usage[key]) && usage[key] >= 0) meta.usage[key] = (meta.usage[key] || 0) + usage[key];
  }
  meta.usage.requests = (meta.usage.requests || 0) + 1;
  if (Number.isFinite(usage.cost) && usage.cost >= 0) {
    meta.usage.cost = (meta.usage.cost || 0) + usage.cost;
    meta.usage.currency = 'USD (coûts rapportés uniquement)';
  }
}
