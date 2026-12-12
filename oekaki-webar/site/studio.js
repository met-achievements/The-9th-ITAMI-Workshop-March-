import { drawingColors } from './drawing-palette.js';
import {
  slotIds,
  cardInventory,
  availableCardNumbers,
  prepareUpload,
  submitDrawing,
  reserveCard,
  releaseCard,
  renewBefore,
  storedToken,
  clearStaffToken,
  saveStaffToken,
} from './upload.js?v=6';
import { installCardPicker } from './card-picker.js';
import { drawTemplate, drawingTemplates, shapeStamps } from './drawing-templates.js?v=5';
import { TemplateComposition, templateLimit } from './template-composition.js?v=8';
import { readReceipt, saveReceipt } from './receipt.js?v=5';
import { retryPendingRounds } from './event-ranking.js?v=2';
import { showWorkshopPhase } from './studio-flow.js?v=1';
import { createDrawingTimeGuide } from './drawing-time-guide.js?v=2';
import { createDrawingViewport } from './drawing-viewport.js';
import { openDrawingDraft } from './drawing-draft.js';

export const drawingTimeGuide = createDrawingTimeGuide();

const $ = (id) => document.getElementById(id);
const canvas = $('sheet');
const paper = canvas.closest('.paper');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const composition = new TemplateComposition(canvas, $('template-selection'));
const settings = $('settings');
const brushPicker = $('brush-picker');
const colorMixer = $('color-mixer');
const colorSliders = [$('color-hue'), $('color-saturation'), $('color-lightness')];
const history = [];
const minimumScale = 0.2;
const sizeInputs = { 'template-size': 'scale', 'stamp-width': 'stretchX', 'stamp-height': 'stretchY' };
const moveTouches = new Map();
const touchInput = window.matchMedia('(any-pointer: coarse)');
const localPhone = document.documentElement.hasAttribute('data-local-phone');
let drag = null, transformControl = null;
let activeStamp;
let color,
  tool = 'pen',
  pointer = null,
  lastPoint,
  temporaryToken = '',
  preferred = '',
  upload = null;
let hasInk = false,
  busy = false,
  submittedCard = '';
const newOwner = () => crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
let owner = newOwner();
const draft = localPhone ? null : openDrawingDraft(owner);
let draftDirty = false;
let draftTimer;
let drawingStartedAt = null;
let drawingObserver;
let activityObserver;
let viewportObserver;
let viewportTouch;
let lease = null,
  acquiring = null,
  retryAfter = 0,
  expiryTimer,
  editingSettings = false;

paper.addEventListener('contextmenu', (event) => event.preventDefault());
export const drawingViewport = createDrawingViewport(paper, {
  isEnabled: () => !busy && !$('tools').disabled && tool !== 'move',
  onTouchStart: beginViewportTouch,
  onTouchEnd: endViewportTouch,
  onChange: () => {
    if (tool === 'move') render();
    viewportObserver?.();
    if (draft && hasInk) {
      draftDirty = true;
      clearTimeout(draftTimer);
      draftTimer = setTimeout(saveDraft, 160);
    }
  },
});

function saveDraft() {
  if (!draft || !draftDirty || submittedCard || viewportTouch || pointer !== null || !drawingStartedAt) return;
  draftDirty = false;
  draft.save({
    drawing: composition.snapshot(), nextId: composition.nextId, view: { ...drawingViewport.view },
    owner, lease, preferred, startedAt: drawingStartedAt,
  });
}

function showReservedCard() {
  clearTimeout(expiryTimer);
  cardStatus(lease.slot + '番で描いています。このカードを使えます。');
  expiryTimer = setTimeout(
    () => cardStatus(lease.slot + '番の予約期限を迎えました。次の操作で空きを確認します。'),
    Math.max(0, lease.expires - Date.now()),
  );
}

function currentToken() {
  return temporaryToken || storedToken();
}
function cardStatus(message) {
  $('card-status').textContent = message;
}
function claim(key, slot) {
  if (acquiring) return acquiring;
  $('setup').disabled = true;
  cardStatus('カード番号を確認しています…');
  acquiring = reserveCard(key, owner, slot)
    .then((result) => {
      lease = result;
      showReservedCard();
      draftDirty = true;
      saveDraft();
      return lease;
    })
    .catch((error) => {
      retryAfter = Date.now() + 15000;
      cardStatus(
        (error instanceof TypeError ? '通信を確認してください。' : error.message) +
          ' 絵はこの画面に残ります。',
      );
      throw error;
    })
    .finally(() => {
      acquiring = null;
      $('setup').disabled = busy;
    });
  return acquiring;
}
function drawingActivity() {
  if (viewportTouch) {
    viewportTouch.didDraw = true;
    return;
  }
  if (!localPhone) {
    drawingStartedAt ??= Date.now();
    drawingTimeGuide.start(drawingStartedAt);
    saveDraft();
  }
  activityObserver?.();
  if (localPhone) return;
  const token = currentToken();
  if (!token || acquiring || busy || Date.now() < retryAfter) return;
  if (lease && lease.expires - Date.now() > renewBefore) return;
  claim(token, preferred || lease?.slot || '').catch(() => {});
}
function forgetCard() {
  clearTimeout(expiryTimer);
  owner = newOwner();
  lease = null;
  preferred = '';
  retryAfter = 0;
  draftDirty = true;
  saveDraft();
}

function say(message) {
  $('feedback').textContent = message;
}
function render() {
  const geometry = composition.render(tool === 'move', drawingViewport.view);
  drawingObserver?.();
  const handles = $('transform-handles');
  handles.hidden = !geometry || busy;
  if (!geometry) return;
  handles.style.setProperty('--handle-scale', drawingViewport.view.size);
  for (const button of handles.children) {
    const side = button.dataset.stretch;
    const position = side ? geometry.sides?.[side].handle
      : button.id === 'rotate-handle' ? geometry.rotate : geometry.handles[Number(button.dataset.corner)];
    button.hidden = !position;
    if (!position) continue;
    button.style.left = `${100 * position[0] / canvas.width}%`;
    button.style.top = `${100 * position[1] / canvas.height}%`;
  }
}

export function observeDrawing({ onRender, onActivity, onViewportChange }) {
  drawingObserver = onRender;
  activityObserver = onActivity;
  viewportObserver = onViewportChange;
}

export const pairedDrawing = {
  get interacting() { return busy || pointer !== null || Boolean(viewportTouch); },
  tools() {
    const channels = /^#[a-f\d]{6}$/i.test(color) ? null : rgbChannels(color);
    const hex = channels ? '#' + channels.map((channel) => channel.toString(16).padStart(2, '0')).join('') : color;
    return {
      color: hex, width: Number($('width').value), templates: composition.templateCount,
      canMove: composition.items.length > 0, moving: tool === 'move', ink: hasInk,
    };
  },
  apply(action, value) {
    if (action === 'template') return addTemplate(drawingTemplates.find((template) => template.name === value));
    if (action === 'move') {
      if (value && !composition.items.length) return false;
      pickTool(value ? 'move' : 'pen');
    } else if (action === 'color') {
      selectColor(value);
      syncBrushControls();
    } else if (action === 'width') {
      $('width').value = value;
      syncBrushControls();
    }
    return true;
  },
  snapshot() {
    return { drawing: composition.snapshot(), nextId: composition.nextId, color, width: $('width').value, tool, stampName: activeStamp?.name };
  },
  restore(saved) {
    composition.restore(saved.drawing);
    composition.nextId = saved.nextId;
    color = saved.color;
    $('width').value = saved.width;
    activeStamp = shapeStamps.find((stamp) => stamp.name === saved.stampName);
    pickTool(saved.tool === 'stamp' && !activeStamp ? 'pen' : saved.tool);
    refresh();
  },
};

export function restoreDrawingImage(image) {
  composition.importImage(image);
  transformControl = null;
  upload = null;
  refresh();
  return hasInk;
}

function beginViewportTouch(id) {
  viewportTouch = { id, history: history.slice(), activeId: composition.activeId, upload };
}

function endViewportTouch(id, cancel = false) {
  if (viewportTouch?.id !== id) return;
  const touched = viewportTouch;
  viewportTouch = null;
  if (!cancel) {
    if (touched.didDraw) drawingActivity();
    return;
  }

  if (touched.snapshot) {
    composition.restore(touched.snapshot);
    history.splice(0, history.length, ...touched.history);
    upload = touched.upload;
    transformControl = null;
  }
  composition.activeId = touched.activeId;
  if (pointer === id) {
    pointer = null;
    moveTouches.delete(id);
    drag = null;
    delete canvas.dataset.dragging;
  }
  say('');
  refresh();
}

function refresh() {
  if (!composition.items.length && tool === 'move') pickTool('pen');
  render();
  refreshTemplates();
  $('move').disabled = busy || !composition.items.length;
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  hasInk = false;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] > 0) {
      hasInk = true;
      break;
    }
  }
  $('hint').hidden = hasInk;
  $('send').disabled = !hasInk || busy || Boolean(submittedCard);
  $('undo').disabled = !history.length;
  syncBrushControls();
  saveDraft();
}
function remember() {
  const snapshot = composition.snapshot();
  if (viewportTouch && !viewportTouch.snapshot) viewportTouch.snapshot = snapshot;
  history.push(snapshot);
  if (history.length > 8) history.shift();
  draftDirty = true;
  transformControl = null;
  upload = null;
  say('');
}
function pickTool(name) {
  tool = name;
  for (const id of ['pen', 'bucket', 'eraser', 'move', 'stamp']) $(id).setAttribute('aria-pressed', id === name);
  canvas.dataset.tool = name;
  refreshGuide();
  syncBrushControls();
  render();
}
function syncBrushControls() {
  const width = Number($('width').value);
  const erasing = tool === 'eraser';
  $('width-value').textContent = width + ' px';
  $('width-label').textContent = erasing ? '消しゴムの太さ' : 'ペンの太さ';
  $('current-brush').textContent = tool === 'move' ? '移動'
    : tool === 'stamp' ? activeStamp.name + 'のスタンプ'
    : tool === 'bucket' ? 'ぬりつぶし' : (erasing ? '消しゴム' : 'ペン') + ' · ' + width + ' px';
  $('current-color').style.backgroundColor = color || '#342d2d';
  $('brush-title').textContent = !colorMixer.hidden ? '色をつくる'
    : erasing ? '消しゴムの太さを選ぶ' : 'ペンを選ぶ';
  $('pen').setAttribute('aria-expanded', brushPicker.open && tool === 'pen');
  $('eraser').setAttribute('aria-expanded', brushPicker.open && erasing);
  $('open-color').setAttribute('aria-expanded', brushPicker.open);
  const white = color?.replace(/\s/g, '') === 'rgb(255,255,255)';
  for (const [index, button] of [...$('brush-options').children].entries()) {
    const size = Number(button.dataset.width);
    button.setAttribute('aria-pressed', size === width);
    button.querySelector('[data-preset-label]').textContent = (erasing
      ? ['小さめ', 'ふつう', '大きめ'] : ['細ペン', 'ふつう', '太ペン'])[index];
    const preview = button.querySelector('canvas'), paint = preview.getContext('2d');
    paint.clearRect(0, 0, preview.width, preview.height);
    if (white && !erasing) {
      paint.fillStyle = '#dce4ff';
      paint.fillRect(0, 0, preview.width, preview.height);
    }
    paint.strokeStyle = erasing ? '#7d88ae' : color || '#342d2d';
    paint.lineWidth = size;
    paint.lineCap = paint.lineJoin = 'round';
    paint.beginPath();
    paint.moveTo(20, 43);
    paint.bezierCurveTo(63, 3, 88, 65, 130, 31);
    paint.bezierCurveTo(168, 0, 184, 48, 220, 20);
    paint.stroke();
  }
}
function openBrushPicker() {
  if (busy || pointer !== null || brushPicker.open) return;
  showColorMixer(false);
  brushPicker.showModal();
  syncBrushControls();
  ($('brush-options').querySelector('[aria-pressed="true"]') || $('close-brush-picker')).focus({ preventScroll: true });
}
function closeBrushPicker() {
  if (brushPicker.open) brushPicker.close();
  syncBrushControls();
}
$('close-brush-picker').onclick = closeBrushPicker;
brushPicker.addEventListener('close', syncBrushControls);
brushPicker.addEventListener('click', (event) => {
  if (event.target !== brushPicker) return;
  const rect = brushPicker.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)
    closeBrushPicker();
});
$('open-color').onclick = openBrushPicker;
$('width').addEventListener('input', syncBrushControls);
for (const button of $('brush-options').children) button.onclick = () => {
  if (busy || pointer !== null) return;
  $('width').value = button.dataset.width;
  if (tool !== 'eraser') pickTool('pen');
  closeBrushPicker();
};
function refreshGuide() {
  const count = composition.items.length;
  $('gesture-guide').hidden = !count;
  const stampGuide = tool === 'stamp' ? activeStamp.name + 'を置きたい場所を押してね。' : '';
  const shapeGuide = tool === 'move' && composition.active?.stamp
    ? (count > 1 ? '重なりはタップで切替。' : '') + '角で大きさ、辺で幅と高さを変えられるよ。'
    : '';
  const message = stampGuide || shapeGuide || (tool === 'move'
    ? (count > 1
      ? '重なった場所を押すたびに選び直せるよ。選んだ絵をドラッグで動かそう。'
      : touchInput.matches
      ? '絵をタップして選ぼう。2本指でずらすと移動、開閉で拡大・縮小、ひねると回転。'
      : '動かしたい絵をタップ。絵・角・上の丸をドラッグしてみよう。')
    : count ? '並べるときは「移動」をタップ。色や模様も一緒に動くよ。'
    : 'テンプレートを追加したら「移動」で並べよう。');
  $('canvas-guide').textContent = touchInput.matches && tool !== 'move'
    ? message + ' 2本指で描く場所を拡大・移動できるよ。'
    : message;
  const phoneGuide = $('pan-guide');
  if (phoneGuide) phoneGuide.textContent = stampGuide || (tool === 'move' && count > 1
    ? '重なりはタップで切替'
    : tool === 'move' ? '2本指で絵を拡大・回転' : '2本指で移動・拡大縮小');
}
function refreshTemplates() {
  refreshGuide();
  const count = composition.items.length;
  const templates = composition.templateCount;
  $('choose-template').textContent = `テンプレートを追加（${templates} / ${templateLimit}）`;
  $('template-help').textContent = templates >= templateLimit
    ? '3つまで追加できます。別のものを追加するときは、選んだテンプレートを削除してね。'
    : `あと${templateLimit - templates}つ追加できます。今の絵はそのまま残ります。同じ形も選べます。`;
  for (const button of $('template-options').children) button.disabled = templates >= templateLimit;
  $('template-controls').hidden = !count;
  const select = $('active-template');
  if ([...select.options].map((option) => option.value).join() !== composition.items.map((item) => item.id).join()) {
    select.replaceChildren(...composition.items.map((item, index) => new Option(`${index + 1}. ${item.name}`, item.id)));
  }
  select.value = composition.activeId ?? '';
  for (const button of $('layer-order').children)
    button.disabled = busy || !composition.canReorder(button.dataset.order);
  const active = composition.active;
  if (!active) return;
  const index = composition.items.indexOf(active);
  $('layer-status').textContent = count < 2 ? '絵を2つ以上追加すると、重なり順を変えられます。'
    : index === count - 1 ? '選んだ絵は、いま一番手前です。'
    : index === 0 ? '選んだ絵は、いま一番後ろです。'
    : `選んだ絵は、手前から${count - index}番目です。`;
  $('template-angle').value = active.angle;
  $('angle-value').textContent = `${active.angle}°`;
  $('stamp-stretch-fields').hidden = !active.stamp;
  for (const [id, property] of Object.entries(sizeInputs)) {
    $(id).value = Math.round((active[property] ?? 1) * 100);
  }
  $('size-decrease').disabled = busy || active.scale <= minimumScale;
  $('size-increase').disabled = busy;
}
function addTemplate(template) {
  const count = composition.templateCount;
  if (!template || busy || pointer !== null || count >= templateLimit) return false;
  remember();
  const { x, y, size } = drawingViewport.view;
  const center = [0.5, 0.58, 0.42][count] * size;
  composition.add(template, size < 1 ? { position: [x + center, y + center], scale: Math.min(0.55, size) } : undefined);
  refresh();
  drawingActivity();
  return true;
}

const templateDialog = $('templates');
const stampDialog = $('stamp-picker');
$('choose-template').onclick = () => {
  if (busy || pointer !== null) return;
  refreshTemplates();
  templateDialog.showModal();
};
$('close-templates').onclick = () => templateDialog.close();
$('stamp').onclick = () => {
  if (busy || pointer !== null) return;
  if (templateDialog.open) templateDialog.close();
  stampDialog.showModal();
};
$('close-stamps').onclick = () => stampDialog.close();

function appendDesignOptions(options, className, designs, choose) {
  for (const design of designs) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    const preview = document.createElement('canvas');
    preview.width = preview.height = 160;
    preview.setAttribute('aria-hidden', 'true');
    drawTemplate(preview, design);
    button.append(preview, design.name);
    button.onclick = () => choose(design);
    options.append(button);
  }
}
appendDesignOptions($('template-options'), 'template-option', drawingTemplates, (template) => {
  if (addTemplate(template)) templateDialog.close();
});
appendDesignOptions($('stamp-options'), 'stamp-option', shapeStamps, (stamp) => {
  activeStamp = stamp;
  pickTool('stamp');
  stampDialog.close();
});

for (const id of ['pen', 'bucket', 'eraser', 'move']) $(id).onclick = () => {
  if (busy || pointer !== null) return;
  pickTool(id);
  if (!localPhone && (id === 'pen' || id === 'eraser')) openBrushPicker();
  else closeBrushPicker();
};
window.addEventListener('resize', render);
$('active-template').onchange = (event) => {
  if (busy || pointer !== null) return;
  composition.activeId = event.target.value;
  refresh();
};
$('remove-template').onclick = () => {
  if (busy || pointer !== null || !composition.active) return;
  remember();
  composition.removeActive();
  refresh();
};
for (const button of $('layer-order').children) button.onclick = () => {
  const direction = button.dataset.order;
  if (busy || pointer !== null || !composition.canReorder(direction)) return;
  remember();
  composition.reorderActive(direction);
  refresh();
  drawingActivity();
};
$('template-angle').oninput = (event) => {
  const item = composition.active;
  const angle = event.target.valueAsNumber;
  if (busy || pointer !== null || !item || angle === item.angle) return;
  if (transformControl !== 'template-angle') {
    remember();
    transformControl = 'template-angle';
  }
  item.angle = angle;
  refresh();
  drawingActivity();
};
$('template-angle').onchange = $('template-angle').onblur = () => { transformControl = null; };

function resizeFactor(value, previous) {
  return Number.isFinite(value) ? Math.max(minimumScale, value) : previous;
}
function setSelectedSize(property, value) {
  const item = composition.active;
  if (busy || pointer !== null || !item || (property !== 'scale' && !item.stamp)) return;
  const previous = item[property] ?? 1;
  const next = resizeFactor(value, previous);
  if (next === previous) {
    refreshTemplates();
    return;
  }
  remember();
  item[property] = next;
  refresh();
  drawingActivity();
}
for (const [id, property] of Object.entries(sizeInputs)) {
  const input = $(id);
  input.onchange = () => setSelectedSize(property, input.valueAsNumber / 100);
  input.onkeydown = (event) => {
    if (event.key === 'Enter') input.blur();
  };
}
for (const [id, direction] of [['size-decrease', -1], ['size-increase', 1]]) $(id).onclick = () => {
  const scale = composition.active?.scale;
  if (scale !== undefined) setSelectedSize('scale', Math.round((scale + direction * Math.max(0.1, scale * 0.1)) * 100) / 100);
};
function rgbChannels(paint) {
  if (/^#[a-f\d]{6}$/i.test(paint)) return paint.slice(1).match(/../g).map((channel) => parseInt(channel, 16));
  return paint.match(/\d+/g).slice(0, 3).map(Number);
}
function colorToHsl(paint) {
  const [r, g, b] = rgbChannels(paint).map((channel) => channel / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const spread = max - min;
  const lightness = (max + min) / 2;
  if (!spread) return [0, 0, Math.round(lightness * 100)];
  const saturation = spread / (1 - Math.abs(2 * lightness - 1));
  const hue = max === r ? (g - b) / spread : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return [Math.round((hue * 60 + 360) % 360), Math.round(saturation * 100), Math.round(lightness * 100)];
}
function showColorMixer(show) {
  $('brush-choices').hidden = show;
  colorMixer.hidden = !show;
}
function updateColorMixer(currentPaint) {
  const [hue, saturation, lightness] = colorSliders.map((slider) => slider.valueAsNumber);
  const paint = currentPaint || `hsl(${hue}, ${saturation}%, ${lightness}%)`;
  $('mixed-color').style.backgroundColor = paint;
  colorMixer.style.setProperty('--slider-color', paint);
  $('color-saturation').style.setProperty('--slider-track',
    `linear-gradient(to right, hsl(${hue}, 0%, ${lightness}%), hsl(${hue}, 100%, ${lightness}%))`);
  $('color-lightness').style.setProperty('--slider-track',
    `linear-gradient(to right, black, hsl(${hue}, ${saturation}%, 50%), white)`);
}
function selectColor(paint, swatch) {
  for (const item of $('palette').children) item.setAttribute('aria-pressed', item === swatch);
  color = paint;
  if (tool === 'eraser') pickTool('pen');
  closeBrushPicker();
}
$('make-color').onclick = () => {
  const values = colorToHsl(color);
  colorSliders.forEach((slider, index) => { slider.valueAsNumber = values[index]; });
  updateColorMixer(color);
  showColorMixer(true);
  syncBrushControls();
  colorSliders[0].focus();
};
$('back-to-palette').onclick = () => {
  showColorMixer(false);
  syncBrushControls();
  $('make-color').focus();
};
for (const slider of colorSliders) slider.oninput = () => updateColorMixer();
$('use-mixed-color').onclick = () => selectColor(getComputedStyle($('mixed-color')).backgroundColor);
for (const [name, label] of drawingColors) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'swatch';
  button.dataset.name = name;
  button.setAttribute('aria-label', label);
  button.title = label;
  button.setAttribute('aria-pressed', name === 'ink');
  button.onclick = () => selectColor(getComputedStyle(button).backgroundColor, button);
  $('palette').append(button);
}
color = getComputedStyle($('palette').firstElementChild).backgroundColor;
function point(event) {
  const r = canvas.getBoundingClientRect();
  return [
    ((event.clientX - r.left) * canvas.width) / r.width,
    ((event.clientY - r.top) * canvas.height) / r.height,
  ];
}
function stroke(from, to) {
  const width = Number($('width').value);
  function segment(target, start, end) {
    const ctx = target.canvas.getContext('2d');
    ctx.save();
    if (target.item) {
      const [scaleX, scaleY] = composition.scaleFactors(target.item);
      const localStart = composition.localPoint(target.item, start);
      const localEnd = composition.localPoint(target.item, end);
      // Keep the brush round on the paper while storing the stroke on the stretched artwork.
      ctx.scale(1 / scaleX, 1 / scaleY);
      start = [localStart[0] * scaleX, localStart[1] * scaleY];
      end = [localEnd[0] * scaleX, localEnd[1] * scaleY];
    }
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.lineWidth = width;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(...start);
    ctx.lineTo(...end);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(...end, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  if (tool === 'eraser') {
    segment({ canvas: composition.base }, from, to);
    for (const item of composition.items) segment({ canvas: item.surface, item }, from, to);
  } else {
    // Split long strokes so drawing can cross between a template and the rest of the paper.
    const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / Math.max(2, width / 4)));
    let previous = from;
    for (let step = 1; step <= steps; step++) {
      const next = [from[0] + (to[0] - from[0]) * step / steps, from[1] + (to[1] - from[1]) * step / steps];
      segment(composition.paintTarget(next), previous, next);
      previous = next;
    }
  }
  render();
}
function fillAt(point) {
  const target = composition.paintTarget(point);
  const [px, py] = target.item ? composition.localPoint(target.item, point) : point;
  const ctx = target.canvas.getContext('2d', { willReadFrequently: true });
  const w = target.canvas.width,
    h = target.canvas.height;
  const start =
    Math.min(h - 1, Math.max(0, Math.floor(py))) * w + Math.min(w - 1, Math.max(0, Math.floor(px)));
  const frame = ctx.getImageData(0, 0, w, h),
    data = frame.data;
  const before = data.slice(start * 4, start * 4 + 4);
  const after = [...rgbChannels(color), 255];
  if (after.every((v, i) => v === before[i])) return;
  const queue = new Int32Array(w * h),
    seen = new Uint8Array(w * h);
  let tail = 1;
  queue[0] = start;
  seen[start] = 1;
  function add(pixel) {
    if (seen[pixel]) return;
    seen[pixel] = 1;
    for (let i = 0; i < 4; i++) if (Math.abs(data[4 * pixel + i] - before[i]) > 30) return;
    queue[tail++] = pixel;
  }
  for (let head = 0; head < tail; head++) {
    const p = queue[head],
      x = p % w;
    if (before[3] === 0 && (x === 0 || x === w - 1 || p < w || p >= w * (h - 1))) {
      say('線で囲んだところをタップしてね。');
      return;
    }
    if (x) add(p - 1);
    if (x < w - 1) add(p + 1);
    if (p >= w) add(p - w);
    if (p < w * (h - 1)) add(p + w);
  }
  remember();
  for (let i = 0; i < tail; i++) data.set(after, queue[i] * 4);
  ctx.putImageData(frame, 0, 0);
  composition.invalidateBounds();
  refresh();
  if (hasInk) drawingActivity();
}
function templateAt(here) {
  return composition.hit(here, true) ?? (composition.containsActive(here) ? composition.active : null);
}
function touchFrame() {
  const [[x1, y1], [x2, y2]] = moveTouches.values();
  return {
    center: [(x1 + x2) / 2, (y1 + y2) / 2],
    distance: Math.hypot(x2 - x1, y2 - y1),
    angle: Math.atan2(y2 - y1, x2 - x1),
  };
}
function project([x, y], [originX, originY], [axisX, axisY]) {
  return (x - originX) * axisX + (y - originY) * axisY;
}
function startMove(event, here) {
  const touch = event.pointerType === 'touch';
  if (pointer !== null) {
    if (!touch || moveTouches.size !== 1 || drag?.kind === 'gesture') return;
    const item = drag?.item ?? templateAt(here) ?? composition.active;
    moveTouches.set(event.pointerId, here);
    canvas.setPointerCapture(event.pointerId);
    const frame = touchFrame();
    composition.activeId = item.id;
    canvas.dataset.dragging = 'true';
    drag = {
      kind: 'gesture', item, anchor: composition.localPoint(item, frame.center),
      distance: Math.max(1, frame.distance), pointerAngle: frame.angle,
      scale: item.scale, angle: item.angle, moved: drag?.moved ?? false,
    };
    refresh();
    return;
  }

  const handle = event.target.closest('.transform-handle');
  const item = handle ? composition.active : templateAt(here);
  if (!item && !touch) return;
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  if (touch) moveTouches.set(pointer, here);
  if (!item) return; // The second finger can start a gesture when the first lands on blank paper.

  const stretch = handle?.dataset.stretch;
  const kind = !handle ? 'move' : stretch ? 'stretch' : handle.id === 'rotate-handle' ? 'rotate' : 'resize';
  const cycleOnTap = kind === 'move' && item.id === composition.activeId;
  composition.activeId = item.id;
  canvas.dataset.dragging = 'true';
  drag = { kind, item, start: here, x: item.x, y: item.y, scale: item.scale, angle: item.angle, moved: false, cycleOnTap };
  if (kind === 'move') {
    drag.tapRadius = (touch ? 8 : 4) * canvas.width / canvas.getBoundingClientRect().width;
  }
  if (kind === 'rotate') drag.pointerAngle = Math.atan2(here[1] - item.y, here[0] - item.x);
  if (kind === 'resize') {
    const geometry = composition.geometry(drawingViewport.view);
    drag.anchor = geometry.corners[(Number(handle.dataset.corner) + 2) % 4];
    drag.vector = [here[0] - drag.anchor[0], here[1] - drag.anchor[1]];
    drag.distanceSquared = Math.max(1, drag.vector[0] ** 2 + drag.vector[1] ** 2);
  } else if (kind === 'stretch') {
    const { anchor, direction } = composition.geometry(drawingViewport.view).sides[stretch];
    const radians = (item.angle + (stretch === 'stretchY' ? 90 : 0)) * Math.PI / 180;
    const axis = [direction * Math.cos(radians), direction * Math.sin(radians)];
    drag.stretch = {
      property: stretch, factor: item[stretch] ?? 1, axis,
      span: Math.max(1, project(here, anchor, axis)), center: project([item.x, item.y], anchor, axis),
    };
  }
  refresh();
}
function rememberDrag() {
  if (drag.moved) return;
  remember();
  drag.moved = true;
}
function transformWithTwoFingers() {
  const { center, distance, angle } = touchFrame();
  if (distance < 1) return;
  rememberDrag();
  const { item, anchor } = drag;
  item.scale = resizeFactor(drag.scale * distance / drag.distance, item.scale);
  item.angle = normalizedAngle(drag.angle + (angle - drag.pointerAngle) * 180 / Math.PI);
  // Keep the same point of the artwork beneath the midpoint as the fingers move.
  const [x, y] = composition.worldPoint(item, anchor);
  composition.move(item, item.x + center[0] - x, item.y + center[1] - y);
  render();
  refreshTemplates();
}
canvas.parentElement.onpointerdown = (event) => {
  if (busy || $('tools').disabled || event.button !== 0 || (tool !== 'move' && pointer !== null)) return;
  event.preventDefault();
  const here = point(event);
  if (tool === 'move') {
    startMove(event, here);
    return;
  }
  if (tool === 'stamp') {
    remember();
    composition.addStamp(activeStamp, here, Math.max(minimumScale, 0.7 * drawingViewport.view.size));
    refresh();
    drawingActivity();
    return;
  }
  if (tool === 'bucket') {
    fillAt(here);
    return;
  }
  remember();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  lastPoint = here;
  stroke(lastPoint, lastPoint);
  if (tool !== 'eraser' || hasInk) drawingActivity();
  $('hint').hidden = true;
};
canvas.onpointermove = (event) => {
  const previousTouch = moveTouches.get(event.pointerId);
  if (pointer !== event.pointerId && !previousTouch) return;
  const next = point(event);
  if (previousTouch) {
    if (next[0] === previousTouch[0] && next[1] === previousTouch[1]) return;
    moveTouches.set(event.pointerId, next);
    if (drag?.kind === 'gesture') {
      if (moveTouches.size === 2) transformWithTwoFingers();
      return;
    }
  }
  if (drag) {
    if (!drag.moved && drag.kind === 'move' &&
        Math.hypot(next[0] - drag.start[0], next[1] - drag.start[1]) < drag.tapRadius) return;
    if (next[0] !== drag.start[0] || next[1] !== drag.start[1]) rememberDrag();
    if (drag.kind === 'rotate') {
      const angle = Math.atan2(next[1] - drag.y, next[0] - drag.x);
      const degrees = drag.angle + (angle - drag.pointerAngle) * 180 / Math.PI;
      drag.item.angle = normalizedAngle(event.shiftKey ? Math.round(degrees / 15) * 15 : degrees);
    } else if (drag.kind === 'resize') {
      const dx = next[0] - drag.anchor[0], dy = next[1] - drag.anchor[1];
      const ratio = (dx * drag.vector[0] + dy * drag.vector[1]) / drag.distanceSquared;
      drag.item.scale = resizeFactor(drag.scale * ratio, drag.item.scale);
      const actualRatio = drag.item.scale / drag.scale;
      composition.move(drag.item, drag.anchor[0] + (drag.x - drag.anchor[0]) * actualRatio,
        drag.anchor[1] + (drag.y - drag.anchor[1]) * actualRatio);
    } else if (drag.kind === 'stretch') {
      const { property, factor, axis, span, center } = drag.stretch;
      const ratio = 1 + project(next, drag.start, axis) / span;
      const nextFactor = resizeFactor(factor * ratio, drag.item[property] ?? 1);
      drag.item[property] = nextFactor;
      const shift = center * (nextFactor / factor - 1);
      composition.move(drag.item, drag.x + axis[0] * shift, drag.y + axis[1] * shift);
    } else {
      composition.move(drag.item, drag.x + next[0] - drag.start[0], drag.y + next[1] - drag.start[1]);
    }
    render();
    refreshTemplates();
    return;
  }
  if (tool !== 'move') {
    stroke(lastPoint, next);
    lastPoint = next;
  }
};
function finishStroke(event) {
  if (moveTouches.delete(event.pointerId)) {
    // Wait for both fingers to lift before accepting a new drag.
    if (moveTouches.size) {
      pointer = moveTouches.keys().next().value;
      return;
    }
  } else if (pointer !== event.pointerId) return;
  pointer = null;
  if (drag?.moved) drawingActivity();
  else if (drag?.cycleOnTap && event.type === 'pointerup') {
    const next = composition.nextHit(drag.start);
    if (next) composition.activeId = next.id;
  }
  if (!drag) composition.invalidateBounds();
  drag = null;
  delete canvas.dataset.dragging;
  refresh();
}
canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = finishStroke;
function normalizedAngle(angle) {
  return Math.round(((angle + 180) % 360 + 360) % 360 - 180);
}
for (const button of $('transform-handles').children) {
  function adjust(direction, large = false) {
    if (busy || pointer !== null || !composition.active) return;
    const item = composition.active;
    if (button.id !== 'rotate-handle') {
      const property = button.dataset.stretch || 'scale';
      setSelectedSize(property, (item[property] ?? 1) + direction * (large ? 0.1 : 0.05));
      return;
    }
    remember();
    item.angle = normalizedAngle(item.angle + direction * (large ? 15 : 5));
    refresh();
    drawingActivity();
  }
  button.onkeydown = (event) => {
    const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    adjust(direction, event.shiftKey);
  };
  button.onclick = (event) => { if (event.detail === 0) adjust(1); };
}
canvas.onkeydown = (event) => {
  if (busy || pointer !== null || tool !== 'move' || !composition.active || event.altKey || event.ctrlKey || event.metaKey) return;
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!direction) return;
  event.preventDefault();
  remember();
  const item = composition.active, step = event.shiftKey ? 20 : 5;
  composition.move(item, item.x + direction[0] * step, item.y + direction[1] * step);
  refresh();
  drawingActivity();
};
$('undo').onclick = () => {
  if (busy || pointer !== null) return;
  const previous = history.pop();
  if (previous) {
    composition.restore(previous);
    draftDirty = true;
  }
  transformControl = null;
  upload = null;
  refresh();
};
function png() {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('PNGを作れませんでした。'))),
      'image/png',
    ),
  );
}
const slotSelect = $('slot');
for (const id of slotIds) slotSelect.add(new Option(id + '番', id));
let inventoryRequest = 0;
function renderSlots(inventory) {
  for (const option of slotSelect.options) {
    if (!option.value) continue;
    const id = option.value;
    const card = inventory?.cards[id];
    const active = card?.expires > Date.now();
    let label = '';
    if (!inventory) label = '（未確認）';
    else if (inventory.used.has(id)) label = '（使用済み）';
    else if (active) label = card.owner === owner ? '（この端末で描画中）' : '（描画中）';
    option.disabled = !inventory || inventory.used.has(id) || (active && card.owner !== owner);
    option.text = id + '番' + label;
  }
}
async function refreshSlots() {
  const request = ++inventoryRequest;
  const status = $('availability');
  $('reload-slots').disabled = true;
  status.textContent = 'カードの空き状況を確認しています…';
  try {
    const inventory = await cardInventory($('token').value.trim() || currentToken());
    if (request !== inventoryRequest) return;
    renderSlots(inventory);
    const free = slotIds.filter(
      (id) => !inventory.used.has(id) && !(inventory.cards[id]?.expires > Date.now()),
    ).length;
    if (slotSelect.selectedOptions[0]?.disabled) {
      status.textContent =
        slotSelect.selectedOptions[0].text + 'です。ほかの番号を選んでください。';
    } else {
      status.textContent = '空きは' + free + '枚です。';
    }
  } catch {
    if (request === inventoryRequest) {
      renderSlots(null);
      status.textContent =
        '空き状況を取得できませんでした。通信とトークンを確認して更新してください。';
    }
  } finally {
    if (request === inventoryRequest) $('reload-slots').disabled = false;
  }
}
$('reload-slots').onclick = refreshSlots;
function openSettings() {
  const token = currentToken();
  $('connection').textContent = '送信するにはスタッフの設定が必要です。';
  if (token) {
    $('connection').textContent = temporaryToken
      ? 'このタブは接続済みです。'
      : 'このブラウザにトークンを保存済みです。';
  }
  $('slot').value = preferred;
  $('disconnect').hidden = !token;
  renderSlots(null);
  settings.showModal();
  refreshSlots();
}
$('setup').onclick = openSettings;
if (!localPhone) {
  installCardPicker([$('choose-instructions-card'), $('choose-studio-card')], async (selection) => {
    const token = currentToken();
    if (!token) throw new Error('先に「端末設定」でGitHubトークンを保存してください。');
    if (!selection) {
      const inventory = await cardInventory(token);
      return { available: availableCardNumbers(inventory, owner), card: lease?.slot };
    }
    if (acquiring) await acquiring.catch(() => {});
    if (busy || submittedCard) throw new Error('作品の受付中です。');
    await claim(token, selection);
    preferred = selection;
    draftDirty = true;
    saveDraft();
  });
}
$('close').onclick = () => settings.close();
settings.addEventListener('cancel', (event) => {
  if (editingSettings) event.preventDefault();
});
setInterval(() => {
  if (settings.open && !document.hidden && !editingSettings && !$('reload-slots').disabled)
    refreshSlots();
}, 30000);
settings.addEventListener('close', () => {
  inventoryRequest++;
  $('token').value = '';
});
function lockSettings(locked) {
  editingSettings = locked;
  for (const control of $('settings-form').elements) control.disabled = locked;
}
$('disconnect').onclick = async () => {
  const token = currentToken();
  lockSettings(true);
  try {
    clearStaffToken();
    temporaryToken = '';
    let released = true;
    if (token && lease) {
      try {
        await releaseCard(token, owner);
      } catch {
        released = false;
      }
    }
    forgetCard();
    settings.close();
    cardStatus('カード番号を確保するには端末設定が必要です。');
    say(
      released
        ? '接続を解除しました。'
        : '接続を解除しました。カードの予約は期限が来ると空きに戻ります。',
    );
  } catch {
    $('connection').textContent = '保存したトークンを削除できませんでした。';
  } finally {
    lockSettings(false);
  }
};
$('settings-form').onsubmit = async (e) => {
  e.preventDefault();
  if (editingSettings) return;
  const enteredToken = $('token').value.trim();
  const next = enteredToken || currentToken();
  if (!next) {
    $('connection').textContent = 'トークンを入力してください。';
    $('token').focus();
    return;
  }
  if (slotSelect.selectedOptions[0]?.disabled) {
    $('connection').textContent = '空き番号を選ぶか、自動で使う設定を選んでください。';
    slotSelect.focus();
    return;
  }
  const selection = slotSelect.value;
  lockSettings(true);
  try {
    if (hasInk || lease || selection) await claim(next, selection);
    else if (enteredToken) await cardInventory(next);
    if (!lease) cardStatus('描き始めると、空いているカード番号を確保します。');
    const storage = saveStaffToken(next);
    temporaryToken = storage ? '' : next;
    preferred = selection;
    draftDirty = true;
    saveDraft();
    retryPendingRounds();
    settings.close();
    say(
      temporaryToken
        ? 'このタブは接続しました。ブラウザに保存できませんでした。'
        : storage === 'sessionStorage' ? 'このタブに端末設定を保存しました。'
        : 'このブラウザに端末設定を保存しました。',
    );
  } catch (error) {
    $('connection').textContent = error.message;
    await refreshSlots();
  } finally {
    lockSettings(false);
  }
};
function showReceipt(id) {
  submittedCard = id;
  clearTimeout(expiryTimer);
  $('assigned').textContent = id;
  const viewer = 'v/?id=' + id + '&view=3d';
  $('view-link').href = viewer;
  $('wait-game-link').href = viewer + '&play=1';
  showWorkshopPhase('receipt', { focus: false });
  $('setup').disabled = true;
  $('view-link').focus();
}
$('send').onclick = async () => {
  if (busy || pointer !== null || submittedCard || !hasInk) return;
  const token = currentToken();
  if (!token) {
    openSettings();
    return;
  }
  busy = true;
  $('tools').disabled = true;
  $('setup').disabled = true;
  say('絵を送信しています…');
  refresh();
  try {
    if (acquiring) await acquiring;
    if (!lease) await claim(token, preferred);
    upload ??= await prepareUpload(await png());
    if (currentToken() !== token)
      throw new Error('端末の接続が変わりました。もう一度「完成」を押してください。');
    const id = await submitDrawing(token, upload, owner, lease.slot);
    saveReceipt(id, composition.name, canvas);
    await draft?.clear();
    showReceipt(id);
  } catch (error) {
    say(
      error instanceof TypeError
        ? '通信が途切れました。絵は残っています。もう一度「完成」を押してください。'
        : error.message,
    );
  } finally {
    busy = false;
    $('tools').disabled = false;
    $('setup').disabled = Boolean(submittedCard);
    refresh();
  }
};
const savedCard = readReceipt();
retryPendingRounds();
window.addEventListener('online', retryPendingRounds);
window.setInterval(retryPendingRounds, 30000);
if (!localPhone && slotIds.includes(savedCard)) showReceipt(savedCard);
else if (currentToken()) cardStatus('描き始めると、空いているカード番号を確保します。');
refresh();

if (draft && !submittedCard) {
  $('begin-drawing').disabled = true;
  draft.read().then((saved) => {
    if (!saved?.drawing || !Number.isFinite(saved.startedAt) || submittedCard) return;
    composition.restore(saved.drawing);
    composition.nextId = saved.nextId;
    owner = saved.owner;
    lease = saved.lease;
    preferred = saved.preferred;
    drawingStartedAt = saved.startedAt;
    const { x, y, size } = saved.view;
    drawingViewport.setView(x, y, size);
    showWorkshopPhase('studio', { focus: false });
    drawingTimeGuide.start(drawingStartedAt);
    if (lease) showReservedCard();
    refresh();
    say('描きかけの絵を復元しました。');
  }).catch(() => {
    say('この端末に保存した絵を読み込めませんでした。');
  }).finally(() => { $('begin-drawing').disabled = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraft(); });
}
