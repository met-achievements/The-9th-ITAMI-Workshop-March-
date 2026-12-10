// Run with PLAYWRIGHT_MODULE and optionally BROWSER_PATH / TEMPLATE_TEST_OUTPUT.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../site');
const output = process.env.TEMPLATE_TEST_OUTPUT;
const names = ['つるぎ', 'たて', 'ひこうき', 'くるま', 'まほうのステッキ', 'リボン', 'ドレス', 'ティアラ'];
const server = http.createServer((request, response) => {
  let file = path.resolve(root, '.' + decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
  if (file !== root && !file.startsWith(root + path.sep)) return response.writeHead(403).end();
  try {
    if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
    response.writeHead(200, { 'Content-Type': type });
    fs.createReadStream(file).pipe(response);
  } catch { response.writeHead(404).end(); }
});

(async () => {
  let browser;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ headless: true,
      ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {}) });
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1050 }, hasTouch: width === 390 });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('https://api.github.com/**', (route) => route.abort());
      await page.goto(process.env.TEMPLATE_TEST_URL || `http://127.0.0.1:${server.address().port}`, { waitUntil: 'networkidle' });
      await page.locator('#start-workshop').click();
      await page.locator('#begin-drawing').click();
      await page.locator('#choose-template').click();
      const buttons = page.locator('.template-option');
      assert.deepEqual(await buttons.allTextContents(), ['靴下', '雪だるま', '人型クッキー', 'プレゼント箱', '丸いオーナメント', '星', ...names]);
      assert.equal(await page.getByRole('button', { name: 'ロケット', exact: true }).count(), 0);
      if (output) {
        fs.mkdirSync(output, { recursive: true });
        await page.screenshot({ path: path.join(output, `chooser-${width}.png`), fullPage: true });
      }
      await page.locator('#close-templates').click();
      const baseColors = await page.evaluate(async () => {
        const { drawingTemplates } = await import('./drawing-templates.js?v=3');
        const sample = document.createElement('canvas');
        sample.width = sample.height = 1;
        const ctx = sample.getContext('2d');
        return Object.fromEntries(drawingTemplates.slice(6).map((template) => {
          ctx.fillStyle = template.fill;
          ctx.fillRect(0, 0, 1, 1);
          return [template.name, [...ctx.getImageData(0, 0, 1, 1).data]];
        }));
      });
      assert.ok(names.every((name) => baseColors[name].slice(0, 3).some((value) => value < 248)),
        'All eight templates have a default color');
      const sheet = page.locator('#sheet');
      for (const name of names) {
        await page.locator('#choose-template').click();
        await page.getByRole('button', { name, exact: true }).click();
        assert.equal(await page.locator('#active-template option').textContent(), `1. ${name}`);
        const before = await sheet.evaluate((canvas) => canvas.toDataURL());
        const sample = await sheet.evaluate((canvas, baseColor) => {
          const { width, height } = canvas;
          const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
          const base = (x, y) => {
            const i = (y * width + x) * 4;
            return baseColor.every((value, channel) => Math.abs(pixels[i + channel] - value) <= 1);
          };
          let count = 0;
          for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) count++;
          for (let y = 16; y < height - 16; y += 6) for (let x = 16; x < width - 16; x += 6) {
            if (Array.from({ length: 17 }, (_, i) => i - 8).every((dx) =>
              Array.from({ length: 17 }, (_, i) => i - 8).every((dy) => base(x + dx, y + dy))))
              return { x, y, count };
          }
          throw new Error('Template has no large area in its default color');
        }, baseColors[name]);
        assert.ok(sample.count > 4000, `${name}: visible template`);
        await page.locator('#open-color').click();
        const pickedColor = await page.locator('.swatch[data-name="coral"]').evaluate((button) => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = getComputedStyle(button).backgroundColor;
          ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1).data];
        });
        await page.locator('.swatch[data-name="coral"]').click();
        await page.locator('#bucket').click();
        await sheet.scrollIntoViewIfNeeded();
        const box = await sheet.boundingBox();
        const x = box.x + sample.x / 768 * box.width, y = box.y + sample.y / 768 * box.height;
        if (width === 390) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        const painted = await sheet.evaluate((canvas, sample) => {
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          const i = (sample.y * canvas.width + sample.x) * 4;
          let count = 0;
          for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) count++;
          return { point: [...pixels.slice(i, i + 4)], corner: [...pixels.slice(0, 4)], count };
        }, sample);
        assert.ok(painted.point.every((value, i) => Math.abs(value - pickedColor[i]) <= 6),
          `${name}: bucket matches the swatch after canvas scaling`);
        assert.deepEqual(painted.corner, [0, 0, 0, 0], `${name}: outside remains transparent`);
        assert.equal(painted.count, sample.count, `${name}: bucket does not leak out of the silhouette`);
        await page.locator('#undo').click();
        assert.equal(await sheet.evaluate((canvas) => canvas.toDataURL()), before, `${name}: undo restores the line drawing`);
        await page.locator('#move').click();
        await page.locator('#remove-template').click();
        assert.equal(await page.locator('#active-template option').count(), 0);
      }
      if (output && width === 1440) {
        const gallery = await page.evaluate(async () => {
          const { drawTemplate, drawingTemplates } = await import('./drawing-templates.js?v=3');
          const canvas = document.createElement('canvas');
          canvas.width = 1600; canvas.height = 1000;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#f5f7f6'; ctx.fillRect(0, 0, 1600, 1000);
          drawingTemplates.slice(6).forEach((template, index) => {
            const x = index % 4 * 400, y = Math.floor(index / 4) * 500;
            const preview = document.createElement('canvas');
            preview.width = 380; preview.height = 430;
            drawTemplate(preview, template);
            ctx.fillStyle = 'white'; ctx.fillRect(x + 8, y + 8, 384, 484);
            ctx.drawImage(preview, x + 10, y + 8);
            ctx.fillStyle = '#173c34'; ctx.font = '22px sans-serif'; ctx.textAlign = 'center';
            ctx.fillText(template.name, x + 200, y + 467);
          });
          return canvas.toDataURL();
        });
        fs.writeFileSync(path.join(output, 'approved-eight.png'), Buffer.from(gallery.split(',')[1], 'base64'));
      }
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ width, choices: 14, newTemplates: names.length, excludedRocket: true, defaultColors: true, bucketFill: true, transparentBackground: true, undo: true, errors }));
      await page.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
