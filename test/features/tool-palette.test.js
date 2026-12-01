import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toolEntries, runToolEntry } from '../../src/features/tool-palette.js';

// Outils natifs factices : aucun accès disque, aucun processus.
function nativeTools() {
  const calls = [];
  const tools = [
    {
      name: 'lire',
      risk: 'read',
      description: 'Lit un fichier.',
      parameters: { type: 'object', properties: { path: { type: 'string', description: 'chemin du fichier' } }, required: ['path'] },
      summary: (a) => a.path,
      async run(a) {
        calls.push({ name: 'lire', args: a });
        return `lu ${a.path}`;
      },
    },
    {
      name: 'ecrire',
      risk: 'write',
      description: 'Écrit un fichier.',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      summary: (a) => `${a.path} (${a.content.length} caractères)`,
      async run(a) {
        calls.push({ name: 'ecrire', args: a });
        return `écrit ${a.path}`;
      },
    },
    {
      name: 'chercher',
      risk: 'net',
      description: 'Cherche sur le web.',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      summary: (a) => a.query,
      async run(a) {
        calls.push({ name: 'chercher', args: a });
        return 'résultat';
      },
    },
  ];
  return { tools, calls };
}

// Registre local factice : un serveur actif, un serveur désactivé.
const registry = {
  servers: {
    faux: { command: 'faux' },
    coupe: { command: 'coupe', disabled: true },
  },
};

function fakeManager({ tools = [], error = null } = {}) {
  const state = { lists: 0, calls: [], closed: 0 };
  return {
    state,
    errors: error ? { faux: error } : {},
    names: () => ['faux'],
    async tools() {
      state.lists++;
      return tools;
    },
    async call(server, tool, args) {
      state.calls.push({ server, tool, args });
      return `appel ${server}/${tool}`;
    },
    async closeAll() {
      state.closed++;
    },
  };
}

const ping = { server: 'faux', name: 'ping', description: 'Répond pong.', schema: { type: 'object', properties: {} } };
const echo = {
  server: 'faux',
  name: 'echo',
  description: 'Répète le texte.',
  schema: { type: 'object', properties: { texte: { type: 'string', description: 'à répéter' } }, required: ['texte'] },
};

test('toolEntries liste les outils natifs et les serveurs MCP actifs, sans se connecter', () => {
  const { tools } = nativeTools();
  const entries = toolEntries('.', { tools, registry });
  assert.ok(Array.isArray(entries));
  const names = entries.map((entry) => entry.name);
  assert.ok(names.includes('@lire'));
  assert.ok(names.includes('@ecrire'));
  assert.ok(names.includes('@faux'));
  assert.ok(!names.includes('@coupe'), 'un serveur désactivé ne doit pas être proposé');
  assert.equal(entries.find((entry) => entry.name === '@lire').description, 'Lit un fichier.');
  assert.equal(entries.find((entry) => entry.name === '@faux').kind, 'server');
  assert.equal(entries.find((entry) => entry.name === '@ecrire').risk, 'write');
});

test('@serveur sans arguments liste les outils MCP à la demande', async () => {
  const manager = fakeManager({ tools: [ping, echo] });
  const result = await runToolEntry('@faux', '.', { registry, mcp: manager });
  assert.equal(result.handled, true);
  assert.match(result.output, /2 outils/);
  assert.match(result.output, /ping/);
  assert.match(result.output, /echo/);
  assert.match(result.output, /Appelle : @faux\/ping/);
  assert.equal(manager.state.calls.length, 0);
  assert.equal(manager.state.lists, 1);
});

test('la lecture seule laisse quand même lister les outils d’un serveur', async () => {
  const manager = fakeManager({ tools: [ping] });
  const result = await runToolEntry('@faux', '.', { registry, mcp: manager, readonly: true });
  assert.equal(result.handled, true);
  assert.match(result.output, /ping/);
  assert.equal(manager.state.calls.length, 0);
});

test('@serveur/outil JSON demande confirmation puis exécute', async () => {
  const manager = fakeManager({ tools: [ping] });
  const asked = [];
  const result = await runToolEntry('@faux/ping {}', '.', {
    registry,
    mcp: manager,
    confirm: async (name, detail) => {
      asked.push([name, detail]);
      return true;
    },
  });
  assert.equal(result.handled, true);
  assert.equal(result.output, 'appel faux/ping');
  assert.deepEqual(manager.state.calls, [{ server: 'faux', tool: 'ping', args: {} }]);
  assert.equal(asked.length, 1);
  assert.equal(asked[0][0], 'faux/ping');
  assert.match(asked[0][1], /faux\/ping/);
  assert.equal(manager.state.closed, 0, 'une connexion fournie par l’appelant reste ouverte');
});

test('un refus de confirmation n’exécute rien', async () => {
  const manager = fakeManager({ tools: [ping] });
  const result = await runToolEntry('@faux/ping {}', '.', { registry, mcp: manager, confirm: () => false });
  assert.equal(result.handled, true);
  assert.match(result.output, /Refusé/);
  assert.equal(manager.state.calls.length, 0);
});

test('sans fonction de confirmation, un appel MCP est refusé', async () => {
  const manager = fakeManager({ tools: [ping] });
  const result = await runToolEntry('@faux/ping {}', '.', { registry, mcp: manager });
  assert.match(result.output, /Refusé/);
  assert.equal(manager.state.calls.length, 0);
});

test('la lecture seule refuse un appel MCP avant même de découvrir l’outil', async () => {
  const manager = fakeManager({ tools: [] });
  const result = await runToolEntry('@faux/inconnu {"x":1}', '.', { registry, mcp: manager, readonly: true, confirm: () => true });
  assert.match(result.output, /lecture seule/);
  assert.equal(manager.state.lists, 0, 'aucune connexion ne doit être ouverte');
  assert.equal(manager.state.calls.length, 0);
});

test('un outil MCP inconnu passe par la confirmation et n’est jamais appelé', async () => {
  const manager = fakeManager({ tools: [ping] });
  let asked = 0;
  const result = await runToolEntry('@faux/fantome {"x":1}', '.', {
    registry,
    mcp: manager,
    confirm: () => {
      asked++;
      return true;
    },
  });
  assert.equal(asked, 1, 'la confirmation reste obligatoire même pour un nom inconnu');
  assert.match(result.output, /Outil inconnu/);
  assert.match(result.output, /ping/);
  assert.equal(manager.state.calls.length, 0);
});

test('sélectionner un outil MCP sans arguments affiche ses paramètres', async () => {
  const manager = fakeManager({ tools: [echo] });
  let asked = 0;
  const result = await runToolEntry('@faux/echo', '.', {
    registry,
    mcp: manager,
    confirm: () => {
      asked++;
      return true;
    },
  });
  assert.equal(result.handled, true);
  assert.match(result.output, /Paramètres/);
  assert.match(result.output, /texte \(texte, requis\)/);
  assert.match(result.output, /à répéter/);
  assert.match(result.output, /Aucune exécution/);
  assert.equal(asked, 0);
  assert.equal(manager.state.calls.length, 0);
});

test('sélectionner un outil natif sans arguments affiche ses paramètres', async () => {
  const { tools, calls } = nativeTools();
  const result = await runToolEntry('@lire', '.', { tools, registry });
  assert.equal(result.handled, true);
  assert.match(result.output, /Paramètres/);
  assert.match(result.output, /path \(texte, requis\)/);
  assert.match(result.output, /chemin du fichier/);
  assert.equal(calls.length, 0);
});

test('des arguments JSON invalides affichent le résumé sans rien exécuter', async () => {
  const { tools, calls } = nativeTools();
  const result = await runToolEntry('@lire {"path": ', '.', { tools, registry });
  assert.equal(result.handled, true);
  assert.match(result.output, /invalides/);
  assert.match(result.output, /path \(texte, requis\)/);
  assert.equal(calls.length, 0);
});

test('un outil natif en lecture s’exécute sans confirmation', async () => {
  const { tools, calls } = nativeTools();
  const result = await runToolEntry('@lire {"path":"a.txt"}', '.', {
    tools,
    registry,
    confirm: () => {
      throw new Error('aucune confirmation attendue');
    },
  });
  assert.equal(result.output, 'lu a.txt');
  assert.deepEqual(calls, [{ name: 'lire', args: { path: 'a.txt' } }]);
});

test('un outil natif d’écriture demande confirmation et respecte la lecture seule', async () => {
  const { tools, calls } = nativeTools();
  const refused = await runToolEntry('@ecrire {"path":"a","content":"b"}', '.', { tools, registry, confirm: () => false });
  assert.match(refused.output, /Refusé/);
  assert.equal(calls.length, 0);

  const readOnly = await runToolEntry('@ecrire {"path":"a","content":"b"}', '.', {
    tools,
    registry,
    readonly: true,
    confirm: () => true,
  });
  assert.match(readOnly.output, /lecture seule/);
  assert.equal(calls.length, 0);

  const ok = await runToolEntry('@ecrire {"path":"a","content":"b"}', '.', { tools, registry, confirm: () => true });
  assert.equal(ok.output, 'écrit a');
  assert.equal(calls.length, 1);
});

test('un @ inconnu ou un @fichier laisse la main au reste du chat', async () => {
  const { tools } = nativeTools();
  for (const text of ['@inconnu', '@src/cli.js', '@', 'salut @lire', '']) {
    const result = await runToolEntry(text, '.', { tools, registry });
    assert.equal(result.handled, false, text);
    assert.equal(result.output, '');
  }
});

test('un serveur désactivé n’est ni listé ni joignable', async () => {
  const { tools } = nativeTools();
  const result = await runToolEntry('@coupe/x {}', '.', { tools, registry, confirm: () => true });
  assert.equal(result.handled, false);
});

test('un serveur MCP en erreur le dit sans planter', async () => {
  const manager = fakeManager({ tools: [], error: 'connexion refusée' });
  const result = await runToolEntry('@faux', '.', { registry, mcp: manager });
  assert.equal(result.handled, true);
  assert.match(result.output, /connexion refusée/);
});

test('ferme la connexion MCP qu’il a ouverte lui-même', async () => {
  const manager = fakeManager({ tools: [ping] });
  const result = await runToolEntry('@faux/ping {}', '.', { registry, mcp: () => manager, confirm: () => true });
  assert.equal(result.output, 'appel faux/ping');
  assert.equal(manager.state.closed, 1);
});
