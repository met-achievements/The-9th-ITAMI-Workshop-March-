import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomDropLevel } from '../site/christmas-game/difficulty.js';

function distributionAt(elapsedMs) {
  const counts = Array(7).fill(0);
  for (let sample = 0; sample < 12_000; sample++) {
    counts[randomDropLevel(elapsedMs, () => (sample + 0.5) / 12_000)]++;
  }
  return counts;
}

test('before three minutes, only the first four decorations can drop, equally often', () => {
  for (const elapsedMs of [0, 179_999]) {
    assert.deepEqual(distributionAt(elapsedMs), [3000, 3000, 3000, 3000, 0, 0, 0]);
  }
});

test('from three minutes, only snowman and sleigh weights increase by ten; trees never drop', () => {
  for (const elapsedMs of [180_000, 180_001, 600_000]) {
    assert.deepEqual(distributionAt(elapsedMs), [2500, 2500, 2500, 2500, 1000, 1000, 0]);
  }
});
