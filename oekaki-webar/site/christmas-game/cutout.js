const visibleAlpha = 16;
const pieceSize = 46; // The other decorations use a 50-unit drawing space.

function inkBounds(pixels, width, height) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] < visibleAlpha) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  return right < left ? null : { left, top, right, bottom };
}

function removeWhitePaper(pixels, width, { left, top, right, bottom }) {
  const isWhite = (i) => pixels[4 * i] >= 240 && pixels[4 * i + 1] >= 240 && pixels[4 * i + 2] >= 240;
  const border = [];
  for (let x = left; x <= right; x++) border.push(top * width + x, bottom * width + x);
  for (let y = top + 1; y < bottom; y++) border.push(y * width + left, y * width + right);
  const whiteEdges = border.filter((i) => pixels[4 * i + 3] >= 230 && isWhite(i)).length;
  if (whiteEdges < border.length * 0.8) return;

  // Flood from the outside of the paper so enclosed whites, such as a snowman's face, survive.
  const outside = new Uint8Array(pixels.length / 4);
  const queue = [];
  function visit(i) {
    if (outside[i] || (pixels[4 * i + 3] >= visibleAlpha && !isWhite(i))) return;
    outside[i] = 1;
    queue.push(i);
  }
  border.forEach(visit);
  for (let n = 0; n < queue.length; n++) {
    const i = queue[n], x = i % width, y = Math.floor(i / width);
    if (x > left) visit(i - 1);
    if (x < right) visit(i + 1);
    if (y > top) visit(i - width);
    if (y < bottom) visit(i + width);
  }
  // A completely white drawing on transparency can itself be the intended piece.
  if (queue.length === (right - left + 1) * (bottom - top + 1)) return;
  for (const i of queue) pixels[4 * i + 3] = 0;
}

// Matter accepts convex parts. Short horizontal bands follow slopes and keep open
// notches and separate strokes, instead of wrapping one convex hull around the whole picture.
function collisionParts(pixels, stride, box, scale, bands, hull) {
  const { left, top, right, bottom } = box;
  const longest = Math.max(right - left + 1, bottom - top + 1);
  const bandHeight = Math.ceil(longest / bands), cellWidth = Math.ceil(longest / (bands * 2));
  const centerX = (left + right + 1) / 2, centerY = (top + bottom + 1) / 2;
  const parts = [];
  for (let y = top; y <= bottom; y += bandHeight) {
    const points = [];
    function finishSpan() {
      if (!points.length) return;
      const vertices = hull(points).map((p) => [(p.x - centerX) * scale, (p.y - centerY) * scale]);
      parts.push({ points: vertices });
      points.length = 0;
    }
    const endY = Math.min(y + bandHeight, bottom + 1);
    for (let x = left; x <= right; x += cellWidth) {
      const countBefore = points.length;
      const endX = Math.min(x + cellWidth, right + 1);
      for (let row = y; row < endY; row++) {
        let first = x, last = endX - 1;
        while (first <= last && pixels[(row * stride + first) * 4 + 3] < visibleAlpha) first++;
        if (first > last) continue;
        while (pixels[(row * stride + last) * 4 + 3] < visibleAlpha) last--;
        points.push({ x: first, y: row }, { x: last + 1, y: row },
          { x: last + 1, y: row + 1 }, { x: first, y: row + 1 });
      }
      if (countBefore === points.length) finishSpan();
    }
    finishSpan();
  }
  return parts;
}

export function drawingShape(pixels, width, height, hull) {
  const original = inkBounds(pixels, width, height);
  if (!original) return null;
  removeWhitePaper(pixels, width, original);
  const box = inkBounds(pixels, width, height);
  const w = box.right - box.left + 1, h = box.bottom - box.top + 1;
  const scale = pieceSize / Math.max(w, h);
  let parts = collisionParts(pixels, width, box, scale, 12, hull);
  // Bound the number of collision pairs on store tablets even for very speckled pictures.
  if (parts.length > 36) parts = collisionParts(pixels, width, box, scale, 6, hull);
  return { box, width: w * scale, height: h * scale, parts };
}

export function makeDrawingPiece(image, hull) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const bitmap = context.getImageData(0, 0, canvas.width, canvas.height);
  const shape = drawingShape(bitmap.data, canvas.width, canvas.height, hull);
  if (!shape) return null;
  const { box, width, height, parts } = shape;
  const cutout = document.createElement('canvas');
  cutout.width = box.right - box.left + 1;
  cutout.height = box.bottom - box.top + 1;
  cutout.getContext('2d').putImageData(bitmap, -box.left, -box.top);
  return { artwork: { image: cutout, width, height }, parts };
}
