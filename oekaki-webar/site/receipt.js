import { publishedWorkLink } from './work-catalog.js';

const receiptKey = 'oekaki-webar:submitted-card';
const drawingKey = 'oekaki-webar:game-drawing';
const relayPrefix = 'oekaki-webar:ranking-relay:';
const endedReceptionKey = 'oekaki-webar:ended-reception';

export function readReceipt() {
  try {
    return sessionStorage.getItem(receiptKey);
  } catch {
    return null;
  }
}

export function saveReceipt(card, templateName, canvas) {
  try {
    sessionStorage.removeItem(drawingKey);
    sessionStorage.setItem(receiptKey, card);
    if (canvas) {
      const preview = document.createElement('canvas');
      const width = canvas.naturalWidth ?? canvas.width;
      const height = canvas.naturalHeight ?? canvas.height;
      const scale = Math.min(1, 256 / Math.max(width, height));
      preview.width = Math.max(1, Math.round(width * scale));
      preview.height = Math.max(1, Math.round(height * scale));
      preview.getContext('2d').drawImage(canvas, 0, 0, preview.width, preview.height);
      sessionStorage.setItem(drawingKey, JSON.stringify({ card, name: templateName, image: preview.toDataURL() }));
    }
  } catch {
    // The current page can still show the receipt when storage is blocked.
  }
}

export function saveRankingRelay(card, session, writer, connection) {
  const relay = JSON.stringify({ card, session, writer, ...connection, expires: Date.now() + 86400000 });
  try { localStorage.setItem(relayPrefix + card, relay); }
  catch { try { sessionStorage.setItem(relayPrefix + card, relay); } catch { /* Use the artwork without ranking. */ } }
}

export function readRankingRelay(card) {
  for (const store of ['sessionStorage', 'localStorage']) {
    try {
      const storage = globalThis[store];
      const relay = JSON.parse(storage.getItem(relayPrefix + card));
      if (relay?.card === card && relay.expires > Date.now() &&
          /^[a-f\d]{32}$/.test(relay.session) && /^[a-f\d]{32}$/.test(relay.writer)) return relay;
      if (relay) storage.removeItem(relayPrefix + card);
    } catch { /* Another storage may still be available. */ }
  }
  return null;
}

export async function endPhoneReception(relay) {
  let remote;
  try {
    let response;
    if (relay.secret) {
      const { createRemote } = await import('./pairing-transport.js?v=3');
      remote = createRemote(relay);
      response = await remote.request('finish');
    } else {
      response = await fetch('/_local/finish?session=' + encodeURIComponent(relay.session), {
        method: 'POST',
        headers: { 'X-Drawing-Writer': relay.writer },
        signal: AbortSignal.timeout(10000),
      });
    }
    if (!response.ok && response.status !== 410) {
      throw new Error(await response.text() || 'PCとの接続を終了できませんでした。');
    }
    try { sessionStorage.setItem(endedReceptionKey, relay.session); }
    catch { /* The PC still records the end of the connection. */ }
  } finally {
    remote?.close();
  }
}

export function phoneReceptionEnded(session) {
  try { return sessionStorage.getItem(endedReceptionKey) === session; }
  catch { return false; }
}

export async function openPairedCamera(relay) {
  if (!relay.secret) await endPhoneReception(relay);
  location.assign(publishedWorkLink(relay.card, 'ar', { paired: Boolean(relay.secret) }));
}

export function readGameDrawing(card) {
  try {
    const drawing = JSON.parse(sessionStorage.getItem(drawingKey));
    if (drawing?.card === card && card === readReceipt() && drawing.image?.startsWith('data:image/png;base64,'))
      return drawing;
  } catch {
    // Cards submitted before game artwork was introduced have no preview.
  }
  return null;
}

export function clearReceipt() {
  try {
    sessionStorage.removeItem(receiptKey);
    sessionStorage.removeItem(drawingKey);
  } catch {
    // There is no accessible receipt to clear when storage is blocked.
  }
}
