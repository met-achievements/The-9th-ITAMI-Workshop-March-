import { key, validId } from './pairing-session.js';

const peerOptions = {
  host: '0.peerjs.com',
  port: 443,
  secure: true,
  config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] },
};

export async function createPeer(id = key()) {
  await import('./vendor/peerjs.min.js');
  return new window.Peer(id, peerOptions);
}

export function pairingResponse({ status, body = '' }) {
  const json = typeof body !== 'string';
  return new Response(status === 204 ? null : json ? JSON.stringify(body) : body, {
    status,
    headers: { 'Content-Type': json ? 'application/json' : 'text/plain' },
  });
}

export function createRemote({ peerId, session, secret, writer }) {
  const changes = new EventTarget();
  const pending = new Map();
  let peer;
  let connection;
  let opening;
  let closed = false;
  let currentState;

  function disconnect() {
    const channel = connection;
    const instance = peer;
    connection = undefined;
    peer = undefined;
    channel?.close();
    instance?.destroy();
    for (const request of pending.values()) request.fail(new Error('PCとの接続が切れました。'));
    if (!closed && channel) changes.dispatchEvent(new Event('connectionlost'));
  }

  async function open() {
    if (closed || ![peerId, session, secret, writer].every((part) => validId.test(part))) {
      throw new Error('PCの新しいQRを読み取ってください。');
    }
    const instance = await createPeer();
    if (closed) {
      instance.destroy();
      throw new Error('接続を終了しました。');
    }
    peer = instance;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('PCに接続できませんでした。')), 10000);
      const fail = (error) => {
        clearTimeout(timeout);
        reject(error);
        if (peer === instance) disconnect();
      };
      instance.on('error', fail);
      instance.on('open', () => {
        if (peer !== instance) return;
        const channel = instance.connect(peerId, { reliable: true });
        connection = channel;
        channel.on('open', () => {
          clearTimeout(timeout);
          resolve(channel);
        });
        channel.on('close', () => fail(new Error('PCとの接続が切れました。')));
        channel.on('error', fail);
        channel.on('data', (data) => {
          let message;
          try { message = JSON.parse(data); } catch { return; }
          if (message?.type === 'phone') {
            currentState = message.state;
            changes.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(currentState) }));
          } else if (message?.type === 'reply') {
            pending.get(message.id)?.receive(message.result);
          }
        });
      });
    });
  }

  async function request(action, input) {
    if (!connection?.open) {
      opening ??= open().catch((error) => {
        disconnect();
        throw error;
      }).finally(() => { opening = undefined; });
      await opening;
    }
    if (!connection?.open) throw new Error('PCに接続できませんでした。');
    const id = key();
    return new Promise((resolve, reject) => {
      const finish = (callback, value) => {
        clearTimeout(timeout);
        pending.delete(id);
        callback(value);
      };
      const fail = (error) => finish(reject, error);
      const timeout = setTimeout(() => {
        fail(new Error('PCから応答がありません。'));
        disconnect();
      }, action === 'ranking' || action === 'number' || input?.complete ? 60000 : 12000);
      pending.set(id, {
        fail,
        receive(result) {
          try { finish(resolve, pairingResponse(result)); }
          catch (error) { fail(error); }
        },
      });
      try {
        const transmission = connection.send(JSON.stringify({ id, action, input, session, secret, writer }));
        Promise.resolve(transmission).catch(fail);
      } catch (error) { fail(error); }
    });
  }

  return {
    request,
    controls() {
      if (currentState) setTimeout(() => changes.dispatchEvent(
        new MessageEvent('message', { data: JSON.stringify(currentState) })), 0);
      changes.close = () => this.close();
      return changes;
    },
    close() {
      closed = true;
      disconnect();
    },
  };
}
