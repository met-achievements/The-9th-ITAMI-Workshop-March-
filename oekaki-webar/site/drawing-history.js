const tileSize = 32;

function forEachTile(width, height, visit) {
  let index = 0;
  for (let y = 0; y < height; y += tileSize) {
    for (let x = 0; x < width; x += tileSize) {
      visit(index++, x, y, Math.min(tileSize, width - x), Math.min(tileSize, height - y));
    }
  }
}

// Keep solid tiles as a single color and share unchanged tiles between snapshots.
function readTile(pixels, stride, x, y, width, height, previous = -1) {
  const first = pixels[y * stride + x];
  const wasSolid = typeof previous === 'number';
  let unchanged = true;
  let solid = true;
  for (let row = 0; row < height && (unchanged || solid); row++) {
    const start = (y + row) * stride + x;
    for (let column = 0; column < width; column++) {
      const pixel = pixels[start + column];
      unchanged &&= pixel === (wasSolid ? previous : previous[row * width + column]);
      solid &&= pixel === first;
      if (!unchanged && !solid) break;
    }
  }
  if (unchanged) return previous;
  if (solid) return first;

  const tile = new Uint32Array(width * height);
  for (let row = 0; row < height; row++) {
    const start = (y + row) * stride + x;
    tile.set(pixels.subarray(start, start + width), row * width);
  }
  return tile;
}

function packImage({ data, width, height }, previous) {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const reusable = previous?.width === width && previous.height === height;
  let tiles = reusable ? previous.tiles : [];
  forEachTile(width, height, (index, x, y, tileWidth, tileHeight) => {
    const tile = readTile(pixels, width, x, y, tileWidth, tileHeight, tiles[index]);
    if (tile === tiles[index]) return;
    if (tiles === previous?.tiles) tiles = tiles.slice();
    tiles[index] = tile;
  });
  return tiles === previous?.tiles ? previous : { width, height, tiles };
}

function unpackImage({ width, height, tiles }) {
  const image = new ImageData(width, height);
  const pixels = new Uint32Array(image.data.buffer);
  forEachTile(width, height, (index, x, y, tileWidth, tileHeight) => {
    const tile = tiles[index];
    if (tile === 0) return;
    for (let row = 0; row < tileHeight; row++) {
      const start = (y + row) * width + x;
      if (typeof tile === 'number') pixels.fill(tile, start, start + tileWidth);
      else pixels.set(tile.subarray(row * tileWidth, (row + 1) * tileWidth), start);
    }
  });
  return image;
}

export class DrawingHistory {
  #composition;
  #undo = [];
  #redo = [];
  #latest;

  constructor(composition) {
    this.#composition = composition;
  }

  get canUndo() {
    return this.#undo.length > 0;
  }

  get canRedo() {
    return this.#redo.length > 0;
  }

  remember() {
    this.#undo.push(this.#capture());
    this.clearRedo();
  }

  clearRedo() {
    if (this.canRedo) this.#redo = [];
  }

  checkpoint() {
    return { undoLength: this.#undo.length, redo: this.#redo };
  }

  cancel({ undoLength, redo }) {
    const before = this.#undo[undoLength];
    if (!before) return false;
    this.#restore(before);
    this.#undo.length = undoLength;
    this.#redo = redo;
    return true;
  }

  undo() {
    return this.#move(this.#undo, this.#redo);
  }

  redo() {
    return this.#move(this.#redo, this.#undo);
  }

  #move(from, to) {
    if (!from.length) return false;
    to.push(this.#capture());
    this.#restore(from.pop());
    return true;
  }

  #capture() {
    const { base, items, activeId } = this.#composition.snapshot();
    const previous = this.#latest;
    this.#latest = {
      base: packImage(base, previous?.base),
      items: items.map(({ pixels, ...item }) => ({
        ...item, pixels: packImage(pixels, previous?.items.find(({ id }) => id === item.id)?.pixels),
      })),
      activeId,
    };
    return this.#latest;
  }

  #restore(state) {
    this.#composition.restore({
      base: unpackImage(state.base),
      items: state.items.map(({ pixels, ...item }) => ({ ...item, pixels: unpackImage(pixels) })),
      activeId: state.activeId,
    });
    this.#latest = state;
  }
}
