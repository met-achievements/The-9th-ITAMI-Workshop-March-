const settings = document.getElementById('settings');
const qr = document.getElementById('local-pair-qr');
const status = document.getElementById('local-pair-status');
const openPairedMonitor = document.getElementById('open-paired-monitor');
const monitor = document.getElementById('local-pc-monitor');
const frame = monitor.querySelector('iframe');
let events;
let previousPairing;
const published = openPairedMonitor.getAttribute('href') !== '/monitor';
let host;

function openMonitor() {
  if (published) {
    if (!monitor.open) {
      frame.src = openPairedMonitor.href;
      monitor.showModal();
      frame.focus();
    }
    return;
  }
  const inStudio = document.documentElement.dataset.phase === 'studio';
  const editingToken = Boolean(document.getElementById('token').value);
  if (!inStudio && !editingToken) {
    location.assign(openPairedMonitor.href);
    return;
  }
  if (monitor.open) return;
  frame.src = openPairedMonitor.href;
  monitor.showModal();
  frame.focus();
}

openPairedMonitor.addEventListener('click', (event) => {
  event.preventDefault();
  openMonitor();
});

async function startHostedPairing() {
  if (host) return;
  try {
    const { createHost } = await import('../pairing-host.js?v=2');
    if (!host) host = createHost({ qr, status, openPairedMonitor, openMonitor });
  } catch {
    status.textContent = '接続を準備できませんでした。端末設定を開き直してください。';
  }
}

if (published) {
  try { if (sessionStorage.getItem('oekaki-webar:public-pairing')) startHostedPairing(); }
  catch { /* The staff can still open the pairing QR. */ }
}

settings.addEventListener('toggle', () => {
  if (published) {
    if (settings.open) startHostedPairing();
    return;
  }
  if (!settings.open) {
    events?.close();
    events = undefined;
    previousPairing = undefined;
    qr.hidden = true;
    openPairedMonitor.hidden = true;
    return;
  }
  if (events) return;
  status.textContent = '接続用QRを表示しています…';
  events = new EventSource('/_local/pairing');
  events.addEventListener('message', ({ data }) => {
    if (!settings.open) return;
    const pairing = JSON.parse(data);
    const justConnected = previousPairing?.session === pairing.session && !previousPairing.connected && pairing.connected;
    if (qr.dataset.session !== pairing.session) {
      qr.src = '/_local/qr?session=' + pairing.session;
      qr.dataset.session = pairing.session;
    }
    previousPairing = pairing;
    qr.hidden = pairing.connected || pairing.complete;
    openPairedMonitor.hidden = !qr.hidden;
    status.textContent = pairing.complete ? '前の作品が完成しました。' : pairing.connected ? 'スマホと接続中です。'
      : 'スマホとPCを同じネットワークにつなぎ、スマホのカメラで読み取ってください。';
    if (justConnected && !pairing.complete) openMonitor();
  });
  events.addEventListener('error', () => {
    if (settings.open) status.textContent = 'PCに再接続しています…';
  });
});

monitor.addEventListener('close', () => frame.removeAttribute('src'));
window.addEventListener('message', (event) => {
  if (event.origin === location.origin && event.source === frame.contentWindow && event.data === 'workshop-close-monitor') {
    monitor.close();
  }
});
