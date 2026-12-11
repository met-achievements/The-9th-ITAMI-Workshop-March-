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
  assert.match(published.ordinaryStudio, /data-open-phone aria-haspopup="dialog"/);
  assert.match(published.ordinaryStudio, /data-monitor-url="\.\/pairing-monitor\.html\?v=\d+"/);
  for (const page of [published.monitor, local.monitor]) {
    assert.match(page, /id="join"/);
    assert.match(page, /id="reset-pairing"/);
    assert.match(page, /id="next-drawing"/);
  }
  assert.match(published.ordinaryStudio, /wss:\/\/0\.peerjs\.com/);
  assert.match(published.studio, /src="\.\/pairing\/phone\.js\?v=\d+"/);
  assert.match(published.monitor, /id="drawing-time-guide"/);
  for (const view of [published.ordinaryStudio, published.studio, published.monitor, local.monitor]) {
    assert.equal([...view.matchAll(/id="card-picker"/g)].length, 1);
  }
  assert.match(local.studio, /src="\/_local\/phone\.js\?v=\d+"/);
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
  assert.equal(room.snapshot('pairing').connected, true);
  assert.equal((await room.phone(session, 'connect', key())).status, 409);
  assert.equal((await room.phone(session, 'update', writer, update)).status, 204);
  assert.equal(room.snapshot('pairing').connected, true);
  assert.equal(room.snapshot('monitor').started, true);
  room.disconnect(session, key());
  assert.equal(room.snapshot('pairing').connected, true);
  room.disconnect(session, writer);
  assert.equal(room.snapshot('pairing').claimed, true);
  assert.equal(room.snapshot('pairing').connected, false);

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

test('staff can reissue the QR repeatedly while preserving the drawing', async () => {
  const room = createWorkshopSession();
  const session = room.session;
  let writer = key();
  const image = 'data:image/webp;base64,AAAA';
  const viewport = { x: 0.1, y: 0.1, size: 0.7 };
  await room.phone(session, 'connect', writer);
  await room.phone(session, 'update', writer, { writer, image, viewport, started: true });

  for (let attempt = 0; attempt < 3; attempt++) {
    const nextWriter = key();
    assert.equal((await room.staff(session, 'new')).status, 409);
    assert.equal((await room.staff(session, 'reset')).status, 204);
    assert.deepEqual(room.snapshot('pairing'), { session, connected: false, complete: false, claimed: false });
    assert.equal((await room.phone(session, 'update', writer, { writer, image, viewport })).status, 409);
    const result = await room.phone(session, 'connect', nextWriter);
    assert.equal(result.status, 200);
    assert.equal(result.body.image, image);
    assert.deepEqual(result.body.viewport, viewport);
    assert.ok(result.body.startedAt);
    writer = nextWriter;
  }
});

test('PC operations are delivered once and require a phone acknowledgement', async () => {
  const room = createWorkshopSession();
  const writer = key();
  const session = room.session;
  const input = {
    writer, viewport: { x: 0, y: 0, size: 1 },
    tools: { color: '#342d2d', width: 17, templates: 1, moving: false, ink: true },
  };
  assert.equal((await room.staff(session, 'control', { action: 'width', value: 28 })).status, 409);
  await room.phone(session, 'connect', writer);
  await room.phone(session, 'update', writer, input);
  assert.equal((await room.staff(session, 'control', { action: 'width', value: 200 })).status, 400);
  assert.equal((await room.staff(session, 'control', { action: 'width', value: 28 })).status, 204);
  const command = room.snapshot('phone').control;
  assert.equal(command.action, 'width');
  assert.equal((await room.staff(session, 'control', { action: 'complete' })).status, 423);
  await room.phone(session, 'update', writer, { ...input, controlResult: { id: key() } });
  assert.equal(room.snapshot('phone').control.id, command.id);
  await room.phone(session, 'update', writer, {
    ...input, tools: { ...input.tools, width: 28 }, controlResult: { id: command.id },
  });
  assert.equal(room.snapshot('phone').control, null);
  assert.equal(room.snapshot('monitor').tools.width, 28);
});
