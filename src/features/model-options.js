const OPENAI_EFFORTS = ['low', 'medium', 'high'];

function providerOf(spec) {
  return spec?.provider ?? spec?.providerId ?? spec?.id;
}

function modelOf(spec) {
  return String(spec?.model ?? spec?.modelId ?? '').toLowerCase();
}

export function supportedEfforts(spec) {
  const provider = providerOf(spec);
  const model = modelOf(spec);
  if (provider === 'codex') return Array.isArray(spec?.efforts) ? spec.efforts.filter((effort) => typeof effort === 'string' && effort.trim()) : [];
  if (provider !== 'openai') return [];
  if (Array.isArray(spec?.efforts)) return spec.efforts.filter((effort) => typeof effort === 'string' && effort.trim());
  if (/^gpt-[56](?:[-.]|$)/.test(model) || /^o[134](?:[-.]|$)/.test(model)) return OPENAI_EFFORTS;
  return [];
}

export function effortOptions(spec, effort) {
  if (['codex', 'openai'].includes(providerOf(spec)) && supportedEfforts(spec).includes(effort)) {
    return { reasoningEffort: effort };
  }
  return {};
}

function formatInteger(value) {
  return new Intl.NumberFormat('fr-FR', { useGrouping: true, maximumFractionDigits: 0 }).format(value).replaceAll('\u202f', ' ');
}

export function contextLabel(meta = {}) {
  const estimated = meta.estimatedTokens ?? meta.tokens;
  const maximum = meta.contextWindow ?? meta.maxTokens;
  const hasEstimate = Number.isInteger(estimated);
  const hasMaximum = Number.isInteger(maximum);
  if (!hasEstimate && !hasMaximum) return 'limite non communiquée';
  if (hasMaximum && maximum <= 0) return hasEstimate ? `~${formatInteger(estimated)} tokens utilisés ; limite non communiquée` : 'limite non communiquée';
  const estimate = hasEstimate ? `~${formatInteger(estimated)} tokens utilisés` : '';
  const percentage = hasEstimate && hasMaximum ? `, ${formatInteger(Math.round((estimated / maximum) * 100))} %` : hasMaximum ? ', pourcentage indisponible' : '';
  const limit = hasMaximum ? `maximum : ${formatInteger(maximum)}${percentage}` : 'limite non communiquée';
  if (hasEstimate && hasMaximum) return `${estimate} (${limit})`;
  if (hasEstimate) return `${estimate} ; ${limit}`;
  return limit;
}

export function changeNotice(kind, before, after) {
  if (before === after) return '';
  if (kind === 'model') return `Passage au modèle ${after}.`;
  if (kind === 'effort') return `Passage à l’effort ${after}.`;
  return '';
}
