import { drawTemplate } from './drawing-templates.js';

export const templateLimit = 3;

export class TemplateComposition {
  constructor(canvas, selection) {
    this.canvas = canvas;
    this.selection = selection;
    this.base = this.surface();
    this.items = [];
    this.activeId = null;
  }

  surface() {
    const canvas = document.createElement('canvas');
    canvas.width = this.canvas.width;
    canvas.height = this.canvas.height;
    canvas.getContext('2d', { willReadFrequently: true });
    return canvas;
  }

  get active() {
    return this.items.find((item) => item.id === this.activeId);
  }

  get name() {
    return this.items.map((item) => item.name).join('・');
  }

  add(template) {
    if (this.items.length >= templateLimit) return false;
    const positions = [[0.32, 0.58], [0.70, 0.58], [0.50, 0.28]];
    const [x, y] = positions.find(([x, y]) => this.items.every((item) =>
      Math.hypot(item.x - x * this.canvas.width, item.y - y * this.canvas.height) > this.canvas.width * 0.18,
    )) ?? positions[this.items.length];
    const item = {
      id: crypto.randomUUID(), name: template.name, surface: this.surface(),
      x: x * this.canvas.width, y: y * this.canvas.height, angle: 0, scale: 0.55,
    };
    drawTemplate(item.surface, template);
    this.items.push(item);
    this.activeId = item.id;
    return true;
  }

  removeActive() {
    this.items = this.items.filter((item) => item.id !== this.activeId);
    this.activeId = this.items.at(-1)?.id ?? null;
  }

  localPoint(item, [x, y]) {
    const angle = -item.angle * Math.PI / 180;
    const dx = x - item.x, dy = y - item.y;
    return [
      (dx * Math.cos(angle) - dy * Math.sin(angle)) / item.scale + item.surface.width / 2,
      (dx * Math.sin(angle) + dy * Math.cos(angle)) / item.scale + item.surface.height / 2,
    ];
  }

  hit(point, preferActive = false) {
    const ordered = [...this.items].reverse();
    if (preferActive && this.active) {
      ordered.splice(ordered.indexOf(this.active), 1);
      ordered.unshift(this.active);
    }
    for (const item of ordered) {
      const [x, y] = this.localPoint(item, point).map(Math.floor);
      if (x < 0 || y < 0 || x >= item.surface.width || y >= item.surface.height) continue;
      if (item.surface.getContext('2d', { willReadFrequently: true }).getImageData(x, y, 1, 1).data[3])
        return item;
    }
    return null;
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
    ctx.scale(item.scale, item.scale);
    ctx.translate(-item.surface.width / 2, -item.surface.height / 2);
  }

  render(showSelection = false) {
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
    if (!showSelection || !this.active) return;
    overlay.save();
    this.transform(overlay, this.active);
    overlay.strokeStyle = '#09634e';
    overlay.lineWidth = 3 / this.active.scale;
    overlay.setLineDash([10 / this.active.scale, 7 / this.active.scale]);
    overlay.strokeRect(1, 1, this.active.surface.width - 2, this.active.surface.height - 2);
    overlay.restore();
  }

  snapshot() {
    const pixels = (canvas) => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    return {
      base: pixels(this.base), activeId: this.activeId,
      items: this.items.map(({ surface, ...item }) => ({ ...item, pixels: pixels(surface) })),
    };
  }

  restore(state) {
    this.base.getContext('2d').putImageData(state.base, 0, 0);
    this.items = state.items.map(({ pixels, ...item }) => {
      const surface = this.surface();
      surface.getContext('2d').putImageData(pixels, 0, 0);
      return { ...item, surface };
    });
    this.activeId = state.activeId;
  }

  importImage(image) {
    this.items = [];
    this.activeId = null;
    const ctx = this.base.getContext('2d');
    ctx.clearRect(0, 0, this.base.width, this.base.height);
    const scale = Math.min(this.base.width / image.width, this.base.height / image.height);
    const width = image.width * scale, height = image.height * scale;
    ctx.drawImage(image, (this.base.width - width) / 2, (this.base.height - height) / 2, width, height);
  }
}
