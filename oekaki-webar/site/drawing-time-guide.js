export const drawingSpeeds = Object.freeze([1, 1.0375, 1.075, 1.1125, 1.15, 1.075, 1]);

export function drawingGuideDuration(date = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tokyo', hour: '2-digit', hourCycle: 'h23',
  }).format(date));
  return 7 * 60 * 1000 / (drawingSpeeds[hour - 10] || 1);
}

export function sandGeometry(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const upper = 78 - 45 * Math.sqrt(1 - p);
  const bottom = 160 - upper;
  const mound = Math.min(4, Math.sqrt(p) * 5);
  return {
    upper,
    upperHeight: Math.max(0, 78 - upper),
    lowerPath: p <= 0 ? 'M0 160Z' : p >= 1 ? 'M24 81H96V137H24Z'
      : ['M', 24, bottom + mound, 'Q', 60, bottom - mound * 3, 96, bottom + mound, 'V', 137, 'H', 24, 'Z'].join(' '),
    streamEnd: Math.max(83, bottom - mound),
    flowing: p > 0 && p < 1,
  };
}

export function createDrawingTimeGuide(doc = document) {
  const root = doc.documentElement;
  const host = doc.getElementById('drawing-time-guide');
  const note = doc.getElementById('drawing-time-note');
  const title = doc.getElementById('drawing-time-title');
  const copy = doc.getElementById('drawing-time-copy');
  const upper = doc.getElementById('guide-upper-sand');
  const lower = doc.getElementById('guide-lower-sand');
  const stream = doc.getElementById('guide-sand-stream');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let startedAt = null, duration = 0, frame = 0, stopped = false, previewing = false;

  function render(progress) {
    const geometry = sandGeometry(progress);
    upper.setAttribute('y', geometry.upper);
    upper.setAttribute('height', geometry.upperHeight);
    lower.setAttribute('d', geometry.lowerPath);
    stream.setAttribute('d', `M60 77V${geometry.streamEnd}`);
    stream.setAttribute('opacity', geometry.flowing ? '1' : '0');
    stream.setAttribute('stroke-dashoffset', reducedMotion ? '0' : String(-Date.now() / 35 % 6));
    const ready = progress >= 1;
    host.dataset.ready = String(ready);
    if (note.dataset.ready !== String(ready)) {
      note.dataset.ready = String(ready);
      title.textContent = ready ? 'そろそろ仕上げよう' : 'お絵描き時間の目安';
      copy.textContent = ready ? 'まだ描き足しても大丈夫だよ。' : '砂が落ちたら、仕上げの時間だよ。';
    }
  }
  function stop() {
    stopped = true;
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function tick() {
    frame = 0;
    if (startedAt === null || stopped || previewing) return;
    const progress = Math.min(1, Math.max(0, (Date.now() - startedAt) / duration));
    render(progress);
    if (progress < 1 && !doc.hidden && root.dataset.phase === 'studio') frame = requestAnimationFrame(tick);
    // Reaching the guide time only changes the note; drawing and submission are untouched.
  }
  function start(at = Date.now()) {
    if (startedAt !== null || previewing) return;
    startedAt = at;
    duration = drawingGuideDuration(new Date(startedAt));
    stopped = false;
    tick();
  }
  function resume() {
    if (root.dataset.phase === 'receipt') stop();
    else if (!frame && !doc.hidden && root.dataset.phase === 'studio') tick();
  }
  new MutationObserver(resume).observe(root, { attributes: true, attributeFilter: ['data-phase'] });
  doc.addEventListener('visibilitychange', resume);
  render(0);
  return {
    start, stop,
    // Used by the local preview to inspect the actual production layout at any point.
    preview(progress) {
      previewing = true;
      cancelAnimationFrame(frame);
      frame = 0;
      render(Math.max(0, Math.min(1, progress)));
    },
  };
}
