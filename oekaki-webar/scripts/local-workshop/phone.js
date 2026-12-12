import { drawingViewport, observeDrawing, pairedDrawing, restoreDrawingImage } from '../studio.js?v=34';
import { installCardPicker } from '../card-picker.js';
import { openDrawingDraft } from '../drawing-draft.js?v=2';
import { showWorkshopPhase } from '../studio-flow.js?v=1';
import { endPhoneReception, openPairedCamera, phoneReceptionEnded, saveReceipt, saveRankingRelay } from '../receipt.js?v=6';
import { publishedWorkLink, watchWorkshopWork } from '../work-catalog.js';

const $ = (id) => document.getElementById(id);
const canvas = $('sheet');
const paper = canvas.closest('.paper');
const { view, setView, zoom, minimumSize } = drawingViewport;
const published = location.pathname.endsWith('/pairing-draw.html');
const [peerId, roomId, secret] = location.hash.slice(1).split('.');
const params = new URL(location.href).searchParams;
const session = published ? roomId : params.get('session');
const invite = published ? secret : params.get('invite');
const siteRoot = published ? './' : '/';
const storageKey = 'local-workshop:' + session + (published && params.get('v') === '3' ? '' : ':' + invite);
let writer;
try { writer = sessionStorage.getItem(storageKey + ':writer'); } catch { /* Storage is optional. */ }
if (!writer) {
  writer = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0')).join('');
  try { sessionStorage.setItem(storageKey + ':writer', writer); } catch { /* Storage is optional. */ }
}
const layerDraft = openDrawingDraft(storageKey + ':' + writer, storageKey + ':layers');
const remote = published ? (await import('../pairing-transport.js?v=3')).createRemote({ peerId, session, secret, writer }) : null;
const connectionQuery = new URLSearchParams({ session, invite }).toString();
const endpoint = '/_local/state?' + connectionQuery;
let dirty = false;
let moved = true;
let sending = false;
let previewTask;
let checkingNumber = false;
let timer;
let stopped = false;
let connecting = true;
let initialRequest = false;
let connectTimer;
const presenceTimer = remote ? setInterval(() => { if (!document.hidden) schedule(); }, 4500) : undefined;
let completionImage = '';
let phoneEnded = false;
let card = '';
let registration = '';
let workSource = '';
let stopWorkWatch;
let staffReady = false;
let drawingStarted = false;
let importVersion = 0;
let pendingImport = 0;
let controls;
let pendingControl;
let lastControl;
let layerTimer;

function saveLayers() {
  if (connecting || stopped) return;
  clearTimeout(layerTimer);
  return layerDraft?.save({ ...pairedDrawing.snapshot(), importVersion, lastControl });
}

function saveLayersSoon() {
  clearTimeout(layerTimer);
  if (!connecting && !stopped) layerTimer = setTimeout(saveLayers, 420);
}

const paperSlot = document.createElement('div');
paperSlot.className = 'local-paper-slot';
paper.before(paperSlot);
paperSlot.append(paper);
for (const id of ['pen', 'eraser']) {
  for (const attribute of ['aria-haspopup', 'aria-controls', 'aria-expanded']) $(id).removeAttribute(attribute);
}
paperSlot.insertAdjacentHTML('beforebegin', `
  <div class="local-zoom" role="group" aria-label="絵の表示範囲と図形の道具">
    <button type="button" id="zoom-out" aria-label="縮小">−</button>
    <output id="local-zoom-value" aria-label="拡大率">100%</output>
    <button type="button" id="zoom-in" aria-label="拡大">＋</button>
    <button type="button" id="zoom-fit">全体</button>
    <span id="pan-guide">2本指で移動・拡大縮小</span>
  </div>
`);
const moveTool = $('move');
moveTool.classList.remove('studio-tool');
moveTool.querySelector('svg').remove();
$('stamp').textContent = 'スタンプ';
$('zoom-fit').after(moveTool, $('stamp'));
$('studio-title').insertAdjacentHTML('afterend', '<div class="local-card-controls"><strong id="local-card" class="local-card-number" role="status">作品番号 未確定</strong></div>');
const cardButton = $('choose-studio-card');
document.querySelector('.local-card-controls').append(cardButton);
cardButton.disabled = true;

installCardPicker([cardButton], async (selection) => {
  checkingNumber = true;
  clearTimeout(timer);
  timer = undefined;
  try {
    await previewTask;
    if (stopped || completionImage) throw new Error('作品の受付中です。');
    const body = { card: selection };
    const response = remote ? await remote.request('number', body) : await fetch('/_local/number?' + connectionQuery, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Drawing-Writer': writer },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(await response.text() || 'PCとの接続を確認してください。');
    return await response.json();
  } finally {
    checkingNumber = false;
    if (dirty || moved || completionImage || (pendingControl && pendingControl.id !== lastControl?.id)) schedule();
  }
});
$('send').textContent = '完成';
$('send').nextElementSibling.textContent = '作品番号で受け付けて、立体づくりを始めます。';
$('receipt').innerHTML = `
  <div id="local-result">
    <button id="end-phone" type="button" hidden>おわる</button>
    <h1 id="local-result-title" tabindex="-1" aria-live="polite">絵が完成しました</h1>
    <p id="local-result-card" class="local-card-number" hidden></p>
    <p id="local-result-note" hidden>この絵はPNGで保存できます。作品番号の受付は行われていません。</p>
    <p id="end-phone-status" role="status"></p>
    <img id="local-finished-image" alt="完成したおえかき">
    <div class="actions">
      <a id="local-play" class="button primary" hidden>クリスマス工房で遊ぶ</a>
      <a id="local-work" class="button" hidden>作品を開く</a>
      <a id="local-scan" class="button primary" hidden>カードにかざす</a>
      <a id="local-download" class="button" download="おえかき.png">絵をPNGで保存</a>
    </div>
  </div>
`;

const receiptConnection = () => ({ card, session, writer, ...(published ? { peerId, secret } : {}) });
const endPhone = $('end-phone');
const endPhoneStatus = $('end-phone-status');
endPhone.addEventListener('click', async () => {
  endPhone.disabled = true;
  endPhoneStatus.textContent = 'PCとの接続を終了しています…';
  try {
    await endPhoneReception(receiptConnection());
    phoneEnded = true;
    storeDraft(completionImage, true);
    endPhoneStatus.textContent = 'PCとの接続を終了しました。';
    endPhone.hidden = true;
  } catch {
    endPhoneStatus.textContent = 'PCとの接続を終了できませんでした。もう一度「おわる」を押してください。';
    endPhone.disabled = false;
  }
});

if (!published) $('local-scan').addEventListener('click', async (event) => {
  event.preventDefault();
  try {
    await openPairedCamera(receiptConnection());
    phoneEnded = true;
    storeDraft(completionImage, true);
  } catch {
    endPhoneStatus.textContent = 'PCとの通信を確認して、もう一度「カードにかざす」を押してください。';
  }
});

const phoneStatus = $('card-status');
phoneStatus.insertAdjacentHTML('afterend', '<button type="button" id="retry-phone" hidden>PCにつなぎ直す</button>');
const retryButton = $('retry-phone');
retryButton.onclick = reconnect;

function status(message, { retry = false, help = false } = {}) {
  if (phoneStatus.textContent !== message) phoneStatus.textContent = message;
  phoneStatus.classList.toggle('phone-connection-help', retry || help);
  retryButton.hidden = !retry;
}

function reconnect() {
  if (stopped) return;
  if (connecting) {
    connect();
    return;
  }
  moved = true;
  clearTimeout(timer);
  timer = undefined;
  schedule(0);
}

function schedule(delay = 70) {
  if (!stopped && !connecting && !sending && !checkingNumber && pendingImport === importVersion && timer === undefined) {
    timer = setTimeout(() => { previewTask = publish(); }, delay);
  }
}

function storeDraft(image, complete = false) {
  try {
    sessionStorage.setItem(storageKey + ':draft', JSON.stringify({
      image, viewport: view, complete, card, registration, workSource, importVersion, started: drawingStarted, phoneEnded,
    }));
  } catch { /* The PC can still restore the last synchronized image. */ }
}

function showCard(state) {
  card = state.card || '';
  registration = state.registration || '';
  workSource = state.workSource || workSource;
  phoneEnded = state.phoneEnded ?? phoneEnded;
  staffReady = state.staffReady ?? staffReady;
  cardButton.hidden = registration === 'restore';
  $('local-card').textContent = card ? '作品番号 ' + card + '番'
    : state.numberStatus === 'pending' ? '作品番号を確認中'
      : state.numberStatus === 'error' ? '作品番号を確保できませんでした'
        : staffReady ? '作品番号 未確定' : '作品番号の受付設定待ち';
  $('local-result-card').hidden = !card;
  $('local-result-card').textContent = card ? '作品番号 ' + card + '番' : '';
  $('local-download').download = card ? card + '-drawing.png' : 'おえかき.png';
}

function showCompleted(image, preview) {
  completionImage = image;
  phoneEnded ||= phoneReceptionEnded(session);
  stopped = true;
  clearInterval(presenceTimer);
  controls?.close();
  cardButton.disabled = true;
  clearTimeout(layerTimer);
  layerDraft?.clear();
  storeDraft(image, true);
  const finished = $('local-finished-image');
  finished.src = image;
  $('local-download').href = image;
  if (card && ['registered', 'restore'].includes(registration)) {
    const number = card;
    saveRankingRelay(number, session, writer, published ? { peerId, secret } : undefined);
    saveReceipt(number, '', preview);
    if (!preview) finished.decode().then(() => saveReceipt(number, '', finished)).catch(() => {});
    const work = siteRoot + 'v/?id=' + number + '&view=3d';
    $('local-work').href = work;
    $('local-play').href = work + '&play=1';
    $('local-work').hidden = $('local-play').hidden = false;
    $('local-scan').href = publishedWorkLink(number, 'ar', { paired: published });
    endPhone.hidden = phoneEnded;
    if (phoneEnded) endPhoneStatus.textContent = 'PCとの接続を終了しました。';
    stopWorkWatch = watchWorkshopWork(number, workSource, (state) => {
      const ready = state === 'ready';
      $('local-result-title').textContent = ready ? '立体ができました！' : state === 'failed' ? '立体化の確認が必要です' : '絵が完成しました';
      $('local-scan').hidden = !ready;
      $('local-play').hidden = state === 'failed' || ready;
      $('local-result-note').textContent = ready ? 'カメラでPCのQRコードか作品カードを映してください。' : '作品番号をスタッフに伝えてください。';
      $('local-result-note').hidden = state !== 'ready' && state !== 'failed';
    });
  } else {
    $('local-result').querySelector('h1').textContent = '絵をPNGで保存できます';
    $('local-result-note').hidden = false;
  }
  showWorkshopPhase('receipt');
}

function stopOnClosedRoom(code) {
  if (!connecting && !stopped) storeDraft(canvas.toDataURL('image/png'));
  stopped = true;
  clearTimeout(connectTimer);
  clearInterval(presenceTimer);
  controls?.close();
  remote?.close();
  cardButton.disabled = true;
  $('tools').disabled = true;
  status(code === 409
    ? 'このQRは別のタブで使用中です。元のタブに戻るか、PCで「接続用QRを作り直す」を押してください。'
    : 'このQRは期限切れです。PCに表示されている新しいQRを読み取ってください。', { help: true });
}

async function loadImage(source) {
  const image = new Image();
  image.src = source;
  await image.decode();
  return image;
}

async function updateControls({ data }) {
  const state = JSON.parse(data);
  showCard(state);
  if ('control' in state) {
    pendingControl = state.control;
    if (pendingControl && pendingControl.id !== lastControl?.id) schedule(0);
  }
  const version = state.importVersion;
  if (version <= pendingImport || !state.image) return;
  pendingImport = version;
  completionImage = '';
  $('tools').disabled = true;
  try {
    const image = await loadImage(state.image);
    if (version !== pendingImport || stopped) return;
    importVersion = version;
    restoreDrawingImage(image);
    $('tools').disabled = false;
    status('PCからPNGを読み込みました。');
    schedule(0);
  } catch {
    status('画像を開けませんでした。PCでPNGを選び直してください。');
  }
}

async function connect() {
  if (initialRequest || stopped || !connecting) return;
  clearTimeout(connectTimer);
  initialRequest = true;
  let draft;
  try { draft = JSON.parse(sessionStorage.getItem(storageKey + ':draft')); } catch { /* Use the PC copy. */ }
  if (draft?.complete) {
    showCard(draft);
    showCompleted(draft.image);
    initialRequest = false;
    return;
  }
  try {
    const response = remote ? await remote.request('connect') : await fetch(endpoint, { headers: { 'X-Drawing-Writer': writer } });
    if (response.status === 409 || response.status === 410) {
      stopOnClosedRoom(response.status);
      return;
    }
    if (!response.ok) throw new Error();
    const state = await response.json();
    showCard(state);
    if (state.complete) {
      showCompleted(state.image);
      return;
    }
    importVersion = pendingImport = state.importVersion ?? 0;
    pendingControl = state.control;
    const editable = await layerDraft?.read();
    const saved = draft && (draft.importVersion ?? 0) === importVersion ? draft : state;
    drawingStarted = Boolean(state.started || saved.started);
    if (editable?.drawing && editable.importVersion === importVersion) {
      pairedDrawing.restore(editable);
      lastControl = editable.lastControl;
      if (state.registration !== 'restore') drawingStarted ||= pairedDrawing.tools().ink;
    } else if (saved.image) {
      const hasInk = restoreDrawingImage(await loadImage(saved.image));
      if (state.registration !== 'restore') drawingStarted ||= hasInk;
    }
    setView(saved.viewport.x, saved.viewport.y, saved.viewport.size);
    connecting = false;
    cardButton.disabled = false;
    $('tools').disabled = false;
    controls = remote ? remote.controls() : new EventSource('/_local/events?' + connectionQuery + '&controls=1&writer=' + writer);
    controls.addEventListener('message', updateControls);
    controls.addEventListener(remote ? 'connectionlost' : 'error', reconnect);
    schedule(0);
  } catch {
    status('PCに接続できません。PCの画面を開いたまま、もう一度お試しください。', { retry: true });
    connectTimer = setTimeout(connect, 2500);
  } finally {
    initialRequest = false;
  }
}

function previewImage() {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('画像の作成に失敗しました'));
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }, 'image/webp', 0.88);
  });
}

async function publish() {
  timer = undefined;
  if (stopped || pendingImport !== importVersion) return;
  if (pendingControl && pendingControl.id !== lastControl?.id && !completionImage && pairedDrawing.interacting) {
    schedule();
    return;
  }
  sending = true;
  const command = pendingControl;
  if (command && command.id !== lastControl?.id && !completionImage) {
    if (command.action === 'complete' && pairedDrawing.tools().ink) beginCompletion();
    else {
      const applied = command.action !== 'complete' && pairedDrawing.apply(command.action, command.value);
      lastControl = { id: command.id, error: applied ? '' : 'スマホの絵にこの操作を適用できませんでした。' };
      await saveLayers();
    }
  }
  const capture = dirty;
  const finalImage = completionImage;
  const baseVersion = importVersion;
  const started = drawingStarted;
  dirty = moved = false;
  let nextDelay = 70;
  try {
    const image = finalImage || (capture ? await previewImage() : undefined);
    const update = {
      writer, viewport: view, image, complete: Boolean(finalImage), importVersion: baseVersion, started,
      tools: pairedDrawing.tools(), controlResult: lastControl,
    };
    const response = remote ? await remote.request('update', update) : await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(update),
    });
    if (response.status === 409 || response.status === 410) {
      stopOnClosedRoom(response.status);
      return;
    }
    if (response.status === 412) {
      if (finalImage && completionImage === finalImage) {
        completionImage = '';
        if (command?.action === 'complete') lastControl = { id: command.id, error: 'PCで読み込んだ絵を確認してから、もう一度完成を押してください。' };
        moved = true;
      }
      if (pendingImport === importVersion) $('tools').disabled = false;
      return;
    }
    if (finalImage && [400, 413, 422, 423].includes(response.status)) {
      completionImage = '';
      $('tools').disabled = false;
      const error = await response.text() || '絵を保存できませんでした。もう一度お試しください。';
      if (command?.action === 'complete') lastControl = { id: command.id, error };
      moved = true;
      await saveLayers();
      status(error);
      return;
    }
    if (!response.ok) throw new Error();
    status('PCと接続中');
    if (finalImage) {
      showCard(await response.json());
      showCompleted(finalImage, canvas);
    }
  } catch {
    dirty ||= capture;
    moved = true;
    nextDelay = 2500;
    status('PCへの再接続を待っています。絵はスマホに残っています。', { retry: true });
  } finally {
    sending = false;
    if (dirty || moved || completionImage || (pendingControl && pendingControl.id !== lastControl?.id)) schedule(nextDelay);
  }
}

$('zoom-out').onclick = () => zoom(1 / 1.45);
$('zoom-in').onclick = () => zoom(1.45);
$('zoom-fit').onclick = () => setView(0, 0, 1);
function beginCompletion() {
  if (stopped || completionImage) return;
  completionImage = canvas.toDataURL('image/png');
  $('tools').disabled = true;
  status(registration === 'reserve' ? '同じ作品番号でGitHubに絵を保存しています…' : '絵をPCに送っています…');
  schedule(0);
}

observeDrawing({
  onRender() {
    dirty = true;
    saveLayersSoon();
    schedule();
  },
  onActivity() {
    if (drawingStarted) return;
    drawingStarted = true;
    moved = true;
    schedule(0);
  },
  onViewportChange() {
    $('local-zoom-value').value = `${Math.round(100 / view.size)}%`;
    $('zoom-in').disabled = view.size <= minimumSize;
    $('zoom-out').disabled = view.size >= 1;
    moved = true;
    schedule();
  },
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveLayers();
  else reconnect();
});
window.addEventListener('online', reconnect);
window.addEventListener('pagehide', () => {
  stopWorkWatch?.();
  saveLayers();
  if (!connecting && !stopped) storeDraft(canvas.toDataURL('image/png'));
});
$('tools').disabled = true;
status('PCに接続しています…');
showWorkshopPhase('studio', { focus: false });
if (published && !/^(?:[a-f\d]{32}\.){2}[a-f\d]{32}$/.test(location.hash.slice(1))) stopOnClosedRoom(410);
else connect();
window.addEventListener('pageshow', (event) => { if (event.persisted && stopped && completionImage) showCompleted(completionImage, canvas); });
