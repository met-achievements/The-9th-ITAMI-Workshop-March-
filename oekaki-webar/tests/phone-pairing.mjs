import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { workshopPages } from '../scripts/workshop-pages.mjs';
import { createWorkshopSession, key } from '../site/pairing-session.js';

test('the Pages build exposes the same settings and phone drawing entry points', async () => {
  const [source, monitor] = await Promise.all([
    readFile(new URL('../site/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../scripts/local-workshop/monitor.html', import.meta.url), 'utf8'),
  ]);
  const published = workshopPages(source, monitor, true);
  const local = workshopPages(source, monitor);
  assert.match(published.ordinaryStudio, /id="local-pair-qr"/);
  assert.match(published.ordinaryStudio, /href="\.\/pairing-monitor\.html"/);
  assert.match(published.ordinaryStudio, /wss:\/\/0\.peerjs\.com/);
  assert.match(published.studio, /src="\.\/pairing\/phone\.js"/);
  assert.match(published.monitor, /id="drawing-time-guide"/);
  assert.match(local.studio, /src="\/_local\/phone\.js"/);
  assert.doesNotMatch(local.ordinaryStudio, /0\.peerjs\.com/);
});

test('pairing follows one writer through reconnect, preserves the view and requires staff for completion', async () => {
  const room = createWorkshopSession();
  const writer = key();
  const session = room.session;
  const update = {
    writer,
    viewport: { x: 0.1, y: 0.2, size: 0.6 },
    started: true,
    image: 'data:image/webp;base64,AAAA',
  };
  assert.equal((await room.phone(session, 'connect', writer)).status, 200);
  assert.equal((await room.phone(session, 'connect', key())).status, 409);
  assert.equal((await room.phone(session, 'update', writer, update)).status, 204);
  assert.equal(room.snapshot('pairing').connected, true);
  assert.equal(room.snapshot('monitor').started, true);

  const resumed = createWorkshopSession({ saved: structuredClone(room.checkpoint()) });
  const { body } = await resumed.phone(session, 'connect', writer);
  assert.deepEqual(body.viewport, update.viewport);
  assert.equal(body.image, update.image);
  assert.equal((await resumed.phone(session, 'connect', key())).status, 409);
  assert.equal((await resumed.phone(session, 'update', writer, {
    ...update, complete: true, image: 'data:image/png;base64,iVBORw0KGgo=',
  })).status, 422);
  assert.equal(resumed.snapshot('monitor').complete, false);
});
