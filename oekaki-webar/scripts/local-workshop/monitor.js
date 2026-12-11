import { createDrawingTimeGuide } from '../drawing-time-guide.js';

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
pairing.append(returnToDrawing);
settings.append(settingsToggle, pairing);
header.append(timePanel, settings);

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

if (host) {
  const invitation = host.invitation;
  $('phone-link').href = invitation.url;
  joinPanel.querySelector('.qr').src = invitation.qr;
  joinPanel.querySelector('p').textContent = 'スマホのカメラでQRを読み取ってください。';
}
$('phone-link').textContent = $('phone-link').href;
if (hasToken === true || hasToken === 'true') $('staff-token').placeholder = 'このPCで設定済み';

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
  if (changes.startedAt !== undefined || changes.connected !== undefined || changes.complete !== undefined) updateTimeGuide();
  const { image, viewport, connected, complete, card, registration, drawingFile, numberStatus, numberError } = state;
  if (changes.image !== undefined) {
    if (image) $('artwork').src = image;
    $('artwork').hidden = !image;
    $('paper-note').hidden = Boolean(image);
  }
  joinPanel.hidden = connected;
  $('connected-note').hidden = !connected || complete;
  $('viewport-frame').hidden = !connected || complete;
  $('zoom-label').hidden = !connected || complete;
  $('phone-zoom').value = `${Math.round(100 / viewport.size)}%`;
  const frame = $('viewport-frame').style;
  frame.left = `${100 * viewport.x}%`;
  frame.top = `${100 * viewport.y}%`;
  frame.width = frame.height = `${100 * viewport.size}%`;
  updateStatus(complete ? (registration === 'registered' ? 'GitHubに絵を保存しました' : 'おえかきが完成しました')
    : connected ? 'スマホと接続中' : 'スマホの接続を待っています');
  $('next-drawing').hidden = !connected && !complete;
  $('next-drawing').textContent = complete ? '次のおえかき' : '接続をやり直す';
  $('save-png').hidden = !complete;
  if (complete) $('save-png').href = image;
  $('monitor-card').hidden = false;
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
}
events.addEventListener('message', render);
window.addEventListener('pagehide', () => events.removeEventListener('message', render), { once: true });
events.addEventListener('error', () => updateStatus('PCの表示を再接続しています'));

async function pcAction(action, body) {
  const response = host ? await host.staff(action, body) : await fetch('/_local/' + action + query, {
    method: 'POST',
    headers: { 'X-Monitor-Key': monitorKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await response.text() || 'PCの画面を再読み込みしてください。');
}

$('next-drawing').addEventListener('click', async () => {
  $('next-drawing').disabled = true;
  try {
    await pcAction('new');
    if (host) await host.reopen();
    else location.reload();
  } catch (error) {
    updateStatus(error.message);
    $('next-drawing').disabled = false;
  }
});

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
