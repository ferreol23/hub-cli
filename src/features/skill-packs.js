// Packs de skills : une famille de produit (Adobe, Anima, Angular, Azure…) devient une seule ligne.
// Tout est pur : on ne touche à aucun fichier, on regroupe des entrées { id, description, repo? }.
// Utilisé par la bibliothèque (une ligne par pack) et par le chat (/adobe → les spécialités installées).

// Produits connus. Le nom doit COMMENCER par un de ces mots, entiers : « anima » ne prend pas « animation ».
const PRODUCTS = [
  { id: 'adobe', label: 'Adobe', match: /^(adobe|after-?effects|premiere|photoshop|illustrator|indesign|lightroom|acrobat|creative-cloud)(-|$)/ },
  { id: 'anima', label: 'Anima', match: /^anima(-|$)/ },
  { id: 'angular', label: 'Angular', match: /^angular(-|$)/ },
  { id: 'blender', label: 'Blender', match: /^blender(-|$)/ },
  { id: 'figma', label: 'Figma', match: /^figma(-|$)/ },
  { id: 'notion', label: 'Notion', match: /^notion(-|$)/ },
  { id: 'aws', label: 'AWS', match: /^aws(-|$)/ },
  { id: 'azure', label: 'Azure', match: /^azure(-|$)/ },
  { id: 'google-cloud', label: 'Google Cloud', match: /^(gcp|google-cloud)(-|$)/ },
  { id: 'remotion', label: 'Remotion', match: /^remotion(-|$)/ },
  { id: 'hyperframes', label: 'HyperFrames', match: /^hyperframes(-|$)/ },
  { id: 'gsap', label: 'GSAP', match: /^gsap(-|$)/ },
  { id: 'higgsfield', label: 'Higgsfield', match: /^higgsfield(-|$)/ },
  { id: 'threejs', label: 'Three.js', match: /^three-?js(-|$)/ },
  { id: 'react-native', label: 'React Native', match: /^react-native(-|$)/ },
  { id: 'react', label: 'React', match: /^react(-|$)/ },
  { id: 'nextjs', label: 'Next.js', match: /^next-?js(-|$)/ },
  { id: 'vue', label: 'Vue', match: /^vue(js)?(-|$)/ },
  { id: 'svelte', label: 'Svelte', match: /^svelte(kit)?(-|$)/ },
  { id: 'django', label: 'Django', match: /^django(-|$)/ },
  { id: 'laravel', label: 'Laravel', match: /^laravel(-|$)/ },
  { id: 'kubernetes', label: 'Kubernetes', match: /^(kubernetes|k8s)(-|$)/ },
  { id: 'terraform', label: 'Terraform', match: /^terraform(-|$)/ },
  { id: 'docker', label: 'Docker', match: /^docker(-|$)/ },
  { id: 'github', label: 'GitHub', match: /^github(-|$)/ },
  { id: 'firebase', label: 'Firebase', match: /^firebase(-|$)/ },
  { id: 'stripe', label: 'Stripe', match: /^stripe(-|$)/ },
  { id: 'unity', label: 'Unity', match: /^unity(-|$)/ },
  { id: 'unreal', label: 'Unreal', match: /^unreal(-|$)/ },
];

// Préfixes génériques : jamais une famille, même s'ils se répètent (code-review, ai-agents, test-runner…).
const GENERIC = new Set(
  ('ai api app apps agent agents analyze analyzing audit auto backend best build builder building check cli cloud code codebase content context ' +
    'create creating data database debug deep deploy design dev developer docs file find form frontend generate generating git go helper ' +
    'image llm local managing mcp memory model multi open optimize performance plan plugin product project prompt python research review ' +
    'run running security senior seo setup skill skills social sql team tech test testing tool tools ui user using ux video web workflow writing')
    .split(' '),
);

// Familles « éditeur » : un même dépôt décline ≥ 3 fois le même gabarit (x-install-auth, x-sdk-patterns, x-common-errors…).
const MIN_SIGNATURE_PREFIXES = 3; // un suffixe est une signature s'il revient avec au moins 3 préfixes du même dépôt
const MIN_FAMILY_SIGNATURES = 3; // un préfixe est une famille s'il porte au moins 3 signatures dans ce dépôt
const MIN_PACK_MEMBERS = 2;

const LABELS = {
  assemblyai: 'AssemblyAI', bamboohr: 'BambooHR', brightdata: 'Bright Data', castai: 'CAST AI', clickhouse: 'ClickHouse', clickup: 'ClickUp',
  coderabbit: 'CodeRabbit', coreweave: 'CoreWeave', customerio: 'Customer.io', deepgram: 'Deepgram', elevenlabs: 'ElevenLabs', flyio: 'Fly.io',
  klingai: 'Kling AI', langchain: 'LangChain', maintainx: 'MaintainX', mindtickle: 'MindTickle', onenote: 'OneNote', openevidence: 'OpenEvidence',
  openrouter: 'OpenRouter', oraclecloud: 'Oracle Cloud', posthog: 'PostHog', quicknode: 'QuickNode', retellai: 'Retell AI', serpapi: 'SerpApi',
  stackblitz: 'StackBlitz', techsmith: 'TechSmith', twinmind: 'TwinMind', vastai: 'Vast.ai',
};

const labelOf = (prefix) => LABELS[prefix] || prefix.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const idOf = (e) => String(e.id || '').toLowerCase();
const startsWith = (id, prefix) => id === prefix || id.startsWith(prefix + '-');

// Préfixes « éditeur » détectés dans un dépôt : Map préfixe → dépôt.
export function vendorPrefixes(entries) {
  const byRepo = new Map();
  for (const e of entries) {
    const repo = e.repo || '';
    if (!byRepo.has(repo)) byRepo.set(repo, []);
    byRepo.get(repo).push(idOf(e));
  }
  const found = new Map();
  for (const [repo, ids] of byRepo) {
    const splits = (id) => {
      const t = id.split('-');
      const out = [];
      for (let k = 1; k < t.length - 1; k++) out.push([t.slice(0, k).join('-'), t.slice(k).join('-')]); // suffixe d'au moins deux mots
      return out;
    };
    const prefixesBySuffix = new Map();
    for (const id of ids) for (const [p, s] of splits(id)) (prefixesBySuffix.get(s) || prefixesBySuffix.set(s, new Set()).get(s)).add(p);
    const signatures = new Set([...prefixesBySuffix].filter(([, ps]) => ps.size >= MIN_SIGNATURE_PREFIXES).map(([s]) => s));
    const sigsByPrefix = new Map();
    for (const id of ids) for (const [p, s] of splits(id)) if (signatures.has(s)) (sigsByPrefix.get(p) || sigsByPrefix.set(p, new Set()).get(p)).add(s);
    const candidates = [...sigsByPrefix]
      .filter(([p, sigs]) => sigs.size >= MIN_FAMILY_SIGNATURES && p.length >= 3 && !GENERIC.has(p.split('-')[0]))
      .map(([p]) => p)
      .sort((a, b) => a.split('-').length - b.split('-').length);
    for (const p of candidates) {
      if ([...found.keys()].some((q) => startsWith(p, q))) continue; // « x-core » est déjà dans la famille « x »
      if (!found.has(p)) found.set(p, repo);
    }
  }
  return found;
}

// Un skill d'un autre dépôt rejoint une famille « éditeur » s'il en donne une preuve en plus de son nom :
// sa description cite le produit, le nom du dépôt le contient (firecrawl/skills), ou ce dépôt en a plusieurs.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (e, prefix) =>
  [prefix, labelOf(prefix)].some((w) => new RegExp(`(^|[^a-z0-9])${escapeRe(w).replace(/[- ]/g, '[- ]?')}([^a-z0-9]|$)`, 'i').test(e.description || ''));
const repoHas = (e, prefix) => (e.repo || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(prefix.replace(/-/g, ''));

// Contrat : buildSkillPacks(entries) → [{ id, label, description, members }]
//  - members : les entrées d'origine (mêmes objets), triées par id ; chaque entrée est dans au plus un pack ;
//  - un pack réunit les entrées de tous les dépôts et de tous les groupes de la bibliothèque ;
//  - seules les familles d'au moins 2 skills deviennent des packs ; le reste reste une ligne simple.
export function buildSkillPacks(entries = []) {
  const vendors = vendorPrefixes(entries);
  const vendorList = [...vendors.keys()].sort((a, b) => b.length - a.length);
  const perRepo = new Map(); // « dépôt|préfixe » → nombre de skills de ce préfixe dans ce dépôt
  for (const e of entries) {
    const p = vendorList.find((v) => startsWith(idOf(e), v));
    if (p) perRepo.set(`${e.repo || ''}|${p}`, (perRepo.get(`${e.repo || ''}|${p}`) || 0) + 1);
  }
  const belongs = (e, p) => (e.repo || '') === vendors.get(p) || mentions(e, p) || repoHas(e, p) || perRepo.get(`${e.repo || ''}|${p}`) >= 2;
  const buckets = new Map();
  const put = (key, meta, e) => {
    if (!buckets.has(key)) buckets.set(key, { ...meta, members: [] });
    buckets.get(key).members.push(e);
  };
  for (const e of entries) {
    const id = idOf(e);
    const product = PRODUCTS.find((p) => p.match.test(id));
    if (product) {
      put(product.id, { id: product.id, label: product.label, kind: 'product' }, e);
      continue;
    }
    const prefix = vendorList.find((p) => startsWith(id, p) && belongs(e, p));
    if (prefix) put(prefix, { id: prefix, label: labelOf(prefix), kind: 'vendor' }, e);
  }
  return [...buckets.values()]
    .filter((p) => p.members.length >= MIN_PACK_MEMBERS)
    .map((p) => {
      const members = [...p.members].sort((a, b) => idOf(a).localeCompare(idOf(b)));
      const names = members.slice(0, 4).map(idOf).join(', ');
      return { id: p.id, label: p.label, kind: p.kind, description: `Pack ${p.label} : ${members.length} skills (${names}${members.length > 4 ? ', …' : ''})`, members };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

// id d'un membre → son pack
export function packIndex(packs) {
  const m = new Map();
  for (const p of packs) for (const e of p.members) m.set(idOf(e), p);
  return m;
}

export const packOf = (packs, id) => packIndex(packs).get(String(id || '').toLowerCase()) || null;

// /adobe, « Adobe », « pack:adobe » → le pack
export function findPack(packs, name) {
  const k = String(name || '').toLowerCase().replace(/^\/|^pack:/, '').trim();
  return packs.find((p) => p.id === k || p.label.toLowerCase() === k) || null;
}

// Ce qu'il reste à installer d'un pack, et où il en est (installé, partiel, rien).
export function packStatus(pack, installedIds = new Set()) {
  const missing = pack.members.filter((e) => !installedIds.has(e.id));
  const installed = pack.members.length - missing.length;
  return { installed, total: pack.members.length, missing, state: !missing.length ? 'all' : installed ? 'partial' : 'none' };
}

// Liste d'entrées (résultat de recherche) → lignes : un membre trouvé fait apparaître son pack entier, une seule fois,
// à la place du premier membre trouvé. Les lignes simples restent les entrées d'origine.
export function collapseToPacks(entries, index) {
  const seen = new Set();
  const rows = [];
  for (const e of entries) {
    const pack = index.get(idOf(e));
    if (!pack) rows.push(e);
    else if (!seen.has(pack.id)) {
      seen.add(pack.id);
      rows.push(pack);
    }
  }
  return rows;
}

export const isPack = (row) => Array.isArray(row?.members);
