import { cardNumber, slot, workCatalog } from './slot.js?v=2';
import { charmScene } from './charm-scene.js?v=4';
import { endPhoneReception, readRankingRelay } from '../receipt.js?v=6';
import { publishedWorkLink } from '../work-catalog.js';

const status = document.getElementById('status');
const video = document.getElementById('camera');
const overlay = document.getElementById('charms');
const endButton = document.getElementById('end-camera');
const settings = document.getElementById('camera-settings');
const openSettings = document.getElementById('open-settings');
const game = document.getElementById('personal-game');
const flyer = document.body.hasAttribute('data-flyer');
const pairing = !flyer && new URLSearchParams(location.search).get('paired') === '1' ? readRankingRelay(slot) : null;
if (game && slot) {
  const url = new URL('../christmas-game/marche.html', location.href);
  url.searchParams.set('personal', slot);
  if (pairing?.secret) url.searchParams.set('paired', '1');
  game.href = url.href;
} else if (game) game.hidden = true;

openSettings.addEventListener('click', () => settings.showModal());
settings.addEventListener('click', (event) => {
  if (event.target !== settings) return;
  const rect = settings.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) settings.close();
});
document.getElementById('met-instagram').addEventListener('click', () => settings.close());
const viewerPaths = new Set([
  new URL('./', location.href).href,
  new URL('./', publishedWorkLink(slot)).href, // Printed cards also work in local previews.
  'https://bpm82.github.io/oekaki-webar/v/', // URL on existing printed cards
]);
const flyerURL = new URL('../assets/flyer/', publishedWorkLink(slot)).href;
const guide = flyer ? 'チラシのQR全体を映してね。' : '見たいカードのQRをカメラに映してね。何枚か一緒に映しても見られるよ。';
let catalog, scene, worker, stream;
let scanTimer, catalogTimer;
let started = false, closed = false;

function tell(text) {
  if (status.textContent !== text) status.textContent = text;
}

function printedNumber(text) {
  try {
    const url = new URL(text);
    if (flyer) return url.href === flyerURL ? 'flyer' : null;
    if (viewerPaths.has(url.origin + url.pathname)) return cardNumber(url.searchParams);
  } catch { /* Other QR codes can contain plain text. */ }
  return null;
}

function waiting(id) {
  const work = catalog[id];
  if (work?.state === 'failed') return id + '番は立体化をやり直す必要があります。スタッフに番号を伝えてください。';
  if (work?.state === 'pending') return id + '番を立体化しています。完成するとここに表示されます。';
  return id + '番の絵を待っています。';
}

function showStatus(cards, result) {
  if (flyer) {
    if (result.ready.length) return tell('星が出たよ！ 少し離れて見てみよう。');
    if (result.error.length) return tell('星を読み込めませんでした。自動で再試行します。');
    return tell(result.loading.length ? '読み込んでいます…' : guide);
  }
  const messages = [];
  if (result.ready.length === 1) messages.push(result.ready[0] + '番の作品を表示中。');
  if (result.ready.length > 1) messages.push(result.ready.length + '枚のカードに作品を表示中。');
  if (result.loading.length) messages.push(result.loading.length + '作品を読み込み中…');
  if (result.error.length) messages.push(result.error.join('・') + '番を読み込めませんでした。自動で再試行します。');
  const unfinished = new Set(cards.map(({ id }) => id).filter((id) => catalog[id]?.state !== 'ready'));
  for (const id of unfinished) messages.push(waiting(id));
  if (!messages.length) {
    if (catalog[slot]?.state !== 'ready') messages.push(waiting(slot));
    messages.push(guide);
  }
  tell(messages.join(' '));
}

function stop() {
  if (closed) return;
  closed = true;
  clearTimeout(scanTimer);
  clearTimeout(catalogTimer);
  worker?.terminate();
  stream?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
  scene?.dispose();
}

function fail(message) {
  if (closed) return;
  stop();
  tell(message);
}

endButton.addEventListener('click', async () => {
  settings.close();
  openSettings.disabled = true;
  endButton.disabled = true;
  stop();
  overlay.hidden = true;
  try {
    if (pairing?.secret) {
      tell('PCとの接続を終了しています…');
      await endPhoneReception(pairing);
    }
    tell(pairing?.secret ? 'カメラとPCとの接続を終了しました。' : 'カメラを終了しました。');
    openSettings.hidden = true;
    status.focus();
  } catch {
    tell('カメラを終了しました。PCとの接続を終了するには、設定からもう一度「カメラを終了」を押してください。');
    openSettings.disabled = false;
    endButton.disabled = false;
  }
});

function loadRenderer() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.onload = resolve;
    script.onerror = reject;
    script.src = '../vendor/aframe.js';
    document.head.append(script);
  });
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    fail('カメラを使えるブラウザで、このカードのURLを開いてください。');
    return;
  }
  tell('カメラを準備しています… 利用を聞かれたら「許可」を選んでね。');
  const renderer = flyer ? loadRenderer().catch(() => fail('ARを読み込めませんでした。ページを開き直してください。')) : null;
  const scanError = () => fail('QRの読み取りを開始できませんでした。通信を確認してページを開き直してください。');
  function startReader() {
    worker = new Worker('./qr-worker.js');
    worker.onerror = scanError;
    worker.onmessageerror = scanError;
  }
  if (flyer) startReader();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    if (closed) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    video.srcObject = stream;
    await video.play();
  } catch {
    fail('カメラを開けませんでした。カメラの利用を許可して、ページを開き直してください。');
    return;
  }
  if (closed) return;
  const cameraError = () => fail('カメラが停止しました。ページを開き直してください。');
  stream.getVideoTracks()[0].addEventListener('ended', cameraError);
  video.addEventListener('error', cameraError);
  await (renderer || loadRenderer());
  if (closed) return;
  scene = charmScene(window.AFRAME.THREE, overlay, flyer ? 2 : undefined);
  const frame = document.createElement('canvas');
  const context = frame.getContext('2d', { willReadFrequently: true });
  if (!worker) startReader();
  let lastScan = 0, lastVideoTime = -1;
  function scan() {
    if (closed) return;
    if (document.hidden || video.readyState < 2 || video.currentTime === lastVideoTime) {
      scanTimer = setTimeout(scan, document.hidden ? 400 : 50);
      return;
    }
    // Read the exact centre crop shown by the full-screen object-fit: cover video.
    const fit = Math.max(overlay.clientWidth / video.videoWidth, overlay.clientHeight / video.videoHeight);
    const width = overlay.clientWidth / fit, height = overlay.clientHeight / fit;
    const scale = Math.min(1, 1440 / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (frame.width !== w || frame.height !== h) {
      frame.width = w;
      frame.height = h;
    }
    context.drawImage(video, (video.videoWidth - width) / 2, (video.videoHeight - height) / 2,
      width, height, 0, 0, w, h);
    const pixels = context.getImageData(0, 0, w, h);
    lastScan = performance.now();
    lastVideoTime = video.currentTime;
    worker.postMessage(pixels, [pixels.data.buffer]);
  }
  worker.onmessage = ({ data }) => {
    if (closed) return;
    if (data.error) return scanError();
    const cards = [];
    for (const { text, position } of data.cards) {
      const id = printedNumber(text);
      if (id) cards.push({ id, position });
    }
    const result = scene.update(cards, catalog, frame.width, frame.height);
    showStatus(cards, result);
    // One frame in flight. Slower phones naturally scan less often.
    scanTimer = setTimeout(scan, Math.max(0, 80 - (performance.now() - lastScan)));
  };
  tell('QRを読み取る準備をしています…');
  scan();
}

async function refreshCatalog() {
  if (!document.hidden) {
    try {
      catalog = await workCatalog();
    } catch {
      if (!catalog) tell('作品を確認できませんでした。通信が戻ると自動で確認します。');
    }
    if (closed) return;
    if (catalog && !started) {
      if (Object.values(catalog).some((entry) => entry.state === 'ready')) {
        started = true;
        startCamera().catch(() => fail('ARを読み込めませんでした。通信を確認してページを開き直してください。'));
      } else {
        tell(waiting(slot));
      }
    }
  }
  if (!closed) catalogTimer = setTimeout(refreshCatalog, 15000);
}

window.addEventListener('pagehide', stop, { once: true });
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
if (flyer) {
  // The flyer has a fixed model and does not rely on numbered submissions.
  catalog = { flyer: { state: 'ready' } };
  startCamera().catch(() => fail('ARを読み込めませんでした。通信を確認してページを開き直してください。'));
} else if (slot) refreshCatalog();
else tell('番号付きのカードのQRから開いてください。');
