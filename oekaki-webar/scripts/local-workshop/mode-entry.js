const monitor = document.getElementById('local-pc-monitor');
const frame = monitor.querySelector('iframe');
const buttons = document.querySelectorAll('[data-open-phone]');
const monitorUrl = monitor.dataset.monitorUrl;
const published = monitorUrl !== '/monitor';
let hostTask;

function startHostedPairing() {
  hostTask ??= import('../pairing-host.js?v=10')
    .then(({ createHost }) => createHost())
    .catch((error) => {
      hostTask = undefined;
      throw error;
    });
  return hostTask;
}

for (const button of buttons) button.addEventListener('click', async () => {
  if (monitor.open) return;
  const status = document.getElementById(button.closest('#settings') ? 'setup-phone-status' : 'open-phone-status');
  status.hidden = true;
  for (const opener of buttons) opener.disabled = true;
  try {
    if (published) await startHostedPairing();
    frame.src = monitorUrl;
    monitor.showModal();
    frame.focus();
  } catch {
    status.textContent = '接続画面を開けませんでした。もう一度「スマホで描く」を押してください。';
    status.hidden = false;
  } finally {
    for (const opener of buttons) opener.disabled = false;
  }
});

if (published) {
  try {
    if (sessionStorage.getItem('oekaki-webar:public-pairing')) startHostedPairing().catch(() => {});
  } catch { /* Pairing is available through the button when storage is unavailable. */ }
}

monitor.addEventListener('close', () => {
  // A quick reopen can happen before the previous close event is delivered.
  if (!monitor.open) frame.removeAttribute('src');
});
window.addEventListener('message', (event) => {
  if (event.origin === location.origin && event.source === frame.contentWindow && event.data === 'workshop-close-monitor') monitor.close();
});
