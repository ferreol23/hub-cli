import fs from 'node:fs';
import { color, OK, KO, WARN, pad, fmtMs, run, stripAnsi } from '../util.js';
import { loadMcp, saveMcp, MCP_FILE, maskHeaders, discoverExternal } from './config.js';
import { McpManager } from './manager.js';
import { planCleanup, runCleanup, reloadOpenCode } from './cleanup.js';
import os from 'node:os';
import path from 'node:path';

// Config d'OpenCode : celle d'un projet (--project <dossier>) ou la globale
function ocConfigFile(args) {
  if (args.flags.project) return path.join(path.resolve(args.flags.project), '.opencode', 'opencode.json');
  return path.join(os.homedir(), '.config', 'opencode', 'opencode.json');
}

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

  if (sub === 'cleanup') {
    // Ferme TOUS les serveurs MCP lancés par OpenCode, puis un seul rechargement en relance un de chaque
    const plan = planCleanup(Object.fromEntries(Object.entries(cfg.servers).filter(([, s]) => !s.url)));
    if (!plan.length) return console.log(`  ${OK} aucun serveur MCP d'OpenCode en cours : rien à nettoyer`);
    let total = 0;
    let extra = 0;
    for (const p of plan) {
      total += p.bytes;
      extra += Math.max(0, p.instances - 1);
      console.log(`  ${pad(color.bold(p.name), 18)} ${p.instances} exemplaire(s) ${color.muted(`(${p.processes} processus, ${Math.round(p.bytes / 1048576)} Mo)`)}`);
    }
    if (args.flags.dry) return console.log(color.muted(`\n  simulation : ${Math.round(total / 1048576)} Mo concernés, dont ${extra} exemplaire(s) en trop. Sans --dry : tout est fermé, puis OpenCode recharge et relance UN exemplaire de chaque.`));
    const killed = runCleanup(plan);
    console.log(`\n  ${OK} ${killed} exemplaire(s) fermé(s), environ ${Math.round(total / 1048576)} Mo libérés`);
    if (args.flags['no-reload']) return console.log(color.muted('  OpenCode n\'a pas été rechargé : lance « opencode reload » pour reconnecter les serveurs.'));
    console.log(reloadOpenCode(opencodeBin) ? `  ${OK} OpenCode rechargé : un seul exemplaire de chaque serveur est relancé` : `  ${WARN} rechargement impossible : lance « opencode reload » toi-même`);
    return;
  }

  if (sub === 'unsync') {
    // Retire de la config d'OpenCode les serveurs que hub-cli connaît (sauvegarde d'abord)
    const file = ocConfigFile(args);
    if (!fs.existsSync(file)) return console.log(color.muted(`  ${file} n'existe pas : rien à retirer`));
    const oc = JSON.parse(fs.readFileSync(file, 'utf8'));
    const have = oc.mcp?.servers || {};
    const names = Object.keys(have).filter((n) => n in cfg.servers);
    if (!names.length) return console.log(color.muted('  aucun serveur de hub-cli dans cette config'));
    fs.copyFileSync(file, file + '.avant-unsync.bak');
    for (const n of names) delete have[n];
    if (!Object.keys(have).length) delete oc.mcp.servers;
    if (oc.mcp && !Object.keys(oc.mcp).length) delete oc.mcp;
    fs.writeFileSync(file, JSON.stringify(oc, null, 2) + '\n', 'utf8');
    console.log(`  ${OK} ${names.length} serveur(s) retiré(s) de ${file}  ${color.muted('(sauvegarde : .avant-unsync.bak)')}`);
    console.log(color.muted('  Ensuite : hub-cli mcp cleanup  pour fermer ce qui tourne encore.'));
    return;
  }

  if (sub === 'sync') {
    // Pourquoi « --project » : OpenCode lance TOUS les serveurs MCP de sa config globale pour CHAQUE session ouverte
    // et ne les ferme pas (12 sessions = 12 exemplaires de chaque, plusieurs Go). Une config par projet évite ça.
    // On écrit directement le fichier (« opencode mcp add/list » lancent en plus des serveurs de test).
    const file = ocConfigFile(args);
    if (!args.flags.project && !args.flags.global) {
      throw new Error(
        "OpenCode lance ces serveurs pour chaque session et ne les ferme pas : en config globale ça remplit la mémoire.\n  Recommandé : hub-cli mcp sync --project <dossier> [serveur ...]\n  Si tu veux vraiment le global : hub-cli mcp sync --global",
      );
    }
    const only = args._.slice(1);
    let oc = {};
    if (fs.existsSync(file)) {
      try {
        oc = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch {
        throw new Error(`${file} est illisible : je n'y touche pas`);
      }
    }
    oc.mcp ||= {};
    oc.mcp.servers ||= {};
    let changed = 0;
    for (const [name, s] of Object.entries(cfg.servers)) {
      if (s.disabled || (only.length && !only.includes(name))) continue;
      if (s.headers && !args.flags.all) {
        console.log(`  ${WARN} ${name} : contient un en-tête d'accès, non copié (ajoute --all pour l'envoyer à OpenCode)`);
        continue;
      }
      const entry = s.url
        ? { type: 'remote', url: s.url, ...(s.headers ? { headers: s.headers } : {}) }
        : { type: 'local', command: [s.command, ...(s.args || [])], ...(s.env && Object.keys(s.env).length ? { environment: s.env } : {}) };
      if (JSON.stringify(oc.mcp.servers[name]) === JSON.stringify(entry)) {
        console.log(`  ${color.muted('= ' + name + ' (déjà dans OpenCode)')}`);
        continue;
      }
      oc.mcp.servers[name] = entry;
      changed++;
      console.log(`  ${OK} ${name} → OpenCode`);
    }
    if (changed) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(oc, null, 2) + '\n', 'utf8');
      console.log(color.muted(`\n  ${changed} serveur(s) écrit(s) en une fois : OpenCode recharge tout seul. S'il reste des doublons : hub-cli mcp cleanup`));
    }
    return;
  }

  throw new Error('Sous-commandes mcp : list, tools [serveur], call, add, remove, enable, disable, import, sync, cleanup');
}
