import { createDrawingTimeGuide } from '../drawing-time-guide.js';
import { drawTemplate, drawingTemplates } from '../drawing-templates.js?v=5';
import { drawingColors } from '../drawing-palette.js';
import { publishedWorkLink, watchWorkshopWork } from '../work-catalog.js';
import qrcode from '../vendor/workshop-qrcode.mjs';
import { templateLimit } from '../template-composition.js?v=7';
import { installCardPicker } from '../card-picker.js';
import { personalBests, queueRound, retryPendingRounds, syncEventRounds } from '../event-ranking.js?v=2';
import { saveRankingRelay } from '../receipt.js?v=6';

const $ = (id) => document.getElementById(id);
const host = document.body.hasAttribute('data-published-monitor') ? (window.parent === window ? null : window.parent.workshopPairing) : undefined;
if (host === null) location.replace('./');
const { session, monitorKey, hasToken } = host ?? document.body.dataset;
const query = '?session=' + session;
const events = host ? host.monitor() : new EventSource('/_local/events' + query);
const state = {};
let processing = false;
const timePanel = $('pc-time-guide');
const timeGuide = $('drawing-time-guide') ? createDrawingTimeGuide() : null;
const staffSettings = document.querySelector('.staff-settings');
const joinPanel = $('join');
const qr = joinPanel.querySelector('.qr');
const invitationLink = $('phone-link');
const returnToDrawing = $('return-to-drawing');

const header = document.querySelector('.monitor-header');
const pairing = document.querySelector('.pairing');
const settings = document.createElement('details');
settings.className = 'monitor-settings';
const settingsToggle = document.createElement('summary');
settingsToggle.className = 'button';
settingsToggle.textContent = '設定';
settings.addEventListener('toggle', () => {
  settingsToggle.textContent = settings.open ? '×' : '設定';
  settingsToggle.setAttribute('aria-label', settings.open ? '設定を閉じる' : '設定');
});
settings.append(settingsToggle, pairing);
const headerActions = document.createElement('div');
headerActions.className = 'monitor-header-actions';
headerActions.append(returnToDrawing, settings);
header.append(timePanel, headerActions);

const preview = document.querySelector('.preview');
preview.removeAttribute('aria-labelledby');
preview.setAttribute('aria-label', '絵の全体');
preview.querySelector('.preview-heading').replaceChildren($('zoom-label'));
const surface = document.createElement('div');
surface.className = 'preview-surface';
const paper = preview.querySelector('.preview-paper');
paper.before(surface);
surface.append(paper);

document.addEventListener('pointerdown', (event) => {
  if (settings.open && !settings.contains(event.target)) settings.open = false;
});
settings.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !settings.open) return;
  event.stopPropagation();
  settings.open = false;
  settingsToggle.focus();
});

if (window.parent !== window) returnToDrawing.addEventListener('click', (event) => {
  event.preventDefault();
  window.parent.postMessage('workshop-close-monitor', location.origin);
});

if (hasToken === true || hasToken === 'true') $('staff-token').placeholder = 'このPCで設定済み';

$('copy-phone-link').onclick = async () => {
  try {
    await navigator.clipboard.writeText(invitationLink.value);
    $('copy-phone-status').textContent = 'コピーしました。リンクをスマホに送って開いてください。';
  } catch {
    invitationLink.focus();
    invitationLink.select();
    $('copy-phone-status').textContent = '選択したリンクをコピーしてください。';
  }
};

function updateStatus(message) {
  if ($('status').textContent !== message) $('status').textContent = message;
}

function updateTimeGuide() {
  if (!timeGuide) return;
  timePanel.hidden = state.complete || (!state.connected && !state.startedAt);
  if (state.complete) timeGuide.stop();
  else if (state.startedAt) timeGuide.start(state.startedAt);
}

function render({ data }) {
  const changes = JSON.parse(data);
  Object.assign(state, changes);
  if (!state.viewport) return;
  if (changes.startedAt !== undefined || changes.connected !== undefined || changes.complete !== undefined) updateTimeGuide();
  const { image, viewport, connected, complete, card, registration, drawingFile, numberStatus, numberError } = state;
  if (changes.image !== undefined) {
    if (image) $('artwork').src = image;
    $('artwork').hidden = !image;
    $('paper-note').hidden = Boolean(image);
  }
  const { claimed, invitationReady = !host } = state;
  joinPanel.hidden = connected || complete || claimed;
  qr.hidden = !invitationReady;
  $('phone-link-help').hidden = !invitationReady;
  if (host && invitationReady) {
    const invitation = host.invitation;
    if (qr.getAttribute('src') !== invitation.qr) qr.src = invitation.qr;
    invitationLink.value = invitation.url;
  }
  const joinMessage = invitationReady
    ? (host ? 'スマホのカメラでQRを読み取ってください。' : 'スマホとPCを同じネットワークにつなぎ、QRを読み取ってください。')
    : '接続用QRを準備しています…';
  if ($('join-message').textContent !== joinMessage) $('join-message').textContent = joinMessage;
  $('connected-note').hidden = !connected || complete;
  $('viewport-frame').hidden = !connected || complete;
  $('zoom-label').hidden = !connected || complete;
  $('phone-zoom').value = `${Math.round(100 / viewport.size)}%`;
  const frame = $('viewport-frame').style;
  frame.left = `${100 * viewport.x}%`;
  frame.top = `${100 * viewport.y}%`;
  frame.width = frame.height = `${100 * viewport.size}%`;
  updateStatus(complete ? (state.phoneEnded ? 'スマホとの接続を終了しました'
    : registration === 'registered' ? 'GitHubに絵を保存しました' : 'おえかきが完成しました')
    : connected ? 'スマホと接続中'
      : claimed ? '接続が切れました。別のタブでつなぐときは、QRを作り直してください。'
        : 'スマホの接続を待っています');
  $('reset-pairing').hidden = complete;
  $('next-drawing').hidden = !complete;
  $('save-png').hidden = !complete;
  if (complete) $('save-png').href = image;
  $('choose-monitor-card').hidden = complete || registration === 'restore';
  const cardLabel = card ? '作品番号 ' + card + '番'
    : numberStatus === 'pending' ? '作品番号を確認中'
      : (state.staffReady ?? (hasToken === true || hasToken === 'true')) ? '作品番号 未確定' : '作品番号の受付設定が必要です';
  if ($('monitor-card').textContent !== cardLabel) $('monitor-card').textContent = cardLabel;
  if (changes.card && registration === 'restore') {
    $('staff-card').value = card;
    $('staff-card').readOnly = true;
  }
  if ($('number-error').textContent !== (numberError || '')) {
    $('number-error').textContent = numberError || '';
    $('number-error').hidden = !numberError;
  }
  if (drawingFile && changes.drawingFile !== undefined) {
    $('github-card').href = 'https://github.com/met-achievements/The-9th-ITAMI-Workshop-March-/blob/main/' + drawingFile;
  }
  $('github-card').hidden = !drawingFile || !['restore', 'registered'].includes(registration);
  $('import-png').disabled = complete || processing || registration !== 'restore';
  renderControls();
  renderWork();
}
events.addEventListener('message', render);
window.addEventListener('pagehide', () => {
  events.removeEventListener('message', render);
  stopWorkWatch?.();
}, { once: true });
events.addEventListener('error', () => updateStatus('PCの表示を再接続しています'));

async function pcAction(action, body) {
  const response = host ? await host.staff(action, body) : await fetch('/_local/' + action + query, {
    method: 'POST',
    headers: { 'X-Monitor-Key': monitorKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text() || 'PCの画面を再読み込みしてください。');
  return response;
}

installCardPicker([$('choose-monitor-card')], async (card) => (await pcAction('number', { card })).json());

for (const [id, action] of [['reset-pairing', 'reset'], ['next-drawing', 'new']]) {
  const button = $(id);
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await pcAction(action);
      location.reload();
    } catch (error) {
      updateStatus(error.message);
      button.disabled = false;
    }
  });
}

function setProcessing(value) {
  processing = value;
  $('import-png').disabled = value || state.complete || state.registration !== 'restore';
  for (const button of staffSettings.querySelectorAll('form button')) button.disabled = value;
}

staffSettings.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (processing) return;
  const mode = event.target.id === 'staff-restore-form' ? 'restore' : 'configure';
  const typedCard = mode === 'restore' ? $('staff-card').value.trim() : '';
  if (mode === 'restore' && (!/^\d{1,3}$/.test(typedCard) || Number(typedCard) < 1 || Number(typedCard) > 100)) {
    $('staff-status').textContent = '1〜100の番号を入力してください。';
    return;
  }
  const card = typedCard ? String(Number(typedCard)).padStart(2, '0') : '';
  setProcessing(true);
  $('staff-status').textContent = 'GitHubで番号を確認しています…';
  try {
    await pcAction('register', { card, token: $('staff-token').value, mode });
    if (mode === 'configure') {
      $('staff-token').value = '';
      $('staff-token').placeholder = 'このPCで設定済み';
    }
    $('staff-status').textContent = mode === 'restore'
      ? '同じ番号の絵をGitHubで開き、保存したPNGを下から読み込んでください。'
      : 'トークンを保存しました。描き始めた絵の番号を自動で確保します。';
  } catch (error) {
    $('staff-status').textContent = error.message;
  } finally {
    setProcessing(false);
  }
});

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('PNGを読み込めませんでした。'));
    reader.readAsDataURL(new Blob([file], { type: 'image/png' }));
  });
}

$('import-png').addEventListener('change', async () => {
  const input = $('import-png');
  const file = input.files[0];
  input.value = '';
  if (!file || processing) return;
  if (!/\.png$/i.test(file.name) || file.size > 3 * 1024 * 1024) {
    $('staff-status').textContent = '3MB以内のPNGファイルを選んでください。';
    return;
  }
  if (state.image && !window.confirm('PCとスマホに表示中の絵を、選んだPNGに置き換えますか？')) return;
  setProcessing(true);
  $('staff-status').textContent = 'PNGを読み込んでいます…';
  try {
    const image = await readImage(file);
    const decoded = new Image();
    decoded.src = image;
    try { await decoded.decode(); } catch { throw new Error('画像を開けませんでした。PNGファイルを確認してください。'); }
    await pcAction('import', { image, card: state.card ?? '' });
    $('staff-status').textContent = 'PNGを読み込みました。';
  } catch (error) {
    $('staff-status').textContent = error.message;
  } finally {
    setProcessing(false);
  }
});

const pcTools = $('phone-tool-controls');
const templateDialog = $('pc-templates');
const widthControl = $('pc-width');
let sendingControl = false;
let localControlError = '';
let watchingWork = '';
let stopWorkWatch;
let workState = 'pending';

function renderControls() {
  const { tools, connected, complete, control, controlError } = state;
  pcTools.hidden = Boolean(complete && state.card);
  $('pc-tool-status').hidden = pcTools.hidden;
  pcTools.disabled = !connected || !tools || complete || sendingControl || Boolean(control);
  if (tools) {
    $('pc-template').disabled = tools.templates >= templateLimit;
    $('pc-template').textContent = 'テンプレートを追加（' + tools.templates + ' / ' + templateLimit + '）';
    $('pc-move').disabled = !tools.templates && !tools.canMove;
    $('pc-move').setAttribute('aria-pressed', tools.moving);
    $('pc-move-guide').hidden = !tools.moving || complete;
    $('pc-color').value = tools.color;
    if (document.activeElement !== widthControl || pcTools.disabled) {
      widthControl.value = tools.width;
      showWidth();
    }
    $('pc-finish').disabled = !tools.ink;
    for (const swatch of $('pc-palette').children) swatch.setAttribute('aria-pressed', swatch.dataset.paint === tools.color);
  }
  const message = complete ? '絵が完成しました。' : localControlError || controlError ||
    (control?.action === 'complete' ? 'スマホの絵を保存しています…'
      : control || sendingControl ? 'スマホに反映しています…'
        : !connected ? 'スマホの接続を待っています。'
          : !tools ? 'スマホの描画ページを再読み込みしてください。' : '');
  if ($('pc-tool-status').textContent !== message) $('pc-tool-status').textContent = message;
}

async function sendControl(action, value) {
  if (pcTools.disabled) return;
  localControlError = '';
  sendingControl = true;
  renderControls();
  try { await pcAction('control', { action, value }); }
  catch (error) { localControlError = error.message; }
  finally {
    sendingControl = false;
    renderControls();
  }
}

function showWidth() { $('pc-width-value').value = widthControl.value + ' px'; }
$('pc-template').onclick = () => templateDialog.showModal();
$('pc-close-templates').onclick = () => templateDialog.close();
$('pc-move').onclick = () => sendControl('move', !state.tools.moving);
$('pc-color').onchange = (event) => sendControl('color', event.target.value);
widthControl.oninput = showWidth;
widthControl.onchange = () => sendControl('width', widthControl.valueAsNumber);
$('pc-finish').onclick = () => sendControl('complete');

for (const template of drawingTemplates) {
  const button = document.createElement('button');
  button.type = 'button';
  const thumbnail = document.createElement('canvas');
  thumbnail.width = thumbnail.height = 120;
  thumbnail.setAttribute('aria-hidden', 'true');
  drawTemplate(thumbnail, template);
  button.append(thumbnail, template.name);
  button.onclick = () => {
    templateDialog.close();
    sendControl('template', template.name);
  };
  $('pc-template-options').append(button);
}

for (const [name, label] of drawingColors) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'swatch';
  button.dataset.name = name;
  button.setAttribute('aria-label', label);
  button.title = label;
  $('pc-palette').append(button);
  const channels = getComputedStyle(button).backgroundColor.match(/\d+/g).slice(0, 3).map(Number);
  button.dataset.paint = '#' + channels.map((channel) => channel.toString(16).padStart(2, '0')).join('');
  button.onclick = () => sendControl('color', button.dataset.paint);
}

function renderWork() {
  const { card, complete, registration, workSource } = state;
  const accepted = complete && card && ['registered', 'restore'].includes(registration);
  $('pc-work').hidden = !accepted;
  const work = accepted ? card + ':' + (workSource || '') : '';
  if (watchingWork === work) return;
  watchingWork = work;
  stopWorkWatch?.();
  workState = 'pending';
  gameButton.hidden = !accepted;
  gameStatus.hidden = true;
  if (!accepted) return;
  const title = $('pc-work-title');
  const link = $('pc-work-link');
  const qr = $('pc-work-qr');
  const guide = $('pc-work-guide');
  title.textContent = '絵を立体にしています';
  $('pc-work-card').textContent = card + '番';
  qr.hidden = guide.hidden = link.hidden = true;
  stopWorkWatch = watchWorkshopWork(card, workSource, (state) => {
    workState = state;
    gameButton.hidden = state !== 'pending';
    if (gameButton.hidden) gameStatus.hidden = true;
    if (gameDialog.open) sendGameState();
    const ready = state === 'ready';
    title.textContent = ready ? '立体ができました！' : state === 'failed' ? '立体化の確認が必要です' : '絵を立体にしています';
    if (ready) {
      link.href = publishedWorkLink(card);
      const code = qrcode(0, 'M');
      code.addData(link.href);
      code.make();
      qr.src = 'data:image/svg+xml,' + encodeURIComponent(code.createSvgTag(5, 20));
    }
    qr.hidden = guide.hidden = link.hidden = !ready;
  });
}

const gameButton = $('pc-play');
const gameStatus = $('pc-game-status');
const gameDialog = $('pc-game');
const gameFrame = $('pc-game-frame');
let rankingRelay = null;

function sendGameMessage(type, data = {}) {
  gameFrame.contentWindow?.postMessage({ type: 'oekaki-wait-game:' + type, ...data }, location.origin);
}

function sendGameState() {
  sendGameMessage('state', { state: workState });
}

async function refreshGameRanking() {
  try {
    const rounds = await syncEventRounds(rankingRelay);
    sendGameMessage('ranking', {
      scores: personalBests(rounds),
      recorded: rounds.filter((round) => round.card === state.card).map((round) => round.id),
    });
  } catch (error) {
    sendGameMessage('ranking-error', {
      message: error instanceof TypeError ? '通信が戻ると自動で更新します。' : error.message,
    });
  }
}

gameButton.addEventListener('click', async () => {
  gameButton.disabled = true;
  gameStatus.hidden = true;
  try {
    if (!host && !rankingRelay) {
      const { writer } = await (await pcAction('ranking-access')).json();
      rankingRelay = { session, card: state.card, writer };
      saveRankingRelay(state.card, session, writer);
    }
    if (gameButton.hidden || gameDialog.open) return;
    if (!gameFrame.hasAttribute('src')) {
      const url = new URL('../christmas-game/', import.meta.url);
      url.search = new URLSearchParams({ embedded: '1', id: state.card });
      gameFrame.src = url.href;
    }
    gameDialog.showModal();
    sendGameState();
  } catch (error) {
    gameStatus.textContent = error.message;
    gameStatus.hidden = false;
  } finally {
    gameButton.disabled = false;
  }
});

gameDialog.addEventListener('close', () => {
  sendGameMessage('closed');
  if (gameButton.hidden) $('pc-work-title').focus();
});
window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || event.source !== gameFrame.contentWindow) return;
  if (event.data?.type === 'oekaki-wait-game:connected') {
    sendGameMessage('drawing', { drawing: { card: state.card, image: state.image } });
    sendGameState();
    refreshGameRanking();
  }
  if (event.data?.type === 'oekaki-wait-game:refresh-ranking') refreshGameRanking();
  if (event.data?.type === 'oekaki-wait-game:round') {
    queueRound({ ...event.data.round, card: state.card });
    refreshGameRanking();
  }
  if (event.data?.type === 'oekaki-wait-game:show-work' && workState !== 'pending' && gameDialog.open) {
    gameDialog.close();
  }
});
const retryGameRanking = () => gameDialog.open ? refreshGameRanking() : retryPendingRounds();
window.addEventListener('online', retryGameRanking);
window.setInterval(() => {
  if (!document.hidden) retryGameRanking();
}, 30000);
