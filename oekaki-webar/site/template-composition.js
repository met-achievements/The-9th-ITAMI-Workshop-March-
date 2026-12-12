import { drawTemplate, shapeStamps } from './drawing-templates.js?v=5';

export const templateLimit = 3;

export class TemplateComposition {
  constructor(canvas, selection) {
    this.canvas = canvas;
    this.selection = selection;
    this.base = this.surface();
    this.items = [];
    this.activeId = null;
    this.nextId = 1;
    this.boundsCache = new WeakMap();
  }

  surface(width = this.canvas.width, height = this.canvas.height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d', { willReadFrequently: true });
    return canvas;
  }

  get active() {
    return this.items.find((item) => item.id === this.activeId);
  }

  get name() {
    return this.items.filter((item) => !item.stamp).map((item) => item.name).join('・');
  }

  get templateCount() {
    return this.items.filter((item) => !item.stamp).length;
  }

  add(template, placement) {
    const count = this.templateCount;
    if (count >= templateLimit) return false;
    const positions = [[0.32, 0.58], [0.70, 0.58], [0.50, 0.28]];
    const [x, y] = placement?.position ?? positions.find(([x, y]) => this.items.every((item) =>
      Math.hypot(item.x - x * this.canvas.width, item.y - y * this.canvas.height) > this.canvas.width * 0.18,
    )) ?? positions[count];
    this.place(template, this.surface(), x * this.canvas.width, y * this.canvas.height, placement?.scale ?? 0.55);
    return true;
  }

  addStamp(stamp, [x, y], scale) {
    this.place(stamp, this.surface(256, 256), x, y, scale, true);
  }

  place(design, surface, x, y, scale, stamp = false) {
    const item = {
      id: String(this.nextId++), name: design.name, surface, x, y, angle: 0, scale, stamp,
    };
    drawTemplate(surface, design);
    this.items.push(item);
    this.activeId = item.id;
  }

  removeActive() {
    this.items = this.items.filter((item) => item.id !== this.activeId);
    this.activeId = this.items.at(-1)?.id ?? null;
  }

  orderTarget(direction) {
    const index = this.items.findIndex((item) => item.id === this.activeId);
    if (index < 0) return -1;
    return {
      front: this.items.length - 1,
      forward: Math.min(this.items.length - 1, index + 1),
      backward: Math.max(0, index - 1),
      back: 0,
    }[direction] ?? index;
  }

  canReorder(direction) {
    const index = this.items.findIndex((item) => item.id === this.activeId);
    return index >= 0 && this.orderTarget(direction) !== index;
  }

  reorderActive(direction) {
    if (!this.canReorder(direction)) return false;
    const index = this.items.findIndex((item) => item.id === this.activeId);
    const target = this.orderTarget(direction);
    const [item] = this.items.splice(index, 1);
    this.items.splice(target, 0, item);
    return true;
  }

  scaleFactors({ scale, stretchX = 1, stretchY = 1 }) {
    return [scale * stretchX, scale * stretchY];
  }

  localPoint(item, [x, y]) {
    const angle = -item.angle * Math.PI / 180;
    const dx = x - item.x, dy = y - item.y;
    const [scaleX, scaleY] = this.scaleFactors(item);
    return [
      (dx * Math.cos(angle) - dy * Math.sin(angle)) / scaleX + item.surface.width / 2,
      (dx * Math.sin(angle) + dy * Math.cos(angle)) / scaleY + item.surface.height / 2,
    ];
  }

  worldPoint(item, [x, y]) {
    const angle = item.angle * Math.PI / 180;
    const [scaleX, scaleY] = this.scaleFactors(item);
    const dx = (x - item.surface.width / 2) * scaleX;
    const dy = (y - item.surface.height / 2) * scaleY;
    return [item.x + dx * Math.cos(angle) - dy * Math.sin(angle),
      item.y + dx * Math.sin(angle) + dy * Math.cos(angle)];
  }

  invalidateBounds() {
    this.boundsCache = new WeakMap();
  }

  bounds(item) {
    if (this.boundsCache.has(item.surface)) return this.boundsCache.get(item.surface);
    const { width, height } = item.surface;
    const pixels = item.surface.getContext('2d').getImageData(0, 0, width, height).data;
    let left = width, top = height, right = 0, bottom = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
    }
    const bounds = left < right ? { left, top, right, bottom } : { left: 0, top: 0, right: width, bottom: height };
    this.boundsCache.set(item.surface, bounds);
    return bounds;
  }

  geometry({ x: viewX = 0, y: viewY = 0, size = 1 } = {}) {
    const item = this.active;
    if (!item) return null;
    const unit = this.canvas.width / (this.canvas.getBoundingClientRect().width || this.canvas.width);
    const [scaleX, scaleY] = this.scaleFactors(item);
    const padX = 10 * unit / scaleX, padY = 10 * unit / scaleY;
    const bounds = this.bounds(item);
    const left = bounds.left - padX, right = bounds.right + padX;
    const top = bounds.top - padY, bottom = bounds.bottom + padY;
    const midX = (left + right) / 2, midY = (top + bottom) / 2;
    const corners = [[left, top], [right, top], [right, bottom], [left, bottom]].map((p) => this.worldPoint(item, p));
    const topMiddle = this.worldPoint(item, [midX, top]);
    const rotate = this.worldPoint(item, [midX, top - 44 * unit / scaleY]);
    const { width, height } = this.canvas;
    const keepVisible = ([x, y], margin = 24) => [
      Math.max(viewX * width + margin * unit, Math.min((viewX + size) * width - margin * unit, x)),
      Math.max(viewY * height + margin * unit, Math.min((viewY + size) * height - margin * unit, y)),
    ];
    const middle = this.worldPoint(item, [midX, midY]);
    const centerGap = ([x, y]) => Math.max(Math.abs(x - middle[0]), Math.abs(y - middle[1]));
    function positionSide(point) {
      const distance = centerGap(point);
      const reach = Math.max(1, 24 * unit / (distance || 1));
      return keepVisible([middle[0] + (point[0] - middle[0]) * reach, middle[1] + (point[1] - middle[1]) * reach]);
    }
    function stretchSide(front, back) {
      const preferred = positionSide(front);
      if (centerGap(preferred) >= 24 * unit) return { handle: preferred, anchor: back, direction: 1 };
      // Near the paper's edge, keep the grip from covering the area used to move the stamp.
      const opposite = positionSide(back);
      return centerGap(opposite) > centerGap(preferred)
        ? { handle: opposite, anchor: front, direction: -1 }
        : { handle: preferred, anchor: back, direction: 1 };
    }
    const sides = item.stamp ? {
      stretchX: stretchSide(this.worldPoint(item, [right, midY]), this.worldPoint(item, [left, midY])),
      stretchY: stretchSide(this.worldPoint(item, [midX, bottom]), topMiddle),
    } : null;
    return { corners, topMiddle, rotate: keepVisible(rotate, 48), handles: corners.map((p) => keepVisible(p)), sides, unit };
  }

  containsActive(point) {
    if (!this.active) return false;
    const [x, y] = this.localPoint(this.active, point), bounds = this.bounds(this.active);
    return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
  }

  covers(item, point) {
    const [x, y] = this.localPoint(item, point).map(Math.floor);
    return x >= 0 && y >= 0 && x < item.surface.width && y < item.surface.height &&
      Boolean(item.surface.getContext('2d').getImageData(x, y, 1, 1).data[3]);
  }

  hit(point, preferActive = false) {
    const active = this.active;
    if (preferActive && active && this.covers(active, point)) return active;
    return this.items.findLast((item) => this.covers(item, point)) ?? null;
  }

  nextHit(point) {
    const ordered = [...this.items].reverse();
    const selected = ordered.findIndex((item) => item.id === this.activeId);
    if (selected < 0) return this.hit(point);
    return [...ordered.slice(selected + 1), ...ordered.slice(0, selected)]
      .find((item) => this.covers(item, point));
  }

  paintTarget(point) {
    const item = this.hit(point);
    return { canvas: item?.surface ?? this.base, item };
  }

  move(item, x, y) {
    item.x = Math.min(this.canvas.width, Math.max(0, x));
    item.y = Math.min(this.canvas.height, Math.max(0, y));
  }

  transform(ctx, item) {
    ctx.translate(item.x, item.y);
    ctx.rotate(item.angle * Math.PI / 180);
    ctx.scale(...this.scaleFactors(item));
    ctx.translate(-item.surface.width / 2, -item.surface.height / 2);
  }

  render(showSelection = false, view) {
    const ctx = this.canvas.getContext('2d');
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.base, 0, 0);
    for (const item of this.items) {
      ctx.save();
      this.transform(ctx, item);
      ctx.drawImage(item.surface, 0, 0);
      ctx.restore();
    }
    const overlay = this.selection.getContext('2d');
    overlay.clearRect(0, 0, this.selection.width, this.selection.height);
    if (!showSelection || !this.active) return null;
    const geometry = this.geometry(view);
    overlay.save();
    overlay.strokeStyle = '#09634e';
    overlay.lineWidth = 2 * geometry.unit;
    overlay.beginPath();
    overlay.moveTo(...geometry.corners[0]);
    for (const corner of geometry.corners.slice(1)) overlay.lineTo(...corner);
    overlay.closePath();
    overlay.stroke();
    overlay.strokeStyle = '#7651b6';
    overlay.beginPath();
    overlay.moveTo(...geometry.topMiddle);
    overlay.lineTo(...geometry.rotate);
    overlay.stroke();
    overlay.restore();
    return geometry;
  }

  snapshot() {
    const pixels = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return {
      base: pixels(this.base), activeId: this.activeId,
      items: this.items.map(({ surface, ...item }) => ({ ...item, pixels: pixels(surface) })),
    };
  }

  restore(state) {
    this.invalidateBounds();
    this.base.getContext('2d').putImageData(state.base, 0, 0);
    this.items = state.items.map(({ pixels, ...item }) => {
      const surface = this.surface(pixels.width, pixels.height);
      surface.getContext('2d').putImageData(pixels, 0, 0);
      const stamp = item.stamp ?? shapeStamps.some((shape) => shape.name === item.name);
      return { ...item, surface, stamp };
    });
    this.activeId = state.activeId;
  }

  importImage(image) {
    this.invalidateBounds();
    this.items = [];
    this.activeId = null;
    const ctx = this.base.getContext('2d');
    ctx.clearRect(0, 0, this.base.width, this.base.height);
    const scale = Math.min(this.base.width / image.width, this.base.height / image.height);
    const width = image.width * scale, height = image.height * scale;
    ctx.drawImage(image, (this.base.width - width) / 2, (this.base.height - height) / 2, width, height);
  }
}
