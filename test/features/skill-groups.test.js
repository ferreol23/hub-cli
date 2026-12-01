import test from 'node:test';
import assert from 'node:assert/strict';
import { groupSkills } from '../../src/features/skill-groups.js';
import { choiceItems } from '../../src/ui/choice.js';

test('chaque skill reste accessible dans un seul groupe ; Adobe est regroupé', () => {
  const skills = ['after-effects', 'premiere-bridge', 'blender-animation', 'remotion-video', 'seo', 'unknown'].map((id) => ({ id }));
  const groups = groupSkills(skills);
  assert.deepEqual(groups.find((g) => g.id === 'adobe').skills.map((s) => s.id), ['after-effects', 'premiere-bridge']);
  assert.equal(groups.flatMap((g) => g.skills).length, skills.length);
  assert.equal(groups.find((g) => g.id === 'blender').skills[0].id, 'blender-animation');
});

test('le choix se recherche par nom et description sans modifier les données', () => {
  const items = [{ id: 'one', label: 'Gemini', detail: 'Google' }, { id: 'two', label: 'Codex' }];
  assert.equal(choiceItems(items, 'google')[0].id, 'one');
  assert.equal(choiceItems(items, 'CODEX')[0].id, 'two');
  assert.equal(items.length, 2);
});
