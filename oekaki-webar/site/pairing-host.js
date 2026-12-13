import qrcode from './vendor/workshop-qrcode.mjs';
import { saveStaffToken, storedToken } from './upload.js';
import { createWorkshopSession, key, messageLimit, validId } from './pairing-session.js?v=7';
import { createPeer, pairingResponse } from './pairing-transport.js';

export function createHost() {
  const storageKey = 'oekaki-webar:public-pairing';
  let saved;
  try {
    const entry = JSON.parse(sessionStorage.getItem(storageKey));
    if (validId.test(entry?.peerId) && validId.test(entry?.secret) && validId.test(entry?.room?.id)) saved = entry;
  } catch { /* The current PC tab can still accept drawings. */ }
  const room = createWorkshopSession({ saved: saved?.room, readToken: storedToken, onToken: saveStaffToken });
  let peerId = saved?.peerId ?? key();
  const completed = new Map();
  const events = new EventTarget();
  let secret = saved?.secret ?? key();
  let currentSession = room.session;
  let ready = false;
  let activeChannel;
  let presenceTimer;
  let peer;
  let starting = false;
  let suspended = false;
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
    suspended = true;
    checkpoint();
    clearTimeout(reconnectTimer);
    clearTimeout(presenceTimer);
    peer?.destroy();
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    suspended = false;
    start();
  });

  function setInvitation() {
    const url = new URL('./pairing-draw.html?v=10', location.href);
    url.hash = [peerId, room.session, secret].join('.');
    const image = qrcode(0, 'M');
    image.addData(url.href);
    image.make();
    invitation = { url: url.href, qr: 'data:image/svg+xml,' + encodeURIComponent(image.createSvgTag(5, 20)) };
    checkpoint();
  }

  const publish = (state) => events.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(state) }));

  function send(channel, message) {
    if (!channel?.open) return;
    try {
      Promise.resolve(channel.send(JSON.stringify(message))).catch(() => channel.close());
    } catch { channel.close(); }
  }

  room.subscribe((topic, state) => {
    if (topic === 'monitor') {
      publish(state);
      checkpointTimer ??= setTimeout(checkpoint, 1000);
    }
    if (topic === 'phone') send(activeChannel, { type: 'phone', state });
    if (topic === 'finished') {
      clearTimeout(presenceTimer);
      const previous = activeChannel;
      activeChannel = undefined;
      previous?.close();
    }
    if (topic === 'new' || topic === 'reset') {
      if (topic === 'new') {
        const now = Date.now();
        for (const [id, access] of completed) if (access.expires <= now) completed.delete(id);
        completed.set(currentSession, { secret, expires: now + 86400000 });
        currentSession = room.session;
      }
      secret = key();
      clearTimeout(presenceTimer);
      const previous = activeChannel;
      activeChannel = undefined;
      previous?.close();
      setInvitation();
    }
    if (topic === 'pairing') publish(state);
  });

  function handleChannel(channel) {
    let processing = false;
    let connected;
    function expectPhoneUpdate() {
      clearTimeout(presenceTimer);
      presenceTimer = setTimeout(() => {
        if (activeChannel !== channel) return;
        if (processing) expectPhoneUpdate();
        else room.disconnect(connected.session, connected.writer);
      }, 15000);
    }
    channel.on('close', () => {
      if (activeChannel !== channel) return;
      clearTimeout(presenceTimer);
      activeChannel = undefined;
      if (connected) room.disconnect(connected.session, connected.writer);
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
        if (!ranking && action !== 'finish' && result.status < 300 && proof === secret) {
          if (channel.open && activeChannel !== channel) {
            const previous = activeChannel;
            connected = { session, writer };
            activeChannel = channel;
            previous?.close();
            send(channel, { type: 'phone', state: room.snapshot('phone') });
          } else if (!channel.open && !activeChannel) {
            room.disconnect(session, writer);
          }
          if (activeChannel === channel) expectPhoneUpdate();
        }
        reply(result);
      } catch {
        reply({ status: 500 });
      } finally { processing = false; }
    });
  }

  function retry(error) {
    if (suspended) return;
    ready = false;
    if (error?.type === 'unavailable-id') {
      peer?.destroy();
      peer = undefined;
      peerId = key();
      setInvitation();
    }
    publish({ invitationReady: false });
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(start, 4500);
  }

  async function start() {
    if (suspended || starting) return;
    starting = true;
    try {
      if (peer?.disconnected && !peer.destroyed) {
        peer.reconnect();
        return;
      }
      peer?.destroy();
      const next = await createPeer(peerId);
      if (suspended) {
        next.destroy();
        return;
      }
      peer = next;
      peer.on('connection', handleChannel);
      peer.on('open', () => {
        clearTimeout(reconnectTimer);
        ready = true;
        publish({ invitationReady: true });
      });
      peer.on('disconnected', retry);
      peer.on('error', retry);
    } catch (error) { retry(error); }
    finally { starting = false; }
  }

  const host = {
    get session() { return room.session; },
    get invitation() { return invitation; },
    get hasToken() { return room.hasToken; },
    async staff(action, input) { return pairingResponse(await room.staff(room.session, action, input)); },
    monitor() {
      setTimeout(() => publish({ ...room.snapshot('monitor'), ...room.snapshot('pairing'), invitationReady: ready }), 0);
      return events;
    },
  };
  window.workshopPairing = host;
  setInvitation();
  start();
  return host;
}
