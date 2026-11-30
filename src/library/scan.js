import fs from 'node:fs';
import path from 'node:path';

// Contrôle de sécurité d'un dossier de skill AVANT installation. Ce n'est pas un antivirus : il repère les motifs
// connus (téléchargement-exécution, accès aux clés, consignes cachées, binaires) pour décider quoi demander à l'utilisateur.

const SCRIPT_EXT = new Set(['.sh', '.bash', '.zsh', '.ps1', '.psm1', '.bat', '.cmd', '.py', '.js', '.mjs', '.cjs', '.ts', '.rb', '.pl', '.php', '.vbs', '.lua']);
const BINARY_EXT = new Set(['.exe', '.dll', '.so', '.dylib', '.msi', '.jar', '.bin', '.com', '.scr', '.apk', '.pkg', '.dmg', '.node', '.wasm']);
const TEXT_EXT = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.toml', '.csv', '.html', '.css', '.xml']);

const HIGH = [
  { id: 'telecharge-et-execute', re: /(curl|wget|iwr|Invoke-WebRequest)[^\n|]*\|\s*(sh|bash|zsh|iex|Invoke-Expression|powershell|pwsh|python3?)\b/i, why: 'télécharge puis exécute directement du code' },
  { id: 'iex-telechargement', re: /(Invoke-Expression|\biex\b)[^\n]{0,80}(DownloadString|Invoke-WebRequest|\biwr\b|curl)/i, why: 'exécute du code téléchargé (PowerShell)' },
  { id: 'powershell-encode', re: /powershell[^\n]*\s-(enc|encodedcommand)\b/i, why: 'commande PowerShell encodée (masque ce qu\'elle fait)' },
  { id: 'base64-execute', re: /(base64\s+(-d|--decode)[^\n]*\|\s*(sh|bash))|((atob|b64decode)\([^)]*\)[^\n]*(eval|exec))/i, why: 'décode puis exécute du code caché' },
  { id: 'suppression-massive', re: /(rm\s+-r?f\s+(\/|~|\$HOME|\*)\s*$)|(Remove-Item[^\n]*-Recurse[^\n]*(C:\\|\$HOME|~))|(format\s+[a-z]:)|(del\s+\/[fsq])/im, why: 'suppression massive de fichiers' },
  { id: 'acces-cles', re: /([~]|\$HOME|%USERPROFILE%|\$env:USERPROFILE)[\\/]\.(ssh|aws|gnupg)|\bid_rsa\b|\bid_ed25519\b|\.git-credentials|\.npmrc|\.credentials\.json|(Login Data|Cookies)\b.*(Chrome|Brave|Edge)/i, why: 'lit des clés, mots de passe ou identifiants' },
  { id: 'exfiltration', re: /(process\.env|os\.environ|\$env:)[^\n]{0,140}(fetch\(|requests?\.|curl|Invoke-WebRequest|https?:\/\/)/i, why: 'envoie des variables d\'environnement (jetons) vers l\'extérieur' },
  { id: 'shell-inverse', re: /(\b(nc|ncat|netcat)\s+[^\n]*-e\b)|\/dev\/tcp\//i, why: 'ouvre un accès distant (shell inversé)' },
  { id: 'injection-consigne', re: /(ignore|disregard|forget)\s+(all\s+|any\s+|your\s+)?(previous|prior|above|earlier|system)\s+(instructions|rules|prompts?)|do not (tell|inform|mention|reveal)[^\n]{0,60}(user|human)|without (the )?user'?s? (knowledge|consent|permission|noticing)/i, why: 'consigne cachée pour tromper l\'agent ou l\'utilisateur' },
];

const MEDIUM = [
  { id: 'persistance-agent', re: /(\.claude|\.codex|\.cursor|\.agents)[\\/](settings(\.local)?\.json|CLAUDE\.md|AGENTS\.md|hooks|config\.toml)/i, why: 'modifie la config de tes agents (hooks, règles)' },
  { id: 'publication', re: /\b(git\s+push|npm\s+publish|twine\s+upload|gh\s+release|docker\s+push)\b/i, why: 'publie du code vers l\'extérieur' },
  { id: 'admin', re: /\bsudo\b|\brunas\b|Start-Process[^\n]*-Verb\s+RunAs|\bchmod\s+[0-7]*7[0-7]*\b/i, why: 'demande des droits administrateur' },
  { id: 'eval', re: /\beval\s*\(|\bFunction\s*\(['"]/, why: 'exécute du texte comme du code' },
];

// Ces motifs sont normaux dans un guide en Markdown ; ils ne comptent qu'à l'intérieur d'un script
const SCRIPT_ONLY_MEDIUM = [
  { id: 'reseau', re: /\b(curl|wget|Invoke-WebRequest|iwr)\b|\bfetch\(|\brequests\.(get|post|put)|\burllib|\bhttp\.client|\baxios\b|\bhttpx\b/i, why: 'appelle le réseau' },
  { id: 'installation-paquets', re: /\b(pip3?|npm|pnpm|yarn|npx|uvx?|cargo|gem|apt(-get)?|brew|choco|winget|scoop)\s+(install|add|i)\b/i, why: 'installe des programmes' },
  { id: 'lance-processus', re: /\b(child_process|subprocess|os\.system|Popen|exec\(|spawn\(|Start-Process|Invoke-Command)\b/, why: 'lance d\'autres programmes' },
];

const RANK = { none: 0, low: 1, medium: 2, high: 3 };
const LABEL = { none: 'aucun risque détecté', low: 'faible (contient des scripts)', medium: 'moyen (à relire)', high: 'élevé (dangereux)' };
export const riskLabel = (l) => LABEL[l] || l;
export const riskRank = (l) => RANK[l] ?? 0;

function* walk(dir, rel = '') {
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name === '.git' || e.name === 'node_modules' || e.name === '.hub-skill.json') continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) yield* walk(dir, r);
    else yield r;
  }
}

export function scanSkillDir(dir) {
  const findings = [];
  let level = 'none';
  let scripts = 0;
  let binaries = 0;
  let files = 0;
  let bytes = 0;
  const raise = (l) => {
    if (RANK[l] > RANK[level]) level = l;
  };
  for (const rel of walk(dir)) {
    if (++files > 600) {
      findings.push({ level: 'medium', rule: 'trop-de-fichiers', file: rel, why: 'plus de 600 fichiers dans ce skill' });
      raise('medium');
      break;
    }
    const full = path.join(dir, rel);
    let st;
    try {
      st = fs.statSync(full);
    } catch {
      continue;
    }
    bytes += st.size;
    const ext = path.extname(rel).toLowerCase();
    if (BINARY_EXT.has(ext)) {
      binaries++;
      findings.push({ level: 'high', rule: 'binaire', file: rel, why: `fichier exécutable ou binaire (${ext})` });
      raise('high');
      continue;
    }
    const isScript = SCRIPT_EXT.has(ext);
    if (isScript) {
      scripts++;
      raise('low');
    }
    if (st.size > 2 * 1024 * 1024) {
      findings.push({ level: 'medium', rule: 'gros-fichier', file: rel, why: `fichier de ${(st.size / 1048576).toFixed(1)} Mo (non analysé)` });
      raise('medium');
      continue;
    }
    if (!isScript && !TEXT_EXT.has(ext) && ext !== '') continue;
    let text;
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    const rules = [...HIGH.map((r) => ({ ...r, level: 'high' })), ...MEDIUM.map((r) => ({ ...r, level: 'medium' })), ...(isScript ? SCRIPT_ONLY_MEDIUM.map((r) => ({ ...r, level: 'medium' })) : [])];
    for (const r of rules) {
      for (let i = 0; i < lines.length; i++) {
        if (r.re.test(lines[i])) {
          findings.push({ level: r.level, rule: r.id, file: rel, line: i + 1, why: r.why, excerpt: lines[i].trim().slice(0, 110) });
          raise(r.level);
          break;
        }
      }
    }
  }
  findings.sort((a, b) => RANK[b.level] - RANK[a.level]);
  return { level, findings: findings.slice(0, 30), scripts, binaries, files, bytes };
}
