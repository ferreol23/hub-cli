import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run, which, npmGlobalDir, stripAnsi, ensureDir } from '../util.js';

// Fusionne l'historique en un seul prompt (les CLI sont sans mémoire entre deux appels)
export function flatten(messages) {
  if (messages.length === 1) return messages[0].content;
  const lines = ['Voici la conversation jusqu\'ici.', ''];
  for (const m of messages) lines.push(`[${m.role === 'user' ? 'Moi' : 'Toi'}] ${m.content}`, '');
  lines.push('Réponds uniquement au dernier message de [Moi], sans répéter le reste.');
  return lines.join('\n');
}

function firstExisting(...files) {
  return files.find((f) => f && fs.existsSync(f)) || null;
}

export function opencodeBin() {
  return (
    firstExisting(path.join(npmGlobalDir(), 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe')) ||
    which('opencode')
  );
}

function codexLaunch() {
  const js = firstExisting(path.join(npmGlobalDir(), 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
  if (js) return { cmd: process.execPath, pre: [js] };
  const exe = which('codex');
  // npm shims (.cmd) cannot be spawned without a shell; use the script they point to.
  const shimmed = exe && /\.(cmd|bat)$/i.test(exe) && firstExisting(path.join(path.dirname(exe), 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
  if (shimmed) return { cmd: process.execPath, pre: [shimmed] };
  return exe ? { cmd: exe, pre: [] } : null;
}

function claudeBin() {
  return which('claude');
}

const NOT_INSTALLED = (name) => new Error(`${name} n'est pas installé ou introuvable dans le PATH`);

// Retire les avertissements de connexion qui ne sont pas la réponse
function cleanClaude(s) {
  return stripAnsi(s)
    .split(/\r?\n/)
    .filter((l) => !/^Warning: this sign-in ends|^not move those dates/.test(l.trim()))
    .join('\n')
    .trim();
}

export const opencode = {
  id: 'oc',
  label: 'OpenCode',
  kind: 'cli',
  auth: 'compte OpenCode',
  async status() {
    const bin = opencodeBin();
    if (!bin) return { ok: false, detail: 'non installé' };
    const models = await this.models();
    return models.length
      ? { ok: true, detail: `${models.length} modèles` }
      : { ok: false, detail: 'aucun modèle (opencode auth login)' };
  },
  async models() {
    const bin = opencodeBin();
    if (!bin) return [];
    try {
      const r = await run(bin, ['models'], { timeoutMs: 60000 });
      return stripAnsi(r.stdout)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^[\w.-]+\/[\w.:@#-]+$/.test(l))
        .map((id) => ({ id, note: id.endsWith('-free') ? 'gratuit' : '' }));
    } catch {
      return [];
    }
  },
  // mode : readonly | write | full. OpenCode demande sinon une validation qu'un mode sans clavier ne peut pas donner.
  async agent(model, task, { cwd, mode = 'write', onOutput } = {}) {
    const bin = opencodeBin();
    if (!bin) throw NOT_INSTALLED('opencode');
    // readonly : l'agent « plan » d'OpenCode refuse les éditions ; sans lui, OpenCode écrit même sans --auto
    const args = ['run', '-m', model];
    if (mode === 'readonly') args.push('--agent', 'plan');
    else args.push('--auto');
    args.push(task);
    const r = await run(bin, args, { cwd, onStdout: (d) => onOutput?.(stripAnsi(d)), timeoutMs: 1800000 });
    const out = stripAnsi(r.stdout).replace(/^\s*>\s.*\n/, '').trim();
    if (r.code !== 0 && !out) throw new Error(stripAnsi(r.stderr).trim() || `opencode a échoué (code ${r.code})`);
    return out;
  },
  async ask(model, messages, { cwd, onToken, signal, mode = 'readonly' } = {}) {
    const bin = opencodeBin();
    if (!bin) throw NOT_INSTALLED('opencode');
    let text = '';
    let buf = '';
    const err = [];
    const handle = (line) => {
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      if (ev.type === 'text' && ev.part?.text) {
        text += ev.part.text;
        onToken?.(ev.part.text);
      } else if (ev.type === 'error') {
        err.push(ev.error?.data?.message || ev.error?.message || JSON.stringify(ev.error || ev));
      }
    };
    const args = ['run', '-m', model, '--format', 'json'];
    if (mode === 'readonly') args.push('--agent', 'plan');
    else if (mode === 'full') args.push('--auto');
    args.push(flatten(messages));
    const r = await run(bin, args, {
      cwd, signal,
      onStdout: (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          handle(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
      },
    });
    if (buf.trim()) handle(buf);
    if (!text) throw new Error(err.join('\n') || stripAnsi(r.stderr).trim() || `opencode a échoué (code ${r.code})`);
    return text.trim();
  },
};

export const codex = {
  id: 'codex',
  label: 'Codex (ChatGPT)',
  kind: 'cli',
  auth: 'compte ChatGPT',
  async status() {
    const l = codexLaunch();
    if (!l) return { ok: false, detail: 'non installé' };
    const r = await run(l.cmd, [...l.pre, 'login', 'status'], { timeoutMs: 30000 });
    const out = stripAnsi(r.stdout + r.stderr).trim();
    return /logged in/i.test(out)
      ? { ok: true, detail: out.split('\n')[0] }
      : { ok: false, detail: 'non connecté (hub-cli login codex)' };
  },
  async models() {
    let cfg = '';
    try {
      const t = fs.readFileSync(path.join(os.homedir(), '.codex', 'config.toml'), 'utf8');
      cfg = (t.match(/^\s*model\s*=\s*"([^"]+)"/m) || [])[1] || '';
    } catch {
      /* pas de config */
    }
    let cached = [];
    try {
      const data = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.codex', 'models_cache.json'), 'utf8'));
      cached = (data.models || []).filter((m) => typeof m.slug === 'string').map((m) => ({
        id: m.slug, displayName: m.display_name || m.slug,
        contextWindow: m.context_window,
        efforts: (m.supported_reasoning_levels || []).map((level) => level.effort).filter(Boolean),
        effortDescriptions: Object.fromEntries((m.supported_reasoning_levels || []).map((level) => [level.effort, level.description])),
      }));
    } catch { /* métadonnées locales facultatives */ }
    const selected = cached.find((m) => m.id === cfg);
    return [{ ...selected, id: 'default', displayName: 'Modèle par défaut', note: cfg ? `modèle de ta config : ${cfg}` : 'modèle par défaut de Codex' }, ...cached];
  },
  async agent(model, task, { cwd, mode = 'write', onOutput } = {}) {
    const l = codexLaunch();
    if (!l) throw NOT_INSTALLED('codex');
    const sandbox = { readonly: 'read-only', write: 'workspace-write', full: 'danger-full-access' }[mode];
    const args = [...l.pre, 'exec', '--skip-git-repo-check', '-s', sandbox];
    if (model && model !== 'default') args.push('-m', model);
    args.push('-');
    const r = await run(l.cmd, args, { cwd, input: task, onStderr: (d) => onOutput?.(stripAnsi(d)), timeoutMs: 1800000 });
    const out = stripAnsi(r.stdout).trim();
    if (r.code !== 0 && !out) throw new Error(stripAnsi(r.stderr).trim().split('\n').slice(-6).join('\n') || `codex a échoué (code ${r.code})`);
    return out;
  },
  async ask(model, messages, { cwd, signal, reasoningEffort, mode = 'readonly' } = {}) {
    const l = codexLaunch();
    if (!l) throw NOT_INSTALLED('codex');
    const outDir = ensureDir(path.join(os.tmpdir(), 'hub-cli'));
    const outFile = path.join(outDir, `codex-${process.pid}-${Date.now()}.txt`);
    const sandbox = { readonly: 'read-only', write: 'workspace-write', full: 'danger-full-access' }[mode] || 'read-only';
    const args = [...l.pre, 'exec', '--skip-git-repo-check', '--ephemeral', '-s', sandbox, '-o', outFile];
    if (reasoningEffort) args.push('-c', `model_reasoning_effort=${JSON.stringify(reasoningEffort)}`);
    if (model && model !== 'default') args.push('-m', model);
    args.push('-');
    const r = await run(l.cmd, args, { cwd, input: flatten(messages), signal });
    let text = '';
    try {
      text = fs.readFileSync(outFile, 'utf8').trim();
      fs.rmSync(outFile, { force: true });
    } catch {
      /* repli sur stdout */
    }
    if (!text) text = stripAnsi(r.stdout).trim();
    if (!text || r.code !== 0) {
      throw new Error(stripAnsi(r.stderr).trim().split('\n').slice(-6).join('\n') || text || `codex a échoué (code ${r.code})`);
    }
    return text;
  },
};

export const claude = {
  id: 'claude',
  label: 'Claude Code',
  kind: 'cli',
  auth: 'compte Claude',
  async status() {
    const bin = claudeBin();
    if (!bin) return { ok: false, detail: 'non installé' };
    const r = await run(bin, ['auth', 'status'], { timeoutMs: 30000 });
    try {
      const j = JSON.parse(r.stdout);
      if (!j.loggedIn) return { ok: false, detail: 'non connecté (hub-cli login claude)' };
      const exp = j.loginExpiresAt ? ` · connexion jusqu'au ${j.loginExpiresAt.slice(0, 10)}` : '';
      return { ok: true, detail: `${j.email || 'connecté'}${exp}` };
    } catch {
      return { ok: false, detail: 'état illisible' };
    }
  },
  async models() {
    return [
      { id: 'sonnet', note: 'alias Claude Code' },
      { id: 'opus', note: 'alias Claude Code' },
      { id: 'haiku', note: 'alias Claude Code' },
    ];
  },
  async agent(model, task, { cwd, mode = 'write', onOutput } = {}) {
    const bin = claudeBin();
    if (!bin) throw NOT_INSTALLED('claude');
    const perm = { readonly: 'plan', write: 'acceptEdits', full: 'bypassPermissions' }[mode];
    const r = await run(bin, ['-p', '--model', model, '--permission-mode', perm], {
      cwd,
      input: task,
      onStdout: (d) => onOutput?.(cleanClaude(d) + '\n'),
      timeoutMs: 1800000,
    });
    const out = cleanClaude(r.stdout);
    if (r.code !== 0 || !out) throw new Error(out || cleanClaude(r.stderr) || `claude a échoué (code ${r.code})`);
    return out;
  },
  async ask(model, messages, { cwd, signal, mode = 'readonly' } = {}) {
    const bin = claudeBin();
    if (!bin) throw NOT_INSTALLED('claude');
    const permission = { readonly: 'plan', write: 'acceptEdits', full: 'bypassPermissions' }[mode] || 'plan';
    const r = await run(bin, ['-p', '--model', model, '--permission-mode', permission], { cwd, signal, input: flatten(messages) });
    const out = cleanClaude(r.stdout);
    if (r.code !== 0 || !out) throw new Error(out || cleanClaude(r.stderr) || `claude a échoué (code ${r.code})`);
    return out;
  },
};

export const higgsfield = {
  id: 'higgsfield',
  label: 'Higgsfield',
  kind: 'media',
  auth: 'compte Higgsfield',
  async status() {
    if (!which('higgsfield')) return { ok: false, detail: 'non installé' };
    const r = await run('powershell.exe', ['-NoProfile', '-Command', 'higgsfield account status'], { timeoutMs: 30000 });
    const out = stripAnsi(r.stdout).trim();
    return r.code === 0 && out ? { ok: true, detail: out.split('\n')[0] } : { ok: false, detail: 'non connecté (hub-cli login higgsfield)' };
  },
  async models() {
    return [];
  },
};
