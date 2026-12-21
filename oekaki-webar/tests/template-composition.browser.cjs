// Run with Node.js and Playwright installed, or set PLAYWRIGHT_MODULE to its module path.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '../site');
const output = process.env.TEMPLATE_TEST_OUTPUT;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer((request, response) => {
  let file = path.resolve(root, '.' + decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
  if (file !== root && !file.startsWith(root + path.sep)) return response.writeHead(403).end();
  try {
    if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    response.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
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
      const touch = width === 390;
      const page = await browser.newPage({ viewport: { width, height: 1050 }, acceptDownloads: true,
        hasTouch: touch, isMobile: touch });
      const cdp = touch ? await page.context().newCDPSession(page) : null;
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(process.env.TEMPLATE_TEST_URL || `http://127.0.0.1:${server.address().port}`, { waitUntil: 'networkidle' });
      assert.equal(await page.locator('#start').isVisible(), true);
      assert.equal(await page.locator('#studio').isVisible(), false);
      assert.equal(await page.locator('input[type="file"]').count(), 0);
      assert.equal(await page.locator('#download').count(), 0);
      await page.locator('#start-workshop').click();
      assert.equal(await page.locator('#instructions').isVisible(), true);
      assert.equal(await page.locator('.instruction-steps li').count(), 4);
      assert.equal(await page.locator('.instruction-steps li').nth(2).locator('h2').textContent(), 'クリスマス工房で遊ぼう');
      await page.locator('#instructions-back').click();
      assert.equal(await page.locator('#start').isVisible(), true);
      await page.locator('#start-workshop').click();
      await page.locator('#begin-drawing').click();
      assert.equal(await page.locator('#studio').isVisible(), true);
      assert.equal(await page.locator('#draw-mode, .canvas-modes').count(), 0);
      const toolRail = page.locator('.studio-tool-rail');
      assert.deepEqual(await toolRail.locator('button').evaluateAll((buttons) => buttons.map((button) => button.id)),
        ['move', 'pen', 'bucket', 'eraser', 'undo', 'redo', 'open-color']);
      const move = toolRail.getByRole('button', { name: '移動', exact: true });
      const redo = toolRail.getByRole('button', { name: 'やり直し', exact: true });
      assert.equal(await move.isDisabled(), true);
      assert.equal(await redo.isDisabled(), true);
      const sheet = page.locator('#sheet');
      assert.deepEqual(await sheet.evaluate((canvas) => ({
        selectable: getComputedStyle(canvas).userSelect,
        menuAllowed: canvas.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
      })), { selectable: 'none', menuAllowed: false }, 'Drawing does not start native selection or open the context menu');
      const image = () => sheet.evaluate((canvas) => canvas.toDataURL());
      const pressed = () => page.locator('[aria-pressed="true"]').evaluateAll((buttons) => buttons.map((b) => b.id).filter((id) => ['pen', 'bucket', 'eraser', 'move'].includes(id)));
      const pixel = (x, y) => sheet.evaluate((canvas, [x, y]) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data], [x, y]);
      async function click(x, y) {
        await sheet.scrollIntoViewIfNeeded();
        const box = await sheet.boundingBox();
        const screenX = box.x + x / 768 * box.width, screenY = box.y + y / 768 * box.height;
        if (touch) await page.touchscreen.tap(screenX, screenY);
        else await page.mouse.click(screenX, screenY);
      }
      async function stroke(x, y, dx, dy) {
        await sheet.scrollIntoViewIfNeeded();
        const box = await sheet.boundingBox();
        if (touch) {
          const position = (fraction) => [{ x: box.x + (x + dx * fraction) / 768 * box.width,
            y: box.y + (y + dy * fraction) / 768 * box.height }];
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: position(0) });
          for (let i = 1; i <= 5; i++)
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: position(i / 5) });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await page.mouse.move(box.x + x / 768 * box.width, box.y + y / 768 * box.height);
          await page.mouse.down();
          await page.mouse.move(box.x + (x + dx) / 768 * box.width, box.y + (y + dy) / 768 * box.height, { steps: 5 });
          await page.mouse.up();
        }
      }
      async function range(id, ...values) {
        await page.locator('#' + id).evaluate((input, values) => {
          for (const value of values) {
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }, values);
      }
      async function handlePosition(selector) {
        await sheet.scrollIntoViewIfNeeded();
        const canvasBox = await sheet.boundingBox(), handleBox = await page.locator(selector).boundingBox();
        assert.ok(handleBox && handleBox.width >= 44 && handleBox.height >= 44, 'Handles must have a finger-sized target');
        return [(handleBox.x + handleBox.width / 2 - canvasBox.x) * 768 / canvasBox.width,
          (handleBox.y + handleBox.height / 2 - canvasBox.y) * 768 / canvasBox.height];
      }
      async function add(index = 5) {
        await page.locator('#choose-template').click();
        await page.locator('.template-option').nth(index).click();
        assert.equal(await page.locator('#templates').evaluate((dialog) => dialog.open), false);
      }
      async function chooseTool(id) {
        await page.locator('#' + id).click();
        if (id === 'pen' || id === 'eraser') await page.locator('#close-brush-picker').click();
      }
      async function chooseColor(name) {
        await page.locator('#open-color').click();
        await page.locator(`.swatch[data-name="${name}"]`).click();
        assert.equal(await page.locator('#brush-picker').evaluate((dialog) => dialog.open), false);
      }

      // Selecting a stroke sample closes the sheet and changes actual drawing thickness.
      await page.locator('#pen').click();
      await page.locator('.brush-preset[data-width="6"]').click();
      assert.equal(await page.locator('#brush-picker').evaluate((dialog) => dialog.open), false);
      await stroke(65, 90, 100, 0);
      assert.equal((await pixel(100, 90))[3], 255);
      assert.equal((await pixel(100, 95))[3], 0);
      const thinStroke = await image();
      await page.locator('#show-instructions').click();
      assert.equal(await page.locator('#instructions').isVisible(), true);
      assert.equal(await page.locator('#instructions-back').textContent(), 'お絵かきに戻る');
      await page.locator('#instructions-back').click();
      assert.equal(await image(), thinStroke, 'Reviewing instructions preserves the drawing');
      await page.locator('#pen').click();
      await page.locator('.brush-preset[data-width="36"]').click();
      await stroke(65, 160, 100, 0);
      assert.equal((await pixel(100, 176))[3], 255);
      assert.equal((await pixel(100, 181))[3], 0);
      const bothStrokes = await image();
      await page.locator('#undo').click();
      assert.equal(await image(), thinStroke);
      await page.locator('#undo').click();
      await redo.click();
      assert.equal(await image(), thinStroke);
      await redo.click();
      assert.equal(await image(), bothStrokes);
      assert.equal(await redo.isDisabled(), true);
      await page.locator('#undo').click();
      await page.locator('#undo').click();
      await page.locator('#pen').click();
      await page.keyboard.press('Escape');
      await page.locator('#brush-picker').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#pen').evaluate((button) => document.activeElement === button), true);
      await page.locator('#pen').click();
      await page.locator('.brush-preset[data-width="17"]').click();

      // An existing drawing survives additions, and the drawing tool stays selected.
      await stroke(45, 45, 50, 0);
      assert.equal(await redo.isDisabled(), true, 'A new stroke clears redo history');
      const freehand = await pixel(60, 45);
      assert.equal(freehand[3], 255);
      await add();
      assert.deepEqual(await pressed(), ['pen']);
      assert.deepEqual(await pixel(60, 45), freehand);
      assert.equal(await page.locator('#active-template option').count(), 1);
      assert.equal(await move.isEnabled(), true);
      assert.equal(await page.locator('#layer-order button:disabled').count(), 4, 'A single template has no stacking changes');

      // Mixing a color previews it before applying it to both drawing tools.
      const paintChip = page.locator('#current-color');
      const previewChip = page.locator('#mixed-color');
      const chipColor = (chip) => chip.evaluate((element) => getComputedStyle(element).backgroundColor);
      const initialPaint = await chipColor(paintChip);
      const makeColor = page.getByRole('button', { name: '色をつくる', exact: true });
      await page.locator('#bucket').click();
      await page.locator('#open-color').click();
      if (touch) await makeColor.tap(); else await makeColor.click();
      assert.equal(await chipColor(previewChip), initialPaint);
      await range('color-hue', 299);
      await page.locator('#color-hue').press('ArrowRight');
      await range('color-saturation', 100);
      await range('color-lightness', 50);
      assert.equal(await chipColor(previewChip), 'rgb(255, 0, 255)');
      assert.equal(await chipColor(paintChip), initialPaint, 'Adjusting the preview must not change the current paint');
      const applyColor = page.getByRole('button', { name: 'この色を使う', exact: true });
      if (touch) await applyColor.tap(); else await applyColor.click();
      assert.equal(await page.locator('#brush-picker').isVisible(), false);
      assert.deepEqual(await pressed(), ['bucket']);
      assert.equal(await chipColor(paintChip), 'rgb(255, 0, 255)');
      assert.equal(await page.locator('#palette [aria-pressed="true"]').count(), 0);
      await click(246, 445);
      assert.deepEqual(await pixel(246, 445), [255, 0, 255, 255]);
      await page.locator('#undo').click();
      await chooseTool('pen');
      await stroke(65, 90, 100, 0);
      assert.deepEqual(await pixel(100, 90), [255, 0, 255, 255]);
      await page.locator('#undo').click();
      await page.locator('#open-color').click();
      await makeColor.click();
      assert.equal(await chipColor(previewChip), 'rgb(255, 0, 255)');
      await range('color-lightness', 0);
      await page.getByRole('button', { name: '色選びに戻る' }).click();
      assert.equal(await chipColor(paintChip), 'rgb(255, 0, 255)');
      await page.locator('#close-brush-picker').click();

      // Bucket, pen and eraser edit the template; its colors survive transforms.
      await chooseColor('coral');
      await page.locator('#bucket').click();
      await click(246, 445);
      assert.deepEqual(await pixel(246, 445), [239, 102, 93, 255]);
      assert.equal((await pixel(20, 600))[3], 0, 'Bucket must stay inside the outline');
      await chooseColor('sky');
      await chooseTool('pen');
      await stroke(246, 445, 25, 0);
      assert.deepEqual(await pixel(246, 445), [81, 169, 222, 255]);
      await chooseTool('eraser');
      await click(246, 445);
      assert.equal((await pixel(246, 445))[3], 0);
      await page.locator('#undo').click();
      assert.deepEqual(await pixel(246, 445), [81, 169, 222, 255]);

      const painted = await image();
      await range('template-angle', 10, 22, 47);
      assert.equal(await page.locator('#angle-value').textContent(), '47°');
      assert.notEqual(await image(), painted);
      await page.locator('#undo').click();
      assert.equal(await image(), painted, 'One undo restores the entire slider gesture');
      await range('template-angle', 47);
      await range('template-size', 42);
      assert.deepEqual(await pixel(246, 445), [81, 169, 222, 255]);
      const transformed = await image();
      await page.locator('#move').click();
      await stroke(246, 445, 80, -70);
      assert.deepEqual(await pixel(326, 375), [81, 169, 222, 255], 'Painted artwork must move with its template');
      assert.equal((await pixel(246, 445))[3], 0);
      await page.locator('#undo').click();
      assert.equal(await image(), transformed, 'Undo restores position and painted pixels');

      if (touch) {
        assert.match(await page.locator('#canvas-guide').textContent(), /2本指/);
        await sheet.scrollIntoViewIfNeeded();
        const box = await sheet.boundingBox();
        const toScreen = ([x, y], id) => ({ id, x: box.x + x * box.width / 768, y: box.y + y * box.height / 768 });
        const fingers = (x, y, halfDistance, degrees) => {
          const radians = degrees * Math.PI / 180;
          return [-1, 1].map((side, id) => toScreen([
            x + side * halfDistance * Math.cos(radians), y + side * halfDistance * Math.sin(radians),
          ], id));
        };
        const sendTouch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
        const waitForSize = (size) => page.waitForFunction(
          (expected) => Math.abs(Number(document.getElementById('template-size').value) - expected) <= 1, size);
        const zoomBefore = await page.evaluate(() => visualViewport.scale);
        await sendTouch('touchStart', fingers(246, 445, 55, 0));
        await sendTouch('touchMove', fingers(350, 390, 80, 30));
        await waitForSize(61);
        assert.ok(Math.abs(Number(await page.locator('#template-angle').inputValue()) - 77) <= 1, 'Two fingers rotate the selected art');
        assert.deepEqual(await pixel(350, 390), [81, 169, 222, 255], 'Artwork and its paint follow the fingers');
        await sendTouch('touchMove', fingers(350, 390, 36, 30));
        await waitForSize(27);
        await sendTouch('touchEnd', []);
        assert.equal(await page.evaluate(() => visualViewport.scale), zoomBefore);
        await page.locator('#undo').click();
        assert.equal(await image(), transformed, 'One undo restores the complete two-finger gesture');

        const [blank, onCenter] = [toScreen([30, 445], 0), toScreen([246, 445], 1)];
        await sendTouch('touchStart', [blank]);
        await sendTouch('touchStart', [blank, onCenter]);
        await sendTouch('touchMove', [toScreen([50, 435], 0), toScreen([266, 435], 1)]);
        await page.waitForFunction(() => {
          const data = document.getElementById('sheet').getContext('2d').getImageData(266, 435, 1, 1).data;
          return data[0] === 81 && data[1] === 169 && data[2] === 222 && data[3] === 255;
        });
        await sendTouch('touchCancel', []);
        await page.locator('#undo').click();
        assert.equal(await image(), transformed, 'A cancelled gesture leaves the editor ready for the next action');
      }

      await chooseColor('violet');
      await chooseTool('pen');
      await stroke(246, 445, 10, 0);
      assert.deepEqual(await pixel(246, 445), [152, 132, 203, 255], 'Painting also works after rotation and scaling');
      await page.locator('#undo').click();
      assert.equal(await image(), transformed);
      await stroke(10, 445, 500, 0);
      for (const x of [40, 246, 490]) assert.deepEqual(await pixel(x, 445), [152, 132, 203, 255], 'Strokes cross template boundaries');
      await chooseTool('eraser');
      await stroke(10, 445, 500, 0);
      for (const x of [40, 246, 490]) assert.equal((await pixel(x, 445))[3], 0, 'Eraser crosses template boundaries');
      await page.locator('#undo').click();
      await page.locator('#undo').click();
      assert.equal(await image(), transformed);

      // The visible controls on the artwork support mouse and real touch-pointer gestures.
      await page.locator('#move').click();
      assert.equal(await page.locator('#transform-handles').isVisible(), true);
      const rotation = await handlePosition('#rotate-handle');
      const pivot = [0.32 * 768, 0.58 * 768];
      const rotatedEnd = [pivot[0] - (rotation[1] - pivot[1]), pivot[1] + (rotation[0] - pivot[0])];
      await stroke(...rotation, rotatedEnd[0] - rotation[0], rotatedEnd[1] - rotation[1]);
      assert.ok(Math.abs(Number(await page.locator('#template-angle').inputValue()) - 137) <= 1, 'The round handle rotates the artwork');
      assert.notEqual(await image(), transformed);
      await page.locator('#undo').click();
      assert.equal(await image(), transformed, 'One undo restores a rotation-handle gesture');
      for (const corner of [0, 1, 2, 3]) {
        const start = await handlePosition(`[data-corner="${corner}"]`);
        const opposite = await handlePosition(`[data-corner="${(corner + 2) % 4}"]`);
        await stroke(...start, (start[0] - opposite[0]) * 0.25, (start[1] - opposite[1]) * 0.25);
        const size = Number(await page.locator('#template-size').inputValue());
        assert.ok(size >= 51 && size <= 54, `Corner ${corner} must resize the rotated artwork: ${size}`);
        assert.notEqual(await image(), transformed);
        await page.locator('#undo').click();
        assert.equal(await image(), transformed, 'One undo restores a resize-handle gesture');
      }
      await page.locator('#rotate-handle').focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('#template-angle').inputValue(), '52', 'Rotation handles also work from the keyboard');
      await page.locator('#undo').click();
      await chooseTool('eraser');
      assert.equal(await page.locator('#transform-handles').isVisible(), false);
      assert.deepEqual(await pressed(), ['eraser'], 'Choosing a drawing tool exits move mode');

      // Duplicate templates are independent; the fourth addition is blocked.
      await page.locator('#bucket').click();
      await add();
      assert.deepEqual(await pressed(), ['bucket']);
      await chooseTool('eraser');
      await add(1);
      assert.deepEqual(await pressed(), ['eraser']);
      assert.equal(await page.locator('#active-template option').count(), 3);
      const three = await image();
      await page.locator('#choose-template').click();
      assert.equal(await page.locator('.template-option:disabled').count(), 14);
      await page.locator('.template-option').first().evaluate((button) => button.click());
      assert.equal(await image(), three);
      await page.locator('#close-templates').click();
      await page.locator('#active-template').selectOption({ index: 0 });
      assert.equal(await page.locator('#template-angle').inputValue(), '47');
      await page.locator('#active-template').selectOption({ index: 1 });
      assert.equal(await page.locator('#template-angle').inputValue(), '0');
      await range('template-angle', -64);
      await page.locator('#active-template').selectOption({ index: 0 });
      assert.equal(await page.locator('#template-angle').inputValue(), '47', 'Each template keeps its own angle');
      await page.locator('#move').click();
      await sheet.focus();
      const beforeKeys = await image();
      await page.keyboard.press('Shift+ArrowRight');
      assert.notEqual(await image(), beforeKeys);
      await page.locator('#undo').click();
      assert.equal(await image(), beforeKeys);

      // Selecting a covered template in the list allows dragging it beneath another one.
      await page.evaluate(async () => {
        const { TemplateComposition } = await import('./template-composition.js');
        const { drawingTemplates } = await import('./drawing-templates.js');
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 768;
        const scene = new TemplateComposition(canvas, canvas.cloneNode());
        scene.add(drawingTemplates[5]);
        scene.add(drawingTemplates[5]);
        const [lower, upper] = scene.items;
        scene.move(upper, lower.x, lower.y);
        scene.activeId = lower.id;
        if (scene.hit([lower.x, lower.y]).id !== upper.id) throw Error('Topmost hit is incorrect');
        if (scene.hit([lower.x, lower.y], true).id !== lower.id) throw Error('Covered selection cannot be moved');
      });

      // Export includes the composition and excludes selection guides.
      const composed = await image();
      const overlayHasInk = await page.locator('#template-selection').evaluate((canvas) =>
        canvas.getContext('2d').getImageData(0, 0, 768, 768).data.some((value) => value));
      assert.equal(overlayHasInk, true);

      // Removal frees a slot; undo restores all three templates and their paint.
      await page.locator('#remove-template').click();
      assert.equal(await page.locator('#active-template option').count(), 2);
      const afterRemoval = await image();
      await page.locator('#undo').click();
      assert.equal(await page.locator('#active-template option').count(), 3);
      assert.equal(await image(), composed);
      await redo.click();
      assert.equal(await page.locator('#active-template option').count(), 2);
      assert.equal(await image(), afterRemoval);
      await add(0);
      assert.equal(await page.locator('#active-template option').count(), 3);

      const draft = await image();
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByText('描きかけの絵を復元しました。', { exact: true }).waitFor();
      assert.equal(await image(), draft, 'Reload restores the edited drawing');
      assert.equal(await page.locator('#active-template option').count(), 3, 'Restored templates stay editable');

      // Stack three differently painted templates to verify visible front/back changes.
      await page.evaluate(() => sessionStorage.removeItem('oekaki-webar:drawing-draft'));
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('#start-workshop').click();
      await page.locator('#begin-drawing').click();
      const blank = await image();
      const centers = [[0.32 * 768, 0.58 * 768], [0.70 * 768, 0.58 * 768], [0.50 * 768, 0.28 * 768]];
      const paints = ['coral', 'sky', 'violet'];
      for (let i = 0; i < 3; i++) {
        await add();
        await chooseColor(paints[i]);
        await page.locator('#bucket').click();
        await click(...centers[i]);
      }
      const ids = await page.locator('#active-template option').evaluateAll((options) => options.map((option) => option.value));
      await page.locator('#move').click();
      for (const i of [1, 2]) {
        await page.locator('#active-template').selectOption(ids[i]);
        await stroke(...centers[i], centers[0][0] - centers[i][0], centers[0][1] - centers[i][1]);
      }
      const overlapPixel = [Math.round(centers[0][0]), Math.round(centers[0][1])];
      const coral = [239, 102, 93, 255], violet = [152, 132, 203, 255];
      assert.deepEqual(await pixel(...overlapPixel), violet);
      const stacked = await image();
      for (const id of [ids[1], ids[0], ids[2], ids[1], ids[0]]) {
        await click(...centers[0]);
        assert.equal(await page.locator('#active-template').inputValue(), id, 'A tap cycles through all layers at that point');
      }
      assert.equal(await image(), stacked, 'Selection does not move or reorder the artwork');
      await stroke(...centers[0], -62, 90);
      assert.equal(await page.locator('#active-template').inputValue(), ids[0], 'Dragging keeps the covered template selected');
      assert.notEqual(await image(), stacked, 'The covered template moves independently');
      await page.locator('#undo').click();
      assert.equal(await image(), stacked);
      await page.locator('#active-template').selectOption(ids[0]);
      assert.equal(await page.locator('[data-order="back"]').isDisabled(), true);
      assert.equal(await page.locator('[data-order="backward"]').isDisabled(), true);
      async function changeOrder(direction, expected, visibleColor) {
        const button = page.locator(`[data-order="${direction}"]`);
        await button.click();
        assert.equal(await page.locator('#active-template').inputValue(), ids[0], 'Reordering must keep the same template selected');
        assert.deepEqual(await page.locator('#active-template option').evaluateAll((options) => options.map((option) => option.value)), expected);
        assert.deepEqual(await pixel(...overlapPixel), visibleColor, 'The visible overlap must reflect the new order');
        assert.equal(await page.locator('#template-angle').inputValue(), '0');
        assert.equal(await page.locator('#template-size').inputValue(), '55');
      }
      await changeOrder('forward', [ids[1], ids[0], ids[2]], violet);
      await changeOrder('forward', [ids[1], ids[2], ids[0]], coral);
      assert.equal(await page.locator('[data-order="front"]').isDisabled(), true);
      assert.equal(await page.locator('[data-order="forward"]').isDisabled(), true);
      await changeOrder('backward', [ids[1], ids[0], ids[2]], violet);
      await changeOrder('front', [ids[1], ids[2], ids[0]], coral);
      const inFront = await image();
      await changeOrder('back', ids, violet);
      const inBack = await image();
      const undo = page.locator('#undo');
      await undo.click();
      assert.equal(await image(), inFront, 'Undo restores both stacking order and visible artwork');
      assert.equal(await page.locator('#active-template').inputValue(), ids[0]);

      const editsInFront = 12;
      for (let i = 0; i < editsInFront; i++) await undo.click({ timeout: 3000 });
      assert.equal(await undo.isDisabled(), true);
      assert.equal(await image(), blank, 'Undo reaches the original canvas beyond eight edits');
      for (let i = 0; i <= editsInFront; i++) await redo.click({ timeout: 3000 });
      assert.equal(await redo.isDisabled(), true);
      assert.equal(await image(), inBack, 'Redo restores all thirteen edits');
      await undo.click();
      assert.equal(await image(), inFront);
      await chooseTool('move');

      // All three stamps are independent of the fully used template allowance.
      const stampPicker = page.locator('#stamp-picker');
      const shapes = ['丸', '四角', '三角'];
      const stampCenters = [[555, 590], [665, 590], [555, 690]];
      for (const [i, shape] of shapes.entries()) {
        await page.locator('#choose-template').click();
        await page.getByRole('button', { name: '図形スタンプ' }).click();
        assert.deepEqual(await stampPicker.locator('.stamp-option').allTextContents(), shapes);
        await stampPicker.getByRole('button', { name: shape, exact: true }).click();
        await click(...stampCenters[i]);
        assert.equal((await pixel(...stampCenters[i]))[3], 255, shape + ' appears at the tap');
        assert.match(await page.locator('#choose-template').textContent(), /3 \/ 3/);
      }
      assert.equal(await page.locator('#active-template option').count(), 6);
      const threeStamps = await image();
      await click(665, 690);
      assert.equal(await page.locator('#active-template option').count(), 7, 'The selected stamp can be used repeatedly');
      const fourStamps = await image();
      await undo.click();
      assert.equal(await image(), threeStamps);
      await redo.click();
      assert.equal(await image(), fourStamps, 'Redo restores the stamp');
      await undo.click();
      assert.equal(await image(), threeStamps);
      await page.locator('#move').click();
      await stroke(...stampCenters[2], -110, 0);
      assert.equal((await pixel(...stampCenters[2]))[3], 0, 'A stamp can be moved after placement');
      assert.equal((await pixel(445, 690))[3], 255);
      await page.locator('#undo').click();
      const draftWithStamps = await image();
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByText('描きかけの絵を復元しました。', { exact: true }).waitFor();
      assert.equal(await image(), draftWithStamps);
      assert.match(await page.locator('#choose-template').textContent(), /3 \/ 3/);
      assert.equal(await page.locator('#active-template option').count(), 6);
      await page.locator('#move').click();

      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      if (output) {
        fs.mkdirSync(output, { recursive: true });
        await page.locator('#active-template').selectOption(ids[1]);
        await stroke(...centers[0], -70, -40);
        await page.locator('#active-template').selectOption(ids[0]);
        await stroke(...centers[0], 80, 50);
        await page.locator('#studio').scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(output, `templates-${width}.png`), fullPage: true });
      }

      const itemPicker = page.locator('#active-template');
      const square = await itemPicker.locator('option').filter({ hasText: '四角' }).getAttribute('value');
      await itemPicker.selectOption(square);
      const beforeStretch = await image();
      const widthGrip = '[data-stretch="stretchX"]', heightGrip = '[data-stretch="stretchY"]';
      const [gripX, gripY] = await handlePosition(widthGrip);
      const outward = Math.sign(gripX - stampCenters[1][0]);
      await stroke(gripX, gripY, 80 * outward, 0);
      const stretchedWidth = Number(await page.locator('#stamp-width').inputValue());
      assert(stretchedWidth > 125, 'Dragging the width handle away from the center widens a square');
      assert.equal(await page.locator('#stamp-height').inputValue(), '100');
      assert.notEqual(await image(), beforeStretch);
      await stroke(...await handlePosition(heightGrip), 0, 66);
      const stretchedHeight = Number(await page.locator('#stamp-height').inputValue());
      assert(stretchedHeight > 120, 'The bottom handle changes only the height');
      assert.equal(await page.locator('#stamp-width').inputValue(), String(stretchedWidth));
      await page.locator('#undo').click();
      assert.equal(await page.locator('#stamp-height').inputValue(), '100');
      await range('template-angle', 90);
      await stroke(...await handlePosition(widthGrip), 0, 70);
      assert(Number(await page.locator('#stamp-width').inputValue()) > stretchedWidth, 'A turned stamp stretches along its own horizontal axis');
      const newWidth = await page.locator('#stamp-width').inputValue();
      await range('template-size', 250);
      assert.equal(await page.locator('#template-size').inputValue(), '250');
      assert.equal(await page.locator('#stamp-width').inputValue(), newWidth, 'Uniform resizing keeps the stamp proportions');
      const stretchedDraft = await image();
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByText('描きかけの絵を復元しました。', { exact: true }).waitFor();
      assert.equal(await image(), stretchedDraft);
      assert.equal(await page.locator('#stamp-width').inputValue(), newWidth);

      await itemPicker.selectOption(ids[0]);
      await page.locator('#move').click();
      assert.equal(await page.locator(widthGrip).isVisible(), false, 'Templates keep proportional resizing');
      await range('template-size', 420);
      assert.equal(await page.locator('#template-size').inputValue(), '420');
      await page.locator('.precise-transform').evaluate((details) => { details.open = true; });
      await page.locator('#size-increase').click();
      assert(Number(await page.locator('#template-size').inputValue()) > 420, 'The increase button also works past 100 percent');
      await handlePosition('[data-corner="2"]');

      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ width, additions: 3, drag: true, rotation: true, paintedTransforms: true,
        undo: true, preservedTools: true, restoresDraft: true, stackingOrder: true, errors }));
      await page.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
