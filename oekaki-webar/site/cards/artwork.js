import design from '../branding/card-design.js?v=2';

const svgNS = 'http://www.w3.org/2000/svg';
const markerCache = new Map();
const embeddedAssets = new Map();
const assetURL = (name) => new URL('../branding/' + name + '?v=2', import.meta.url).href;
let ready;

function element(name, attributes = {}) {
  const node = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

export function prepareArtwork() {
  return (ready ??= Promise.all(Object.keys(design.images).map(async (name) => {
    const image = new Image();
    image.src = assetURL(name);
    await image.decode();
  })).catch((error) => {
    ready = undefined;
    throw error;
  }));
}

function markerFor(id) {
  if (!markerCache.has(id)) {
    const request = fetch(new URL('../assets/' + id + '/marker.svg', import.meta.url))
      .then(async (response) => {
        if (!response.ok) throw new Error('QR ' + id + ': ' + response.status);
        const marker = new DOMParser().parseFromString(await response.text(), 'image/svg+xml');
        if (marker.querySelector('parsererror') || marker.documentElement.localName !== 'svg')
          throw new Error('QRを読み込めませんでした。');
        return marker.documentElement;
      }).catch((error) => {
        markerCache.delete(id);
        throw error;
      });
    markerCache.set(id, request);
  }
  return markerCache.get(id);
}

function addInk(root, defs, id, sheet, bounds, left, top, scale, padding = 0, filterId) {
  const [x0, y0, x1, y1] = bounds;
  const [pixelWidth, pixelHeight] = design.images[sheet].size;
  const clip = element('clipPath', { id, clipPathUnits: 'userSpaceOnUse' });
  clip.append(element('rect', {
    x: left - padding, y: top - padding,
    width: (x1 - x0) * scale + 2 * padding,
    height: (y1 - y0) * scale + 2 * padding,
  }));
  defs.append(clip);
  const group = element('g', { 'clip-path': 'url(#' + id + ')' });
  const image = element('image', {
    href: assetURL(sheet), x: left - x0 * scale, y: top - y0 * scale,
    width: pixelWidth * scale, height: pixelHeight * scale,
  });
  if (filterId) image.setAttribute('filter', 'url(#' + filterId + ')');
  group.append(image);
  root.append(group);
}

// The number retains its approved outline and receives the wordmark's navy ink.
function numberLayer(root, defs, id, box, drawInk) {
  const [x, y, width, height] = box;
  const filterId = id + '-alpha';
  const maskId = id + '-mask';
  const filter = element('filter', { id: filterId, 'color-interpolation-filters': 'sRGB' });
  filter.append(element('feColorMatrix', {
    type: 'matrix',
    values: '0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  -0.2126 -0.7152 -0.0722 1 0',
  }));
  const mask = element('mask', {
    id: maskId, maskUnits: 'userSpaceOnUse', x, y, width, height,
    style: 'mask-type: alpha',
  });
  defs.append(filter, mask);
  drawInk(mask, filterId);
  root.append(element('rect', { x, y, width, height,
    fill: design.inkColor, mask: 'url(#' + maskId + ')' }));
}

export function createBrandLogo() {
  const [x0, y0, x1, y1] = design.images['workshop-logo.png'].bounds;
  const [width, height] = design.images['workshop-logo.png'].size;
  const root = element('svg', {
    viewBox: `${x0} ${y0} ${x1 - x0} ${y1 - y0}`,
    width: x1 - x0, height: y1 - y0, role: 'img', 'aria-label': 'お絵かき立体工房',
  });
  const title = element('title');
  title.textContent = 'お絵かき立体工房';
  root.append(title, element('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: 'white' }),
    element('image', { href: assetURL('workshop-logo.png'), width, height }));
  return root;
}

export async function createCardFace(id) {
  if (!/^(?:0[1-9]|[1-9][0-9]|100)$/.test(id)) throw new RangeError('カード番号が不正です。');
  const marker = await markerFor(id);
  const root = element('svg', {
    class: 'card-face', viewBox: `0 0 ${design.width} ${design.height}`,
    width: '32mm', height: '45mm', role: 'img',
    'aria-label': 'お絵かき立体工房 ' + id,
  });
  const title = element('title');
  title.textContent = 'お絵かき立体工房 ' + id;
  root.append(title, element('rect', { width: design.width, height: design.height, fill: 'white' }));
  const defs = element('defs');
  root.append(defs);
  const logo = design.images['workshop-logo.png'].bounds;
  const logoScale = Math.min(design.logoWidth / (logo[2] - logo[0]),
    design.logoMaxHeight / (logo[3] - logo[1]));
  const logoWidth = (logo[2] - logo[0]) * logoScale;
  addInk(root, defs, `card-${id}-logo`, 'workshop-logo.png', logo,
    (design.width - logoWidth) / 2, design.logoTop, logoScale, 0.03);

  if (id === '01') {
    const bounds = design.images['digits-01.png'].bounds;
    const scale = design.numberHeight / (bounds[3] - bounds[1]);
    const width = (bounds[2] - bounds[0]) * scale;
    numberLayer(root, defs, `card-${id}-number-color`,
      [(design.width - width) / 2, design.numberTop, width, design.numberHeight], (mask, filterId) => {
        addInk(mask, defs, `card-${id}-number`, 'digits-01.png', bounds,
          (design.width - width) / 2, design.numberTop, scale, 0, filterId);
      });
  } else {
    const glyphs = [...id].map((digit) => design.glyphs[digit]);
    const widths = glyphs.map((glyph) => (glyph.bounds[2] - glyph.bounds[0]) * glyph.scale);
    const width = widths.reduce((sum, value) => sum + value, 0) + design.digitGap * (glyphs.length - 1);
    numberLayer(root, defs, `card-${id}-number-color`,
      [(design.width - width) / 2, design.numberTop, width, design.numberHeight], (mask, filterId) => {
      let left = (design.width - width) / 2;
      glyphs.forEach((glyph, index) => {
        addInk(mask, defs, `card-${id}-digit-${index}`, glyph.sheet, glyph.bounds,
          left, design.numberTop + glyph.topOffset, glyph.scale, 2 * glyph.scale, filterId);
        left += widths[index] + design.digitGap;
      });
    });
  }
  const qr = document.importNode(marker, true);
  for (const [key, value] of Object.entries(design.marker)) qr.setAttribute(key, String(value));
  qr.setAttribute('aria-hidden', 'true');
  root.append(qr, element('rect', {
    x: 0.28, y: 0.28, width: design.width - 0.56, height: design.height - 0.56,
    fill: 'none', stroke: '#999', 'stroke-width': 0.56, 'stroke-dasharray': '2.3 1.6',
  }));
  return root;
}

function embeddedAsset(url) {
  if (!embeddedAssets.has(url)) {
    const promise = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error('画像を読み込めませんでした。');
      const blob = await response.blob();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }).catch((error) => {
      embeddedAssets.delete(url);
      throw error;
    });
    embeddedAssets.set(url, promise);
  }
  return embeddedAssets.get(url);
}

export async function serializeArtwork(face) {
  const clone = face.cloneNode(true);
  clone.removeAttribute('class');
  await Promise.all([...clone.querySelectorAll('image')].map(async (image) => {
    image.setAttribute('href', await embeddedAsset(image.getAttribute('href')));
  }));
  return new XMLSerializer().serializeToString(clone);
}

export async function downloadCard(face, id, format) {
  let blob = new Blob([await serializeArtwork(face)], { type: 'image/svg+xml' });
  if (format === 'png') {
    const svgURL = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = svgURL;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(32 / 25.4 * 600);
      canvas.height = Math.round(45 / 25.4 * 600);
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('画像を保存できませんでした。');
    } finally {
      URL.revokeObjectURL(svgURL);
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `QR-${id}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
