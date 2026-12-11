import qrcode from './vendor/workshop-qrcode.mjs';
import { saveStaffToken, storedToken } from './upload.js';
import { createWorkshopSession, key, messageLimit, validId } from './pairing-session.js?v=2';
import { createPeer, pairingResponse } from './pairing-transport.js';

export function createHost({ qr, status, openPairedMonitor, openMonitor }) {
  const storageKey = 'oekaki-webar:public-pairing';
  let saved;
  try {
    const entry = JSON.parse(sessionStorage.getItem(storageKey));
    if (validId.test(entry?.peerId) && validId.test(entry?.secret) && validId.test(entry?.room?.id)) saved = entry;
  } catch { /* The current PC tab can still accept drawings. */ }
  const room = createWorkshopSession({ saved: saved?.room, readToken: storedToken, onToken: saveStaffToken });
  const peerId = saved?.peerId ?? key();
  const completed = new Map();
  const events = new EventTarget();
  let secret = saved?.secret ?? key();
  let currentSession = room.session;
  let ready = false;
  let activeChannel;
  let peer;
  let reconnectTimer;
  let invitation;
  let checkpointTimer;

  function checkpoint() {
    clearTimeout(checkpointTimer);
    checkpointTimer = undefined;
    try { sessionStorage.setItem(storageKey, JSON.stringify({ peerId, secret, room: room.checkpoint() })); }
    catch { /* The current drawing remains in the PC and smartphone. */ }
  }
  window.addEventListener('pagehide', () => {
    checkpoint();
    clearTimeout(reconnectTimer);
    peer?.destroy();
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted) start(); });

  function setInvitation() {
    const url = new URL('./pairing-draw.html?v=2', location.href);
    url.hash = [peerId, room.session, secret].join('.');
    const image = qrcode(0, 'M');
    image.addData(url.href);
    image.make();
    invitation = { url: url.href, qr: 'data:image/svg+xml,' + encodeURIComponent(image.createSvgTag(5, 20)) };
    qr.src = invitation.qr;
    checkpoint();
  }

  function render(pairing = room.snapshot('pairing')) {
    qr.hidden = !ready || pairing.connected || pairing.complete;
    openPairedMonitor.hidden = !pairing.connected && !pairing.complete;
    status.textContent = pairing.complete ? '前の作品が完成しました。'
      : pairing.connected ? 'スマホと接続中です。'
        : ready ? 'スマホのカメラでQRを読み取ってください。'
          : '接続用QRを準備しています…';
  }

  function send(channel, message) {
    if (!channel?.open) return;
    try {
      Promise.resolve(channel.send(JSON.stringify(message))).catch(() => channel.close());
    } catch { channel.close(); }
  }

  let previous = room.snapshot('pairing');
  room.subscribe((topic, state) => {
    if (topic === 'monitor') {
      events.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(state) }));
      checkpointTimer ??= setTimeout(checkpoint, 1000);
    }
    if (topic === 'phone') send(activeChannel, { type: 'phone', state });
    if (topic === 'new' || topic === 'reset') {
      if (topic === 'new') {
        const now = Date.now();
        for (const [id, access] of completed) if (access.expires <= now) completed.delete(id);
        completed.set(currentSession, { secret, expires: now + 86400000 });
        currentSession = room.session;
      }
      secret = key();
      activeChannel?.close();
      activeChannel = undefined;
      setInvitation();
    }
    if (topic === 'pairing') {
      const justConnected = !previous.connected && state.connected && !state.complete;
      previous = state;
      render(state);
      if (justConnected) openMonitor();
    }
  });

  function handleChannel(channel) {
    let processing = false;
    channel.on('close', () => {
      if (activeChannel === channel) activeChannel = undefined;
    });
    channel.on('data', async (data) => {
      let request;
      if (typeof data !== 'string' || data.length > messageLimit + 1024) {
        channel.close();
        return;
      }
      try { request = JSON.parse(data); } catch { channel.close(); return; }
      const { id, session, secret: proof, writer, action, input } = request ?? {};
      if (!validId.test(id) || !validId.test(session) || !validId.test(writer)) {
        channel.close();
        return;
      }
      const ranking = action === 'ranking';
      const access = completed.get(session);
      const expected = session === room.session ? secret : ranking && access?.expires > Date.now() ? access.secret : '';
      const reply = (result) => send(channel, { type: 'reply', id, result });
      if (!expected || proof !== expected) {
        reply({ status: 410 });
        return;
      }
      if (processing) {
        reply({ status: 423, body: '処理中です。少し待ってください。' });
        return;
      }
      processing = true;
      try {
        if (input !== undefined && JSON.stringify(input).length > messageLimit) {
          reply({ status: 413, body: '画像が大きすぎます。' });
          return;
        }
        const result = await room.phone(session, action, writer, input);
        if (!ranking && result.status < 300 && channel.open && activeChannel !== channel && proof === secret) {
          activeChannel?.close();
          activeChannel = channel;
          send(channel, { type: 'phone', state: room.snapshot('phone') });
        }
        reply(result);
      } catch {
        reply({ status: 500 });
      } finally { processing = false; }
    });
  }

  function retry() {
    ready = false;
    render();
    if (!room.snapshot('pairing').connected) status.textContent = '接続サービスに再接続しています…';
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(start, 4500);
  }

  async function start() {
    if (peer?.disconnected && !peer.destroyed) {
      peer.reconnect();
      return;
    }
    if (peer && !peer.destroyed) {
      peer.destroy();
      peer = undefined;
    }
    try {
      peer = await createPeer(peerId);
      peer.on('connection', handleChannel);
      peer.on('open', () => {
        clearTimeout(reconnectTimer);
        ready = true;
        render();
      });
      peer.on('disconnected', retry);
      peer.on('error', retry);
    } catch { retry(); }
  }

  const host = {
    get session() { return room.session; },
    get invitation() { return invitation; },
    get hasToken() { return room.hasToken; },
    async staff(action, input) { return pairingResponse(await room.staff(room.session, action, input)); },
    monitor() {
      setTimeout(() => events.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(room.snapshot('monitor')) })), 0);
      return events;
    },
    reopen() {
      document.getElementById('local-pc-monitor').querySelector('iframe').contentWindow.location.reload();
    },
  };
  window.workshopPairing = host;
  setInvitation();
  render();
  start();
  if (saved?.room?.state?.connected && !saved.room.state.complete) openMonitor();
  return host;
}
