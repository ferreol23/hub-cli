import fs from 'node:fs';
import { color, OK, KO, WARN, pad, fmtMs, run, stripAnsi } from '../util.js';
import { loadMcp, saveMcp, MCP_FILE, maskHeaders, discoverExternal } from './config.js';
import { McpManager } from './manager.js';

const describe = (s) => (s.url ? `${s.url}${s.headers ? '  [' + maskHeaders(s.headers) + ']' : ''}` : `${s.command} ${(s.args || []).join(' ')}`.trim());

export async function cmdMcp(args, opencodeBin) {
  const sub = args._[0] || 'list';
  const cfg = loadMcp();
  cfg.servers ||= {};

  if (sub === 'list' || sub === 'ls') {
    const names = Object.keys(cfg.servers);
    if (!names.length) return console.log(color.dim('  Aucun serveur MCP. hub-cli mcp import  (reprend ceux de Claude et Codex)  ·  hub-cli mcp add <nom> -- <commande>'));
    const mgr = new McpManager(cfg);
    const rows = await Promise.all(
      names.map(async (n) => {
        if (cfg.servers[n].disabled) return { n, state: color.dim('désactivé') };
        const t0 = Date.now();
        try {
          const tools = await mgr.tools({ only: n });
          return mgr.errors[n] ? { n, state: `${KO} ${color.red(mgr.errors[n].slice(0, 90))}` } : { n, state: `${OK} ${tools.length} outils ${color.dim(fmtMs(Date.now() - t0))}` };
        } catch (e) {
          return { n, state: `${KO} ${e.message}` };
        }
      }),
    );
    await mgr.closeAll();
    for (const { n, state } of rows) console.log(`  ${pad(color.bold(n), 24)} ${pad(state, 36)} ${color.dim(describe(cfg.servers[n]).slice(0, 70))}`);
    console.log(color.dim(`\n  config : ${MCP_FILE}`));
    return;
  }

  if (sub === 'tools') {
    const mgr = new McpManager(cfg);
    const only = args._[1];
    const tools = await mgr.tools({ only });
    for (const t of tools) console.log(`  ${pad(color.bold(t.server + '.' + t.name), 46)} ${color.dim(t.description.slice(0, 80))}`);
    for (const [n, e] of Object.entries(mgr.errors)) console.log(`  ${KO} ${n} : ${e}`);
    console.log(color.dim(`\n  ${tools.length} outils`));
    await mgr.closeAll();
    return;
  }

  if (sub === 'call') {
    const [, server, tool, json] = args._;
    if (!server || !tool) throw new Error('hub-cli mcp call <serveur> <outil> \'{"argument":"valeur"}\'');
    const mgr = new McpManager(cfg);
    try {
      console.log(await mgr.call(server, tool, json ? JSON.parse(json) : {}));
    } finally {
      await mgr.closeAll();
    }
    return;
  }

  if (sub === 'add') {
    const name = args._[1];
    if (!name) throw new Error('hub-cli mcp add <nom> --url <adresse> [--header Nom=valeur]   ou   hub-cli mcp add <nom> -- <commande> <args>');
    const sep = args.rest || [];
    const server = args.flags.url ? { url: args.flags.url } : { command: sep[0] || args._[2], args: sep.length ? sep.slice(1) : args._.slice(3) };
    if (!server.url && !server.command) throw new Error('Il manque --url ou la commande après --');
    for (const h of args.flags.headers || []) (server.headers ||= {})[h.slice(0, h.indexOf('='))] = h.slice(h.indexOf('=') + 1);
    for (const e of args.flags.envs || []) (server.env ||= {})[e.slice(0, e.indexOf('='))] = e.slice(e.indexOf('=') + 1);
    cfg.servers[name] = server;
    saveMcp(cfg);
    console.log(`${OK} ${name} ajouté. Test : hub-cli mcp tools ${name}`);
    return;
  }

  if (sub === 'remove' || sub === 'rm') {
    const name = args._[1];
    if (!cfg.servers[name]) throw new Error(`Serveur inconnu : ${name}`);
    delete cfg.servers[name];
    saveMcp(cfg);
    return console.log(`${OK} ${name} retiré`);
  }

  if (sub === 'disable' || sub === 'enable') {
    const name = args._[1];
    if (!cfg.servers[name]) throw new Error(`Serveur inconnu : ${name}`);
    cfg.servers[name].disabled = sub === 'disable' ? true : undefined;
    saveMcp(cfg);
    return console.log(`${OK} ${name} ${sub === 'disable' ? 'désactivé' : 'activé'}`);
  }

  if (sub === 'import') {
    const found = discoverExternal();
    let added = 0;
    for (const f of found) {
      const have = cfg.servers[f.name];
      if (have) {
        // Même nom dans plusieurs projets : on garde la version qui a un en-tête d'accès
        if (f.server.headers && !have.headers && f.server.url === have.url) {
          cfg.servers[f.name] = f.server;
          added++;
          console.log(`  ${OK} ${pad(f.name, 22)} ${color.dim('version avec en-tête d\'accès (' + f.from + ')')}`);
        } else console.log(`  ${color.dim('= ' + f.name + ' (déjà là, source ' + f.from + ')')}`);
        continue;
      }
      cfg.servers[f.name] = f.server;
      added++;
      console.log(`  ${OK} ${pad(f.name, 22)} ${color.dim('depuis ' + f.from + ' · ' + describe(f.server).slice(0, 60))}`);
    }
    if (added) saveMcp(cfg);
    console.log(`\n  ${added} serveur(s) importé(s). Les connecteurs de ton compte claude.ai (Gmail, Notion, Drive…) ne sont pas sur le PC : ils ne peuvent pas être repris.`);
    return;
  }

  if (sub === 'sync') {
    // Pousse la config vers OpenCode avec sa propre commande (il garde sa config intacte)
    const have = stripAnsi((await run(opencodeBin, ['mcp', 'list'], { timeoutMs: 60000 })).stdout);
    for (const [name, s] of Object.entries(cfg.servers)) {
      if (s.disabled) continue;
      if (new RegExp(`(^|\\s)${name}(\\s|$)`, 'm').test(have)) {
        console.log(`  ${color.dim('= ' + name + ' (déjà dans OpenCode)')}`);
        continue;
      }
      if (s.headers && !args.flags.all) {
        console.log(`  ${WARN} ${name} : contient un en-tête d'accès, non copié (ajoute --all pour l'envoyer à OpenCode)`);
        continue;
      }
      const a = ['mcp', 'add', '--global'];
      if (s.url) a.push('--url', s.url);
      for (const [k, v] of Object.entries(s.headers || {})) a.push('--header', `${k}=${v}`);
      for (const [k, v] of Object.entries(s.env || {})) a.push('--env', `${k}=${v}`);
      a.push(name);
      if (s.command) a.push('--', s.command, ...(s.args || []));
      const r = await run(opencodeBin, a, { timeoutMs: 60000 });
      console.log(r.code === 0 ? `  ${OK} ${name} → OpenCode` : `  ${KO} ${name} : ${stripAnsi(r.stderr || r.stdout).trim().split('\n')[0]}`);
    }
    return;
  }

  throw new Error('Sous-commandes mcp : list, tools [serveur], call, add, remove, enable, disable, import, sync');
}
