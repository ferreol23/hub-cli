import { getKey } from '../secrets.js';

async function* sse(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
    const { value, done } = await reader.read();
    buf += done ? dec.decode() + '\n' : dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (data && data !== '[DONE]') yield data;
      }
    }
    if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}

async function failOn(res) {
  if (res.ok) return;
  let body = '';
  try {
    body = await res.text();
    const j = JSON.parse(body);
    body = j.error?.message || j.message || body;
  } catch {
    /* garde le texte brut */
  }
  throw new Error(`HTTP ${res.status} : ${String(body).slice(0, 300)}`);
}

function toOpenAI(messages) {
  return messages.map((m) => ({ role: m.role, content: m.content }));
}

// Format neutre des messages d'agent :
//  { role:'user', content } · { role:'assistant', content, toolCalls:[{id,name,args}] } · { role:'tool', id, name, content }
function agentToOpenAI(msgs, system) {
  const out = system ? [{ role: 'system', content: system }] : [];
  for (const m of msgs) {
    if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.id, content: m.content });
    else if (m.role === 'assistant' && m.toolCalls?.length) {
      out.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.args || {}) } })),
      });
    } else out.push({ role: m.role, content: m.content });
  }
  return out;
}

function agentToAnthropic(msgs) {
  const out = [];
  for (const m of msgs) {
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.id, content: m.content };
      const last = out[out.length - 1];
      if (last?.role === 'user' && Array.isArray(last.content) && last.content[0]?.type === 'tool_result') last.content.push(block);
      else out.push({ role: 'user', content: [block] });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      const content = [];
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const t of m.toolCalls) content.push({ type: 'tool_use', id: t.id, name: t.name, input: t.args || {} });
      out.push({ role: 'assistant', content });
    } else out.push({ role: m.role, content: m.content });
  }
  return out;
}

function openaiCompat({ id, label, base, keyed = true, filter, listPath = '/models' }) {
  return {
    id,
    label,
    kind: 'api',
    auth: 'clé API',
    async status() {
      if (keyed && !getKey(id)) return { ok: false, detail: `clé manquante (hub-cli login ${id})` };
      try {
        const m = await this.models();
        return m.length ? { ok: true, detail: `clé valide · ${m.length} modèles` } : { ok: false, detail: 'aucun modèle' };
      } catch (e) {
        return { ok: false, detail: e.message };
      }
    },
    async models() {
      const key = getKey(id);
      if (keyed && !key) return [];
      const res = await fetch(base + listPath, { headers: key ? { Authorization: `Bearer ${key}` } : {} });
      await failOn(res);
      const j = await res.json();
      let ids = (j.data || []).map((m) => m.id);
      if (filter) ids = ids.filter(filter);
      return ids.sort().map((mid) => ({ id: mid, note: '' }));
    },
    tools: true,
    async chat(model, msgs, { tools = [], system, base: baseOverride, signal, reasoningEffort } = {}) {
      const key = getKey(id);
      if (keyed && !key) throw new Error(`clé ${id} manquante : hub-cli login ${id}`);
      const body = { model, messages: agentToOpenAI(msgs, system) };
      if (reasoningEffort) body.reasoning_effort = reasoningEffort;
      if (tools.length) body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
      const res = await fetch((baseOverride || base) + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(body),
        signal,
      });
      await failOn(res);
      const response = await res.json();
      const msg = response.choices?.[0]?.message || {};
      const toolCalls = (msg.tool_calls || []).map((t) => {
        let args = {};
        try {
          args = JSON.parse(t.function?.arguments || '{}');
        } catch {
          /* arguments illisibles : l'outil dira ce qui manque */
        }
        return { id: t.id, name: t.function?.name, args };
      });
      return { text: (msg.content || '').trim(), toolCalls,
        usage: response.usage ? { inputTokens: response.usage.prompt_tokens, outputTokens: response.usage.completion_tokens, cost: response.usage.cost } : undefined };
    },
    async ask(model, messages, { onToken, onUsage, system, signal, reasoningEffort } = {}) {
      const key = getKey(id);
      if (keyed && !key) throw new Error(`clé ${id} manquante : hub-cli login ${id}`);
      const msgs = system ? [{ role: 'system', content: system }, ...toOpenAI(messages)] : toOpenAI(messages);
      const res = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model, messages: msgs, stream: true, stream_options: { include_usage: true }, ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}) }),
        signal,
      });
      await failOn(res);
      let text = '';
      for await (const d of sse(res)) {
        const event = JSON.parse(d);
        if (event.error) throw new Error(event.error.message || 'Erreur API');
        if (event.usage) onUsage?.({ inputTokens: event.usage.prompt_tokens, outputTokens: event.usage.completion_tokens, cost: event.usage.cost });
        const t = event.choices?.[0]?.delta?.content;
        if (t) {
          text += t;
          onToken?.(t);
        }
      }
      return text.trim();
    },
  };
}

export const openai = openaiCompat({
  id: 'openai',
  label: 'OpenAI (clé API)',
  base: 'https://api.openai.com/v1',
  filter: (m) => /^(gpt|o\d|chatgpt)/.test(m) && !/(embed|tts|whisper|image|audio|realtime|transcribe|moderation)/.test(m),
});

export const xai = openaiCompat({ id: 'xai', label: 'Grok / xAI (clé API)', base: 'https://api.x.ai/v1' });

export const openrouter = openaiCompat({
  id: 'openrouter',
  label: 'OpenRouter',
  base: 'https://openrouter.ai/api/v1',
  keyed: false,
});
// OpenRouter liste ses modèles sans clé, mais l'appel en demande une
openrouter.status = async function status() {
  if (!getKey('openrouter')) return { ok: false, detail: 'clé manquante (hub-cli login openrouter)' };
  return { ok: true, detail: 'clé présente' };
};
openrouter.models = ((orig) =>
  async function models() {
    if (!getKey('openrouter')) return [];
    return orig.call(this);
  })(openrouter.models);

export const anthropic = {
  id: 'anthropic',
  label: 'Anthropic (clé API)',
  kind: 'api',
  auth: 'clé API',
  async status() {
    if (!getKey('anthropic')) return { ok: false, detail: 'clé manquante (hub-cli login anthropic)' };
    try {
      const m = await this.models();
      return { ok: true, detail: `clé valide · ${m.length} modèles` };
    } catch (e) {
      return { ok: false, detail: e.message };
    }
  },
  async models() {
    const key = getKey('anthropic');
    if (!key) return [];
    const res = await fetch('https://api.anthropic.com/v1/models?limit=100', {
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    });
    await failOn(res);
    return ((await res.json()).data || []).map((m) => ({ id: m.id, displayName: m.display_name || m.id }));
  },
  tools: true,
  async chat(model, msgs, { tools = [], system, signal } = {}) {
    const key = getKey('anthropic');
    if (!key) throw new Error('clé anthropic manquante : hub-cli login anthropic');
    const body = { model, max_tokens: 8192, messages: agentToAnthropic(msgs) };
    // Cache de prompt : le système et les outils (identiques à chaque tour) sont facturés ~10 fois moins après le 1er tour
    if (system) body.system = [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }];
    if (tools.length) {
      body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
      body.tools[body.tools.length - 1].cache_control = { type: 'ephemeral' };
    }
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body),
      signal,
    });
    await failOn(res);
    const response = await res.json();
    const blocks = response.content || [];
    return {
      text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('').trim(),
      toolCalls: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input || {} })),
      usage: response.usage ? { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens, cacheReadTokens: response.usage.cache_read_input_tokens, cacheWriteTokens: response.usage.cache_creation_input_tokens } : undefined,
    };
  },
  async ask(model, messages, { onToken, onUsage, system, signal } = {}) {
    const key = getKey('anthropic');
    if (!key) throw new Error('clé anthropic manquante : hub-cli login anthropic');
    const body = { model, max_tokens: 4096, stream: true, messages: toOpenAI(messages) };
    if (system) body.system = system;
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(body),
      signal,
    });
    await failOn(res);
    let text = '';
    let usage = {};
    for await (const d of sse(res)) {
      const ev = JSON.parse(d);
      const u = ev.message?.usage || ev.usage;
      if (u) {
        usage = { ...usage, ...u };
        onUsage?.({ inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, cacheReadTokens: usage.cache_read_input_tokens, cacheWriteTokens: usage.cache_creation_input_tokens });
      }
      if (ev.type === 'content_block_delta' && ev.delta?.text) {
        text += ev.delta.text;
        onToken?.(ev.delta.text);
      } else if (ev.type === 'error') {
        throw new Error(ev.error?.message || 'erreur Anthropic');
      }
    }
    return text.trim();
  },
};

export const google = {
  id: 'google',
  label: 'Google Gemini (clé API)',
  kind: 'api',
  auth: 'clé API',
  async status() {
    if (!getKey('google')) return { ok: false, detail: 'clé manquante (hub-cli login google)' };
    try {
      const m = await this.models();
      return { ok: true, detail: `clé valide · ${m.length} modèles` };
    } catch (e) {
      return { ok: false, detail: e.message };
    }
  },
  async models() {
    const key = getKey('google');
    if (!key) return [];
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
      headers: { 'x-goog-api-key': key },
    });
    await failOn(res);
    return ((await res.json()).models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => ({ id: m.name.replace(/^models\//, ''), displayName: m.displayName || m.name.replace(/^models\//, ''), contextWindow: m.inputTokenLimit }));
  },
  async ask(model, messages, { onToken, onUsage, system, signal } = {}) {
    const key = getKey('google');
    if (!key) throw new Error('clé google manquante : hub-cli login google');
    const body = {
      contents: messages.map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.content }] })),
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal },
    );
    await failOn(res);
    let text = '';
    for await (const d of sse(res)) {
      const event = JSON.parse(d);
      if (event.error) throw new Error(event.error.message || 'Erreur Gemini');
      const u = event.usageMetadata;
      if (u) onUsage?.({ inputTokens: u.promptTokenCount, outputTokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), cacheReadTokens: u.cachedContentTokenCount });
      const parts = event.candidates?.[0]?.content?.parts || [];
      for (const p of parts) {
        if (p.text) {
          text += p.text;
          onToken?.(p.text);
        }
      }
    }
    return text.trim();
  },
};
