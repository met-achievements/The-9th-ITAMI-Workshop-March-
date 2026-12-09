import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomDropLevel } from '../site/christmas-game/difficulty.js';

// A multiple of both 100 (initial total weight) and 115 (late total weight).
const SAMPLE_COUNT = 11_500;

function distributionAt(elapsedMs) {
  const counts = Array(7).fill(0);
  for (let sample = 0; sample < SAMPLE_COUNT; sample++) {
    counts[randomDropLevel(elapsedMs, () => (sample + 0.5) / SAMPLE_COUNT)]++;
  }
  return counts;
}

test('before three minutes, only the first four decorations can drop, equally often', () => {
  for (const elapsedMs of [0, 179_999]) {
    assert.deepEqual(distributionAt(elapsedMs), [2875, 2875, 2875, 2875, 0, 0, 0]);
  }
});

test('from three minutes, snowman weight increases by ten and sleigh weight by five; trees never drop', () => {
  for (const elapsedMs of [180_000, 180_001, 600_000]) {
    assert.deepEqual(distributionAt(elapsedMs), [2500, 2500, 2500, 2500, 1000, 500, 0]);
  }
});
