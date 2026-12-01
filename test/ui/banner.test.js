import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripVTControlCharacters } from 'node:util';
import { pixelF } from '../../src/ui/banner.js';

test('le F de marque reste un pixel F lisible avec une extrusion en profondeur', () => {
  const rows = pixelF().map(stripVTControlCharacters);
  assert.equal(rows.length, 7);
  assert.ok(rows[0].startsWith('█████'));
  assert.ok(rows[2].startsWith('████'));
  assert.ok(rows[5].startsWith('█'));
  assert.ok(rows[6].includes('█'));
});
