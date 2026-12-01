import os from 'node:os';
import path from 'node:path';
import { runAgent as runNativeAgent } from '../agent/loop.js';
import { readDefinitions } from './markdown-definitions.js';
import { isAllowed, PLAN_SYSTEM_PROMPT } from './plan-mode.js';

const TOOL_ALIASES = new Map([
  ['read', 'read_file'],
  ['ls', 'list_dir'],
  ['write', 'write_file'],
  ['edit', 'edit_file'],
  ['webfetch', 'web_fetch'],
  ['websearch', 'web_search'],
]);

function builtinAgents() {
  return [
    {
      name: 'explore',
      description: 'Explore le projet en lecture seule.',
      tools: ['read_file', 'list_dir', 'glob', 'grep'],
      body: 'Relève les faits utiles et cite les fichiers où tu les as trouvés.',
      mode: 'plan',
    },
    {
      name: 'general',
      description: 'Traite une tâche générale avec les outils disponibles.',
      tools: null,
      body: 'Mène la tâche à terme et résume le résultat.',
    },
  ];
}

export function listAgents(cwd) {
  const builtins = builtinAgents();
  const dirs = [path.join(os.homedir(), '.claude', 'agents'), path.resolve(cwd, '.claude', 'agents')];
  const custom = readDefinitions(dirs, (id, file, { meta, body }) => ({
    name: (meta.name || id).toLowerCase(),
    description: meta.description || '',
    tools: Object.hasOwn(meta, 'tools')
      ? (meta.tools.match(/[\w.*-]+/g) || []).filter((token) => token !== '-')
      : null,
    model: meta.model || undefined,
    file,
    body: body.trim(),
  }));
  const reserved = new Set(builtins.map((agent) => agent.name));
  return [...builtins, ...custom.filter((agent) => !reserved.has(agent.name))]
    .sort((a, b) => a.name.localeCompare(b.name));
}

function restrictProvider(provider, definition, permission) {
  const names = definition.tools?.map((tool) => {
    const name = tool.toLowerCase();
    return TOOL_ALIASES.get(name) || name;
  });
  const readonly = permission === 'readonly';
  return {
    id: provider.id,
    async chat(model, messages, options) {
      const tools = options.tools.filter((tool) =>
        (!readonly || isAllowed(tool, 'plan')) && (!names || names.includes('*') || names.includes(tool.name)));
      const system = readonly ? `${options.system || ''}\n\n${PLAN_SYSTEM_PROMPT}`.trim() : options.system;
      const result = await provider.chat(model, messages, { ...options, tools, system });
      const denied = result.toolCalls.find((call) => !tools.some((tool) => tool.name === call.name));
      if (denied) throw new Error(`Outil non autorisé : ${denied.name}`);
      return result;
    },
  };
}

export async function runSubagent({ agent, task, cwd, runAgent = runNativeAgent, provider, model, permission = 'ask', confirm }) {
  const name = typeof agent === 'string' ? agent.toLowerCase() : agent?.name;
  const builtin = builtinAgents().find((item) => item.name === name);
  const definition = builtin || (typeof agent === 'string' ? listAgents(cwd).find((item) => item.name === name) : agent);
  if (!definition) throw new Error(`Sous-agent inconnu : ${name || '(nom manquant)'}`);
  const access = definition.mode === 'plan' ? 'readonly' : permission;
  if (!provider?.chat && provider?.agent) {
    if (definition.tools?.length && definition.mode !== 'plan') {
      throw new Error(`Le fournisseur ${provider.id} ne permet pas de limiter les outils du sous-agent « ${name} ». Choisis un modèle API avec outils.`);
    }
    return provider.agent(model, [definition.description, definition.body, `Tâche :\n${task}`].filter(Boolean).join('\n\n'), {
      cwd,
      mode: access === 'readonly' ? 'readonly' : permission === 'full' ? 'full' : 'write',
    });
  }
  if (runAgent === runNativeAgent && !provider?.chat) {
    throw new Error('Choisis un fournisseur qui prend en charge les outils pour lancer un sous-agent.');
  }
  const result = await runAgent({
    ...(provider && { provider: restrictProvider(provider, definition, access) }),
    model: definition.model && definition.model !== 'inherit' ? definition.model : model,
    task: [definition.body, `Tâche :\n${task}`].filter(Boolean).join('\n\n'),
    cwd,
    permission: access,
    confirm,
    history: [],
    log: () => {},
  });
  return result.text;
}
