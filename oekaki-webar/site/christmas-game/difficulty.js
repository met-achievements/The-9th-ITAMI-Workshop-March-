const LATE_ROUND_START_MS = 180_000;
const INITIAL_DROP_WEIGHTS = [25, 25, 25, 25, 0, 0];
// Keep the first four weights unchanged; only add snowmen and sleighs.
// Trees are not in either drop pool and remain merge-only.
const LATE_DROP_WEIGHTS = INITIAL_DROP_WEIGHTS.map((weight, level) =>
   weight + (level === 4 ? 10 : level === 5 ? 5 : 0));

export function randomDropLevel(elapsedMs, random = Math.random) {
  const weights = elapsedMs >= LATE_ROUND_START_MS ? LATE_DROP_WEIGHTS : INITIAL_DROP_WEIGHTS;
  let draw = random() * weights.reduce((total, weight) => total + weight, 0);
  for (let level = 0; level < weights.length; level++) {
    draw -= weights[level];
    if (draw < 0) return level;
  }
  return weights.length - 1;
}
