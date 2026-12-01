import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { IS_WIN } from '../util.js';

// Pourquoi cette commande : `opencode mcp list` et `opencode mcp add` lancent chacun un jeu complet de serveurs MCP
// pour les tester, et ne les ferment pas. Après une dizaine d'appels, on a une dizaine d'exemplaires de chaque
// serveur (plusieurs Go de mémoire). On ne peut pas savoir lequel est « le bon » : la seule méthode sûre est de
// tout fermer, puis de demander UN rechargement, qui relance un seul exemplaire de chaque serveur.

function listProcesses() {
  const ps =
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine,WorkingSetSize | ConvertTo-Json -Compress';
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) throw new Error('Impossible de lister les processus : ' + (r.stderr || '').trim().split('\n')[0]);
  const data = JSON.parse(r.stdout || '[]');
  return Array.isArray(data) ? data : [data];
}

// Mots qui reconnaissent un serveur dans une ligne de commande : le programme, un paquet, un script
export function signatures(cfg) {
  const out = new Set();
  if (cfg.command) out.add(path.basename(cfg.command.replace(/\\/g, '/')).replace(/\.exe$/i, '').toLowerCase());
  for (const a of cfg.args || []) {
    if (/^@[\w.-]+\/[\w.-]+/.test(a)) out.add(a.replace(/@latest$/, '').toLowerCase());
    else if (/\.(mjs|js|py|bat|cmd)$/i.test(a.replace(/\\/g, '/'))) out.add(path.basename(a.replace(/\\/g, '/')).toLowerCase());
    else if (/^mcp[-\w]*$/i.test(a)) out.add(a.toLowerCase());
  }
  for (const generic of ['node', 'npx', 'cmd', 'uvx', 'python', 'uv']) out.delete(generic);
  return [...out];
}

export function planCleanup(servers) {
  if (!IS_WIN) throw new Error("hub-cli mcp cleanup ne gère que Windows pour l'instant");
  const procs = listProcesses();
  const byPid = new Map(procs.map((p) => [p.ProcessId, p]));
  const children = new Map();
  for (const p of procs) children.set(p.ParentProcessId, [...(children.get(p.ParentProcessId) || []), p]);
  const isOpenCode = (p) => p && /^opencode(-cli)?\.exe$/i.test(p.Name);
  const tree = (root) => [root, ...(children.get(root.ProcessId) || []).flatMap(tree)];

  const plan = [];
  for (const [name, cfg] of Object.entries(servers)) {
    const sigs = signatures(cfg);
    if (!sigs.length) continue;
    // Racine = lancée directement par le service OpenCode et reconnue comme ce serveur
    const roots = procs.filter((p) => isOpenCode(byPid.get(p.ParentProcessId)) && p.CommandLine && sigs.some((s) => p.CommandLine.toLowerCase().includes(s)));
    if (!roots.length) continue;
    const all = roots.flatMap(tree);
    plan.push({ name, roots: roots.map((r) => r.ProcessId), instances: roots.length, processes: all.length, bytes: all.reduce((n, p) => n + (p.WorkingSetSize || 0), 0) });
  }
  return plan;
}

export function runCleanup(plan) {
  let killed = 0;
  for (const item of plan) {
    for (const pid of item.roots) {
      const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, encoding: 'utf8' });
      if (r.status === 0) killed++;
    }
  }
  return killed;
}

// Un seul rechargement : OpenCode relance alors un exemplaire de chaque serveur
export function reloadOpenCode(bin) {
  const r = spawnSync(bin, ['reload'], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  return r.status === 0;
}
