const root = document.documentElement;
const phases = ['start', 'instructions', 'studio', 'receipt'];
let returningToDrawing = false;

export function showWorkshopPhase(phase, { focus = true } = {}) {
  if (!phases.includes(phase)) throw new Error('Unknown workshop phase');
  for (const id of phases) document.getElementById(id).hidden = id !== phase;
  root.dataset.phase = phase;
  window.scrollTo(0, 0);
  if (focus) document.getElementById(phase).querySelector('h1, a')?.focus({ preventScroll: true });
}

document.getElementById('start-workshop').addEventListener('click', () => {
  returningToDrawing = false;
  document.getElementById('instructions-back').textContent = 'スタートに戻る';
  document.getElementById('begin-drawing').textContent = '描きはじめる';
  showWorkshopPhase('instructions');
});
document.getElementById('show-instructions').addEventListener('click', () => {
  returningToDrawing = true;
  document.getElementById('instructions-back').textContent = 'お絵かきに戻る';
  document.getElementById('begin-drawing').textContent = 'お絵かきに戻る';
  showWorkshopPhase('instructions');
});
document.getElementById('instructions-back').addEventListener('click', () => {
  showWorkshopPhase(returningToDrawing ? 'studio' : 'start');
});
document.getElementById('begin-drawing').addEventListener('click', () => showWorkshopPhase('studio'));
