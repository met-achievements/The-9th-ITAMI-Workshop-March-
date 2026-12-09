import test from 'node:test';
import assert from 'node:assert/strict';
import { drawingGuideDuration, sandGeometry } from '../site/drawing-time-guide.js';

test('guide duration follows the event schedule in Japan regardless of the browser timezone', () => {
  assert.equal(drawingGuideDuration(new Date('2026-12-09T01:00:00Z')), 420000);
  assert.equal(drawingGuideDuration(new Date('2026-12-09T02:00:00Z')), 420000 / 1.0375);
  assert.equal(drawingGuideDuration(new Date('2026-12-09T05:00:00Z')), 420000 / 1.15);
  assert.equal(drawingGuideDuration(new Date('2026-12-09T06:00:00Z')), 420000 / 1.075);
  assert.equal(drawingGuideDuration(new Date('2026-12-09T07:00:00Z')), 420000);
});

test('sand has a complete empty / flowing / filled sequence', () => {
  assert.equal(sandGeometry(0).upper, 33);
  assert.equal(sandGeometry(0).lowerPath, 'M0 160Z');
  assert.equal(sandGeometry(.5).flowing, true);
  assert.equal(sandGeometry(1).upperHeight, 0);
  assert.equal(sandGeometry(1).flowing, false);
  assert.deepEqual(sandGeometry(2), sandGeometry(1));
});
