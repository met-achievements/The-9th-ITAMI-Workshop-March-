import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createWorkshopSession, key } from '../site/pairing-session.js';
import {
  cardInventory,
  prepareUpload,
  releaseCard,
  reserveCard,
  submitDrawing,
} from '../site/upload.js';

test('two stations reserve, switch, expire, and submit cards against competing commits', async (t) => {
  let now = Date.now();
  let head = 'initial';
  let conflicts = 0;
  let loseReply = false;
  const blobs = new Map();
  const trees = new Map([
    ['root', {
      'oekaki-webar/assets/01/drawing.png': 'original',
      'oekaki-webar/drawings/04.png': 'legacy',
      'assets/02/drawing.png': 'unrelated',
    }],
  ]);
  const commits = new Map([[head, { tree: 'root' }]]);
  const hash = (value) => createHash('sha1').update(value).digest('hex');
  const response = (data, status = 200) => new Response(JSON.stringify(data), { status });
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const repository = 'https://api.github.com/repos/met-achievements/The-9th-ITAMI-Workshop-March-';
    assert.ok(url.startsWith(repository + '/'));
    const path = url.slice(repository.length).split('?')[0];
    const body = init.body && JSON.parse(init.body);
    if (path === '/branches/main')
      return response({ commit: { sha: head, commit: { tree: { sha: commits.get(head).tree } } } });
    if (path.startsWith('/git/trees/')) {
      const files = trees.get(path.split('/').pop());
      return response({
        tree: Object.entries(files).map(([path, sha]) => ({ path, sha })),
        truncated: false,
      });
    }
    if (path.startsWith('/git/blobs/'))
      return response({ content: blobs.get(path.split('/').pop()) });
    if (path === '/git/blobs') {
      const sha = hash(body.content);
      blobs.set(sha, body.content);
      return response({ sha }, 201);
    }
    if (path === '/git/trees') {
      const files = { ...trees.get(body.base_tree) };
      for (const file of body.tree) {
        assert.match(file.path, /^oekaki-webar\/(?:reservations\/cards\.json|assets\/\d+\/drawing\.png)$/);
        if (file.content) blobs.set(hash(file.content), btoa(file.content));
        files[file.path] = file.sha || hash(file.content);
      }
      const sha = hash(JSON.stringify(files));
      trees.set(sha, files);
      return response({ sha }, 201);
    }
    if (path === '/git/commits') {
      const sha = hash(init.body);
      commits.set(sha, body);
      return response({ sha }, 201);
    }
    assert.equal(path, '/git/refs/heads/main');
    assert.equal(init.method, 'PATCH');
    assert.equal(body.force, false);
    if (commits.get(body.sha).parents[0] !== head) {
      conflicts++;
      return response({}, 422);
    }
    head = body.sha;
    if (loseReply) {
      loseReply = false;
      throw new TypeError('lost reply after commit');
    }
    return response({ object: { sha: head } });
  });

  const reserve = (owner, id) => reserveCard('key', owner, id);
  const [first, second] = await Promise.all([reserve('A'), reserve('B')]);
  assert.deepEqual([first.slot, second.slot].sort(), ['02', '03']);
  assert.ok(conflicts > 0, 'two stations raced on the same snapshot');
  await assert.rejects(reserve('C', first.slot), /描画中/);
  await assert.rejects(reserve('C', '04'), /使用済み/);
  const drawing = await prepareUpload(new Blob(['same image']));
  await submitDrawing('key', drawing, 'B', second.slot);
  loseReply = true;
  await assert.rejects(submitDrawing('key', drawing, 'A', first.slot), /lost reply/);
  assert.equal(await submitDrawing('key', drawing, 'A', first.slot), first.slot);
  await assert.rejects(reserve('A'), /受付済み/);
  await assert.rejects(submitDrawing('key', drawing, 'C', first.slot), /使用できません/);
  assert.equal((await cardInventory('key')).used.get('01'), 'original');

  const c = await reserve('C', '05');
  now += 31 * 60_000;
  assert.ok((await reserve('C', '05')).expires > c.expires);
  now += 30 * 60_000;
  await assert.rejects(reserve('D', '05'), /描画中/);
  now += 31 * 60_000;
  assert.equal((await reserve('D', '05')).slot, '05');
  await assert.rejects(submitDrawing('key', drawing, 'C', '05'), /使用できません/);
  await reserve('D', '06');
  assert.equal((await reserve('E')).slot, '05');
  await releaseCard('key', 'D');
  assert.equal((await reserve('F')).slot, '06');

  // A reset removes the PNG; the printed card can then be issued to the next visitor.
  const resetFiles = { ...trees.get(commits.get(head).tree) };
  delete resetFiles['oekaki-webar/assets/' + first.slot + '/drawing.png'];
  const resetTree = hash(JSON.stringify(resetFiles));
  trees.set(resetTree, resetFiles);
  commits.set('reset', { tree: resetTree, parents: [head] });
  head = 'reset';
  assert.equal((await cardInventory('key')).used.has(first.slot), false);
  assert.equal((await reserve('next-visitor', first.slot)).slot, first.slot);
  const nextDrawing = await prepareUpload(new Blob(['next visitor drawing']));
  assert.equal(await submitDrawing('key', nextDrawing, 'next-visitor', first.slot), first.slot);
  assert.equal((await cardInventory('key')).used.get(first.slot), nextDrawing.sha);
  await assert.rejects(submitDrawing('key', drawing, 'A', first.slot), /使用できません/);

  await t.test('the PC and phone can change the same reservation before completion', async () => {
    const room = createWorkshopSession({ token: 'key' });
    const writer = key();
    const session = room.session;
    const changes = [];
    room.subscribe((topic, state) => { if (topic === 'phone') changes.push(state.card); });
    const pcNumber = (card) => room.staff(session, 'number', { card });
    const phoneNumber = (card) => room.phone(session, 'number', writer, { card });
    const update = { writer, viewport: { x: 0, y: 0, size: 1 }, started: true };

    assert.equal((await phoneNumber('42')).status, 400);
    assert.equal((await pcNumber('42')).body.card, '42');
    await room.phone(session, 'connect', writer);
    await room.phone(session, 'update', writer, update);
    const { available, card } = (await phoneNumber()).body;
    assert.equal(card, '42');
    assert.ok(available.includes('42'));
    assert.ok(!available.includes('01'));
    assert.ok(!available.includes('06'));
    assert.equal((await phoneNumber('01')).status, 422);
    assert.equal(room.snapshot('monitor').card, '42');
    assert.equal((await phoneNumber('100')).body.card, '100');
    assert.equal(changes.at(-1), '100');
    assert.equal(room.snapshot('monitor').card, '100');
    assert.equal((await cardInventory('key')).cards['42'], undefined);

    const result = await room.phone(session, 'update', writer, {
      ...update, complete: true, image: 'data:image/png;base64,iVBORw0KGgo=',
    });
    assert.equal(result.body.card, '100');
    assert.ok((await cardInventory('key')).used.has('100'));
    assert.equal((await pcNumber('42')).status, 409);
    assert.equal((await phoneNumber('42')).status, 409);
    assert.equal((await room.phone(session, 'finish', key())).status, 403);
    assert.equal((await room.phone(session, 'finish', writer)).status, 204);
    assert.equal(room.snapshot('monitor').connected, false);
    assert.equal(room.snapshot('monitor').phoneEnded, true);
    assert.equal(room.snapshot('monitor').card, '100');
    assert.equal((await room.phone(session, 'connect', writer)).status, 410);
    const restored = createWorkshopSession({ saved: structuredClone(room.checkpoint()) });
    assert.equal(restored.snapshot('monitor').connected, false);
    assert.equal((await restored.phone(session, 'connect', writer)).status, 410);
    assert.equal((await room.staff(session, 'reset')).status, 409);
    assert.equal((await room.staff(session, 'new')).status, 204);
    assert.notEqual(room.session, session);
    assert.equal(room.snapshot('monitor').card, '');
    assert.equal(room.snapshot('monitor').image, '');
  });
});
