const minimumSize = 0.2;
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

export function createDrawingViewport(paper, { isEnabled, onTouchStart, onTouchEnd, onChange }) {
  const content = document.createElement('div');
  content.className = 'paper-content';
  const hint = paper.querySelector('#hint');
  content.append(...paper.children);
  paper.append(content, hint);

  const view = { x: 0, y: 0, size: 1 };
  const fingers = new Map();
  let viewGesture = false;
  let penPointer = null;

  function setView(x, y, size) {
    view.size = clamp(size, minimumSize, 1);
    view.x = clamp(x, 0, 1 - view.size);
    view.y = clamp(y, 0, 1 - view.size);
    const scale = 1 / view.size;
    content.style.transform = `translate(${-100 * view.x * scale}%, ${-100 * view.y * scale}%) scale(${scale})`;
    onChange();
  }

  function zoom(factor) {
    const size = clamp(view.size / factor, minimumSize, 1);
    const offset = (view.size - size) / 2;
    setView(view.x + offset, view.y + offset, size);
  }

  function gesture() {
    const [first, second] = fingers.values();
    return {
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
      distance: Math.hypot(first.x - second.x, first.y - second.y),
    };
  }

  paper.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'pen') {
      penPointer = event.pointerId;
      return;
    }
    if (event.pointerType !== 'touch' || event.button !== 0 || (!fingers.size && !isEnabled())) return;
    if (penPointer !== null) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!viewGesture && fingers.size === 1) {
      onTouchStart(event.pointerId);
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (!viewGesture) {
      const firstId = fingers.keys().next().value;
      onTouchEnd(firstId, true);
      viewGesture = true;
      paper.setPointerCapture(firstId);
    }
    paper.setPointerCapture(event.pointerId);
  }, true);

  paper.addEventListener('pointermove', (event) => {
    if (!fingers.has(event.pointerId)) return;
    const previous = viewGesture && fingers.size >= 2 ? gesture() : null;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!viewGesture) return;
    event.stopPropagation();
    if (!previous) return;
    const next = gesture();
    const factor = previous.distance > 2 && next.distance > 2 ? previous.distance / next.distance : 1;
    const size = clamp(view.size * factor, minimumSize, 1);
    const rect = paper.getBoundingClientRect();
    setView(
      view.x + ((previous.x - rect.left) * view.size - (next.x - rect.left) * size) / rect.width,
      view.y + ((previous.y - rect.top) * view.size - (next.y - rect.top) * size) / rect.height,
      size,
    );
  }, true);

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    paper.addEventListener(type, (event) => {
      if (event.pointerId === penPointer) penPointer = null;
      if (viewGesture && type === 'lostpointercapture' && event.target !== paper) return;
      if (!fingers.delete(event.pointerId)) return;
      if (!viewGesture) {
        onTouchEnd(event.pointerId);
        return;
      }
      event.stopPropagation();
      if (!fingers.size) viewGesture = false;
    }, true);
  }

  return { view, setView, zoom, minimumSize };
}
