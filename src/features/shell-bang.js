import { spawn } from 'node:child_process';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { stripAnsi } from '../util.js';

const MAX_BYTES = 20 * 1024;
const TIMEOUT = 60_000;
const system32 = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32') : null;

export function runBang(line, cwd) {
  if (!line.startsWith('!') || !line.slice(1).trim()) {
    return Promise.resolve({ output: 'Écris ! suivi d’une commande PowerShell.', code: 1 });
  }
  const script = [
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)',
    '$OutputEncoding = [Console]::OutputEncoding',
    line.slice(1),
    'if ($?) { exit 0 }',
    'if ($LASTEXITCODE) { exit $LASTEXITCODE }',
    'exit 1',
  ].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const command = `. ([ScriptBlock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encoded}'))))`;
  const executable = system32 ? path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'pwsh';

  return new Promise((resolve) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
      cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    const chunks = [];
    let size = 0;
    let truncated = false;
    function capture(chunk) {
      const kept = chunk.subarray(0, MAX_BYTES - size);
      if (kept.length) chunks.push(kept);
      size += kept.length;
      truncated ||= kept.length < chunk.length;
    }
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);

    function finish(code, note = '') {
      clearTimeout(timer);
      const suffix = `${truncated ? '\n[… sortie tronquée]' : ''}${note}`;
      const limit = MAX_BYTES - Buffer.byteLength(suffix);
      const buffer = Buffer.concat(chunks, size);
      const decoder = new TextDecoder();
      const text = decoder.decode(buffer.subarray(0, limit), { stream: truncated || size > limit });
      // Le remplacement d'une séquence invalide peut prendre plus d'octets que la source.
      const clean = Buffer.from(stripAnsi(text), 'utf8');
      resolve({ output: new TextDecoder().decode(clean.subarray(0, limit), { stream: clean.length > limit }) + suffix, code });
    }

    const timer = setTimeout(() => {
      if (system32 && child.pid) {
        const terminator = spawn(path.join(system32, 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], {
          stdio: 'ignore', windowsHide: true,
        });
        terminator.on('error', () => child.kill());
        terminator.on('exit', (code) => { if (code !== 0) child.kill(); });
        terminator.unref();
      } else child.kill('SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
      finish(124, '\n[Commande arrêtée après 60 s]');
    }, TIMEOUT);
    child.once('error', (error) => finish(1, `Impossible de lancer PowerShell (${error.code || 'erreur inconnue'}).`));
    child.once('close', (code) => finish(code ?? 1));
  });
}
