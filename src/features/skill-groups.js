// Ordered, name-based routing keeps a skill in exactly one domain.
const RULES = [
  ['adobe', 'Adobe', /adobe|after-effects|premiere|photoshop|illustrator|indesign/],
  ['blender', 'Blender · 3D', /blender|reference-to-3d|wireframe|animation-quality-gate|reference-look/],
  ['video', 'Vidéo · motion · audio', /video|motion|animat|editing|hyperframes|remotion|sfx|vox|broll|clips|reel|beat-sync|shot-composition|color-motion|studio-|outliers|steal|watch|publish|launch-film|title-sequence|milestone|loop-cover|newsletter-promo/],
  ['web', 'Web · interfaces', /frontend|ui-|ux-|web-|gsap|accessibility|apple-design|impeccable|emil|composition-patterns|core-web|anti-vibecode|site-architecture/],
  ['design', 'Design · images · marque', /design|brand|logo|image|thumbnail|banner|photoshoot|marketplace|soul-id/],
  ['marketing', 'Marketing · rédaction · SEO', /seo|copy|content|social|insta|humanizer|writing|schema/],
  ['documents', 'Documents · bureautique', /^(docs|docx|pdf|pptx|xlsx|slides|notion-cli|google-workspace)$/],
  ['code', 'Code · tests · architecture', /code|api-|test|tdd|debug|bug|git-|security|development|implementation|performance|ci-cd|migration|domain-|documentation|observability|shipping|planning|spec-|constraint|prototype|deprecation/],
  ['outils', 'Outils · automatisation', /.*/],
];

export function groupSkills(skills) {
  const groups = RULES.map(([id, label]) => ({ id, label, skills: [] }));
  for (const skill of skills) {
    const index = RULES.findIndex(([, , pattern]) => pattern.test(skill.id.toLowerCase()));
    groups[index].skills.push(skill);
  }
  return groups.filter((group) => group.skills.length);
}
