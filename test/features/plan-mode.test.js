import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { makeTools } from '../../src/agent/tools.js';
import { cycleMode, isAllowed, PLAN_SYSTEM_PROMPT } from '../../src/features/plan-mode.js';

test('fait défiler les modes et limite le mode plan aux outils de lecture', () => {
  assert.equal(cycleMode('normal'), 'plan');
  assert.equal(cycleMode('plan'), 'auto-accept');
  assert.equal(cycleMode('auto-accept'), 'normal');
  for (const tool of makeTools(os.tmpdir())) {
    assert.equal(isAllowed(tool, 'plan'), tool.risk === 'read', tool.name);
    assert.equal(isAllowed(tool.name, 'plan'), tool.risk === 'read', tool.name);
    assert.equal(isAllowed(tool, 'normal'), true);
    assert.equal(isAllowed(tool, 'auto-accept'), true);
  }
  assert.equal(isAllowed({ name: 'inconnu' }, 'plan'), false);
  assert.match(PLAN_SYSTEM_PROMPT, /lecture seule/);
});
