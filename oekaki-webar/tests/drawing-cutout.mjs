import assert from 'node:assert/strict';
import { test } from 'node:test';
import Matter from '../site/christmas-game/vendor/matter.min.js';
import { drawingShape } from '../site/christmas-game/cutout.js';

function bitmap(width, height, colorAt) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) pixels.set(colorAt(x, y), (y * width + x) * 4);
  }
  return pixels;
}

const ink = [24, 96, 52, 255], white = [255, 255, 255, 255], clear = [0, 0, 0, 0];

test('the cutout keeps the aspect ratio and collides along the arms of a drawing, including separate marks', () => {
  const pixels = bitmap(40, 32, (x, y) => {
    const stocking = x >= 6 && x < 26 && y >= 4 && y < 28 && (x < 12 || y >= 21);
    const dot = x >= 26 && x < 30 && y >= 4 && y < 8;
    return stocking || dot ? ink : clear;
  });
  const shape = drawingShape(pixels, 40, 32, Matter.Vertices.hull);
  assert.deepEqual(shape.box, { left: 6, top: 4, right: 29, bottom: 27 });
  assert.equal(shape.width, 46);
  assert.equal(shape.height, 46);
  const bodies = shape.parts.map(({ points }) => {
    const vertices = Matter.Vertices.clockwiseSort(points.map(([x, y]) => ({ x, y })));
    return Matter.Body.create({ vertices, position: Matter.Vertices.centre(vertices) });
  });
  function touches(x, y) {
    return Matter.Query.point(bodies, { x: (x - 18) * 46 / 24, y: (y - 16) * 46 / 24 }).length > 0;
  }
  assert.ok(touches(9, 9));
  assert.ok(touches(22, 25));
  assert.ok(touches(28, 6));
  assert.equal(touches(20, 12), false);
});

test('white paper connected to the outside is removed, while an enclosed white detail remains', () => {
  const pixels = bitmap(40, 32, (x, y) => {
    if (x < 7 || x >= 33 || y < 4 || y >= 28) return clear;
    if (x >= 14 && x < 26 && y >= 7 && y < 25) return x >= 17 && x < 23 && y >= 12 && y < 19 ? white : ink;
    return [250, 251, 247, 255];
  });
  const shape = drawingShape(pixels, 40, 32, Matter.Vertices.hull);
  assert.deepEqual(shape.box, { left: 14, top: 7, right: 25, bottom: 24 });
  assert.equal(shape.width / shape.height, 12 / 18);
  assert.equal(pixels[(5 * 40 + 8) * 4 + 3], 0);
  assert.equal(pixels[(15 * 40 + 19) * 4 + 3], 255);
});

test('empty images, white artwork and fragmented drawings have usable, bounded results', () => {
  assert.equal(drawingShape(new Uint8ClampedArray(64), 4, 4, Matter.Vertices.hull), null);
  const stripe = bitmap(24, 24, (x) => x === 10 ? white : clear);
  const whitePiece = drawingShape(stripe, 24, 24, Matter.Vertices.hull);
  assert.equal(whitePiece.box.left, whitePiece.box.right);
  assert.equal(whitePiece.height, 46);
  const dots = bitmap(120, 120, (x, y) => x % 10 === 0 && y % 10 === 0 ? ink : clear);
  const shape = drawingShape(dots, 120, 120, Matter.Vertices.hull);
  assert.ok(shape.parts.length > 1 && shape.parts.length <= 36);
  for (const { points } of shape.parts) assert.ok(points.length >= 3);
});
