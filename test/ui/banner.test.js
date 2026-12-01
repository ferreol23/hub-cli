import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripVTControlCharacters } from 'node:util';
import { pixelF } from '../../src/ui/banner.js';

test('le F garde deux barres nettes et une tige sans ombre qui remplit les vides', () => {
  const rows = pixelF().map(stripVTControlCharacters);
  assert.equal(rows.length, 5);
  assert.equal(rows[0], '████████');
  assert.equal(rows[2], '██████  ');
  assert.equal(rows[4], '██      ');
  assert.ok(rows.every((row) => row.length === 8));
});
