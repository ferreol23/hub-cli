// Classement des skills par groupes, sur le nom, la description et le chemin.
// Chaque groupe a des mots-clés ; le groupe qui en a le plus gagne (nom = poids 3, chemin = 2, description = 1).

export const GROUPS = [
  { id: 'seo', label: 'SEO & référencement', kw: ['seo', 'sitemap', 'serp', 'backlink', 'keyword', 'keywords', 'search engine', 'schema markup', 'json-ld', 'core web vitals', 'canonical', 'hreflang', 'aeo', 'geo'] },
  { id: 'marketing', label: 'Marketing & contenu', kw: ['marketing', 'copywriting', 'newsletter', 'social media', 'linkedin', 'twitter', 'instagram', 'tiktok', 'campaign', 'growth', 'conversion', 'cro', 'landing page', 'content strategy', 'email marketing', 'ads', 'advertising', 'brand voice', 'influencer', 'viral', 'hook', 'headline', 'pricing page'] },
  { id: 'design', label: 'Design & UI/UX', kw: ['design', 'ui', 'ux', 'figma', 'typography', 'palette', 'css', 'tailwind', 'layout', 'accessibility', 'a11y', 'icon', 'logo', 'wireframe', 'mockup', 'design system', 'shadcn', 'animation', 'responsive', 'visual', 'branding'] },
  { id: 'video', label: 'Vidéo, motion, audio & 3D', kw: ['video', 'vidéo', 'remotion', 'motion', 'after effects', 'premiere', 'ffmpeg', 'audio', 'music', 'voice', 'tts', 'subtitle', 'subtitles', 'caption', 'lottie', 'gsap', 'blender', '3d', 'render', 'youtube', 'podcast', 'transcription', 'elevenlabs', 'heygen', 'storyboard', 'thumbnail', 'editing'] },
  { id: 'code', label: 'Code & développement', kw: ['code', 'refactor', 'refactoring', 'debug', 'debugging', 'test', 'tests', 'testing', 'tdd', 'typescript', 'javascript', 'python', 'react', 'nextjs', 'next.js', 'vue', 'svelte', 'node', 'api', 'rest', 'graphql', 'backend', 'frontend', 'git', 'pull request', 'review', 'lint', 'rust', 'golang', 'go', 'java', 'kotlin', 'php', 'ruby', 'c#', 'dotnet', '.net', 'architecture', 'clean code', 'sdk', 'library', 'framework', 'compiler', 'cli', 'angular', 'ngrx', 'rxjs', 'django', 'flask', 'fastapi', 'spring', 'laravel', 'rails', 'express', 'nestjs', 'jquery', 'webpack', 'vite', 'state management', 'component', 'components', 'oop', 'microservices', 'monorepo', 'npm', 'pip', 'package'] },
  { id: 'devops', label: 'DevOps, cloud & infra', kw: ['docker', 'kubernetes', 'k8s', 'terraform', 'aws', 'azure', 'gcp', 'cloudflare', 'ci/cd', 'cicd', 'pipeline', 'deploy', 'deployment', 'vercel', 'infrastructure', 'monitoring', 'sre', 'observability', 'helm', 'ansible', 'linux', 'nginx', 'serverless', 'lambda', 'devops', 'github actions', 'sentry'] },
  { id: 'data', label: 'Données, IA & ML', kw: ['data', 'analytics', 'pandas', 'sql', 'database', 'postgres', 'postgresql', 'mysql', 'mongodb', 'redis', 'ml', 'machine learning', 'deep learning', 'llm', 'rag', 'embedding', 'embeddings', 'dataset', 'notebook', 'visualization', 'etl', 'bigquery', 'snowflake', 'dbt', 'pytorch', 'tensorflow', 'huggingface', 'fine-tuning', 'langchain', 'vector', 'supabase', 'prisma'] },
  { id: 'security', label: 'Sécurité', kw: ['security', 'vulnerability', 'vulnerabilities', 'owasp', 'threat', 'pentest', 'penetration', 'secret', 'secrets', 'crypto', 'cryptography', 'cve', 'malware', 'exploit', 'forensics', 'sast', 'dast', 'fuzzing', 'audit', 'compliance', 'gdpr', 'hardening'] },
  { id: 'docs', label: 'Documents & bureautique', kw: ['docx', 'pdf', 'pptx', 'xlsx', 'word', 'excel', 'powerpoint', 'spreadsheet', 'document', 'documents', 'slides', 'presentation', 'report', 'csv', 'ocr', 'markdown', 'google docs', 'google sheets', 'notion'] },
  { id: 'writing', label: 'Écriture & communication', kw: ['writing', 'writer', 'editor', 'proofread', 'translate', 'translation', 'summarize', 'summary', 'humanizer', 'humanize', 'blog', 'article', 'essay', 'storytelling', 'copy editing', 'grammar', 'tone', 'style guide', 'documentation', 'readme', 'changelog', 'press release'] },
  { id: 'business', label: 'Business, produit & gestion', kw: ['product', 'roadmap', 'prd', 'strategy', 'finance', 'financial', 'accounting', 'legal', 'contract', 'hr', 'recruiting', 'sales', 'crm', 'customer', 'support', 'project management', 'okr', 'startup', 'business', 'invoice', 'pricing', 'stripe', 'payments', 'ecommerce', 'shopify', 'consulting', 'proposal', 'meeting', 'stakeholder', 'gtm', 'fundraising', 'investor', 'b2b', 'saas', 'billing', 'subscription', 'erp', 'procurement', 'logistics', 'insurance', 'real estate', 'tax'] },
  { id: 'science', label: 'Science & recherche', kw: ['research', 'scientific', 'biology', 'chemistry', 'genomics', 'paper', 'papers', 'literature', 'pubmed', 'physics', 'medical', 'clinical', 'statistics', 'bioinformatics', 'protein', 'drug', 'neuroscience', 'astronomy', 'academic', 'citation', 'arxiv', 'math', 'mathematics', 'rna', 'rnaseq', 'dna', 'sequencing', 'genome', 'fastq', 'proteomics', 'single cell', 'biomedical', 'bioconductor', 'cell', 'cells', 'molecular', 'simulation', 'quantum', 'geospatial', 'climate'] },
  { id: 'mobile-games', label: 'Mobile & jeux', kw: ['ios', 'android', 'react native', 'expo', 'flutter', 'swift', 'swiftui', 'unity', 'game', 'games', 'roblox', 'godot', 'unreal', 'mobile', 'app store'] },
  { id: 'agents', label: 'Agents, workflows & productivité', kw: ['workflow', 'workflows', 'automation', 'agent', 'agents', 'subagent', 'memory', 'planning', 'todo', 'productivity', 'mcp', 'skill', 'skills', 'prompt', 'prompting', 'context engineering', 'obsidian', 'brainstorm', 'orchestration', 'browser', 'scraping', 'scraper', 'crawl', 'playwright', 'puppeteer'] },
];

export const OTHER = { id: 'autres', label: 'Autres' };

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const matchers = GROUPS.map((g) => ({
  ...g,
  re: g.kw.map((k) => new RegExp(`(^|[^a-z0-9])${escape(k)}s?($|[^a-z0-9])`, 'i')),
}));

const prep = ({ name = '', description = '', path = '' }) => ({
  n: name.toLowerCase().replace(/[-_/]/g, ' '),
  p: path.toLowerCase().replace(/[-_/\\]/g, ' '),
  d: description.toLowerCase(),
});

// Classeur pondéré par la rareté : un mot présent dans la moitié des skills (« agent », « skill », « workflow »)
// ne pèse presque rien, un mot précis (« seo », « remotion », « kubernetes ») pèse beaucoup.
// Sans ça, 60 % des skills tombaient dans le groupe « agents », dont le vocabulaire est partout.
export function buildClassifier(items, { threshold = 2.5 } = {}) {
  const N = items.length;
  const texts = items.map(prep);
  const weights = matchers.map((g) =>
    g.re.map((re) => {
      let df = 0;
      for (const t of texts) if (re.test(t.n) || re.test(t.p) || re.test(t.d)) df++;
      return Math.log((N + 1) / (df + 1));
    }),
  );
  return (item) => {
    const t = prep(item);
    let best = null;
    let bestScore = 0;
    matchers.forEach((g, gi) => {
      let s = 0;
      g.re.forEach((re, ki) => {
        const w = weights[gi][ki];
        if (re.test(t.n)) s += 3 * w;
        if (re.test(t.p)) s += 2 * w;
        if (re.test(t.d)) s += w;
      });
      if (s > bestScore) {
        best = g;
        bestScore = s;
      }
    });
    return best && bestScore >= threshold ? best.id : OTHER.id;
  };
}

// Version simple (un seul skill, sans statistiques) : utile pour un skill ajouté à la main
export function classify(item) {
  return buildClassifier([item], { threshold: 0.0001 })(item);
}

export const groupLabel = (id) => (GROUPS.find((g) => g.id === id) || OTHER).label;
