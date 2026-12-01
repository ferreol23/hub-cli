export function estimateTokens(messages) {
  const chars = messages.reduce((length, message) => {
    const content = message.content ?? '';
    return length + (typeof content === 'string' ? content.length : JSON.stringify(content).length)
      + (message.toolCalls?.length ? JSON.stringify(message.toolCalls).length : 0);
  }, 0);
  return Math.ceil(chars / 4);
}

export async function compactMessages(messages, summarizeFn) {
  let split = messages.length - 4;
  // Garde le tour entier quand la coupe tombe au milieu des résultats d’outils.
  while (split > 0 && messages[split].role === 'tool') split--;
  if (split <= 0) return messages;
  const summary = (await summarizeFn(messages.slice(0, split)))?.trim();
  if (!summary) return messages;
  return [{ role: 'user', content: `Résumé de la conversation :\n${summary}` }, ...messages.slice(split)];
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return 'inconnue';
  const seconds = Math.floor(ms / 1000);
  const parts = [
    [Math.floor(seconds / 3600), 'h'],
    [Math.floor(seconds / 60) % 60, 'min'],
    [seconds % 60, 's'],
  ];
  return parts.filter(([value]) => value).map(([value, unit]) => `${value} ${unit}`).join(' ') || '0 s';
}

function formatUsage(usage) {
  const input = usage?.inputTokens;
  const output = usage?.outputTokens;
  return `${Number.isFinite(input) ? input : '?'} tokens en entrée · ${Number.isFinite(output) ? output : '?'} tokens en sortie`;
}

export function statusReport(meta, messages) {
  return [
    `Session : ${meta.title || 'sans titre'}`,
    `Modèle : ${meta.model || 'non renseigné'}`,
    `Durée : ${formatDuration(Date.now() - Date.parse(meta.created))}`,
    `Contexte : ${messages.length} messages · environ ${estimateTokens(messages)} tokens`,
    `Utilisation : ${formatUsage(meta.usage)}`,
  ].join('\n');
}

export function costReport(usage) {
  const lines = [formatUsage(usage), `Durée : ${formatDuration(usage?.durationMs)}`];
  if (Number.isFinite(usage?.cost)) {
    lines.push(`Coût : ${usage.cost}${usage.currency ? ` ${usage.currency}` : ''}`);
  }
  return lines.join('\n');
}
