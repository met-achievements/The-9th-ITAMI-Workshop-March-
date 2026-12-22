// Run against a local build_site.py output with the AR libraries installed.
// Set WORKSHOP_URL, BROWSER_PATH, PLAYWRIGHT_MODULE and PREVIEW_OUTPUT as needed.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.WORKSHOP_URL || 'http://127.0.0.1:8000/';
const output = process.env.PREVIEW_OUTPUT;
(async () => {
  const browser = await chromium.launch({
    headless: true, executablePath: process.env.BROWSER_PATH || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'ja-JP' });
    const failures = [];
    p.setDefaultTimeout(10000);
    p.on('response', r => { if (!r.ok()) console.error(r.status(),r.url()); });
    p.on('pageerror', err => { failures.push(err.message); console.error(err.message); });
    p.on('request', req => { if (req.method() !== 'GET' || req.url().includes('/rankings/')) failures.push(req.url()); });
    p.on('console', m => { if (m.type() === 'error') console.error(m.text().slice(0,200)); });
    const snap = async name => {
      if (output) await p.screenshot({ path: path.join(output, name + '.png') });
    };
    // Only supply test video. Never request a physical camera.
    await p.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
        const c = document.createElement('canvas');
        c.width = 780; c.height = 1688;
        const ctx = c.getContext('2d');
        const marker = new Image();
        marker.src = '../assets/100/marker.png';
        await marker.decode();
        setInterval(() => {
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(marker, 180, 634, 420, 420);
        }, 100);
        return c.captureStream(10);
      } });
      const now = performance.now.bind(performance);
      window.jump = ms => { performance.now = () => now() + ms; };
    });
    await p.goto(base + 'v/?id=100');
    await p.waitForURL('**/v/ar.html*');
    await p.getByText('100番の作品を表示中。').waitFor().catch(async e => { console.error(await p.locator('body').innerText()); throw e; });
    await p.waitForTimeout(400);
    await snap('1-camera');
    await p.click('#open-settings');
    assert.deepEqual((await p.locator('.menu-item').allTextContents()).map(t => t.trim()),
      ['METのInstagramを見る', 'クリスマス工房で遊ぶ', 'カメラを終了']);
    assert.equal(await p.getAttribute('#met-instagram', 'href'), 'https://www.instagram.com/dkd_met/');
    assert.equal(await p.getAttribute('#met-instagram', 'target'), '_blank');
    await snap('2-settings');
    await p.keyboard.press('Escape');
    assert.equal(await p.isVisible('dialog'), false);
    await p.click('#open-settings');
    await p.context().route('https://www.instagram.com/**', route => route.fulfill({ body: 'test' }));
    const popup = p.waitForEvent('popup');
    await p.click('#met-instagram');
    const tab = await popup;
    assert.equal(tab.url(), 'https://www.instagram.com/dkd_met/');
    await tab.close();
    assert.equal(await p.isVisible('dialog'), false);
    await p.click('#open-settings');
    await p.click('#personal-game');
    await p.waitForURL('**/marche.html?personal=100');
    await p.waitForSelector('#open-rules:enabled');
    assert.equal(await p.isVisible('#marche-clock'), false);
    assert.equal(await p.isVisible('#marche-open-settings'), false);
    assert.equal(await p.locator('#piece-guide li').nth(1).getAttribute('title'), '自分の作品');
    assert.equal(await p.isVisible('.guide'), false);
    assert.equal(await p.innerText('#open-rules'), 'ゲームを始める');
    await snap('3-game');
    await p.click('#open-rules');
    assert.equal(await p.innerText('#guide-page'), '1 / 3');
    assert.equal(await p.isVisible('#game-screen'), false);
    assert.equal(await p.innerText('#begin-game'), 'ゲームスタート');
    await p.evaluate(() => document.fonts.ready);
    await snap('rules-1');
    await p.click('#guide-next');
    assert.equal(await p.innerText('#guide-page'), '2 / 3');
    await snap('rules-2');
    const panel = await p.locator('.guide-card').boundingBox();
    const y = panel.y + panel.height * .5;
    await p.mouse.move(panel.x + 240, y);
    await p.mouse.down();
    await p.mouse.move(panel.x + 60, y);
    await p.mouse.up();
    assert.equal(await p.innerText('#guide-page'), '3 / 3');
    assert.equal(await p.isDisabled('#guide-next'), true);
    await snap('rules-3');
    await p.click('#guide-prev');
    assert.equal(await p.innerText('#guide-page'), '2 / 3');
    await p.click('#begin-game');
    assert.equal(await p.isVisible('#round-start'), true);
    await p.evaluate(() => window.jump(5000));
    await p.waitForSelector('#round-start', { state: 'hidden' });
    const rect = await p.locator('#board').boundingBox();
    const tap = async fraction => {
      await p.touchscreen.tap(rect.x + rect.width * fraction, rect.y + rect.height * 0.45);
      await p.waitForTimeout(580);
    };
    await tap(.25);
    await tap(.78);
    await tap(.51);
    await tap(.16);
    await tap(.69);
    await tap(.43);
    await p.waitForTimeout(400);
    await snap('4-play');
    await p.evaluate(() => window.jump(3600000));
    await p.waitForTimeout(200);
    assert.equal(await p.isVisible('#round-result'), false);
    await tap(.37);
    await p.click('#back-to-ar');
    await p.waitForURL('**/ar.html?id=100');
    await p.getByText('100番の作品を表示中。').waitFor().catch(async e => { console.error(await p.locator('body').innerText()); throw e; });
    await p.click('#open-settings');
    await p.click('#end-camera');
    await p.getByText('カメラを終了しました。').waitFor();
    assert.equal(await p.evaluate(() => document.querySelector('video').srcObject), null);
    await p.goto(base + 'christmas-game/marche.html');
    assert.equal(await p.isVisible('#marche-clock'), true);
    await p.click('#open-rules');
    assert.equal(await p.innerText('#guide-page'), '1 / 3');
    assert.equal(await p.innerText('.drawing'), 'オーナメント');
    assert.match(await p.textContent('.guide-note'), /1分/);
    await p.evaluate(() => window.jump(185000));
    assert.equal(await p.isVisible('#round-result'), false);
    await p.evaluate(() => window.jump(0));
    await snap('marche');
    await p.click('#begin-game');
    await p.evaluate(() => window.jump(65000));
    await p.waitForSelector('#round-result');
    assert.equal(await p.innerText('#round-reason'), '1分たったよ！');
    await p.goto(base + 'christmas-game/');
    await p.fill('#player-name', 'ゆき');
    await p.click('#start-form button[type=submit]');
    assert.match(await p.textContent('.guide-note'), /れんしゅう/);
    await p.click('#guide-next');
    await p.click('#back-to-welcome');
    assert.equal(await p.inputValue('#player-name'), 'ゆき');
    await p.click('#start-form button[type=submit]');
    assert.equal(await p.innerText('#guide-page'), '1 / 3');
    await p.click('#begin-game');
    assert.equal(await p.isVisible('#game-screen'), true);
    // Simulate an unfinished drawing in the real viewer without making a submission.
    await p.route('**/catalog.json*', async route => {
      const catalog = await (await route.fetch()).json();
      catalog['06'].state = 'pending';
      await route.fulfill({ json: catalog });
    });
    await p.goto(base + 'v/?play=1&id=06');
    const game = p.frameLocator('#wait-game-frame');
    await game.locator('#player-name').fill('そら');
    await game.locator('#start-form button[type=submit]').click();
    await game.locator('.drawing').filter({ hasText: 'きみの' }).waitFor();
    assert.match(await game.locator('.guide-note').textContent(), /06.*立体/);
    await game.locator('#guide-next').click();
    await game.locator('#guide-next').click();
    await game.locator('#begin-game').click();
    assert.equal(await game.locator('#game-screen').isVisible(), true);
    await p.unroute('**/catalog.json*');
    await p.setViewportSize({width: 320, height: 568});
    await p.goto(base + 'christmas-game/marche.html?personal=06');
    await p.waitForSelector('#open-rules:enabled');
    assert.equal(await p.isVisible('#back-to-ar'), true);
    await p.click('#open-rules');
    await p.evaluate(() => document.fonts.ready);
    await snap('rules-small');
    assert.equal(await p.innerText('#guide-page'), '1 / 3');
    await p.click('#begin-game');
    assert.equal(await p.isVisible('#game-screen'), true);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await p.route('**/catalog.json*', route => route.fulfill({ json: {} }));
    await p.reload();
    await p.waitForSelector('#reload-drawing');
    assert.equal(await p.isVisible('#open-rules'), false);
    assert.deepEqual(failures, []);
    console.log('QR, settings, personal play, one hour, return, stop, 60s mode and missing drawing OK');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
