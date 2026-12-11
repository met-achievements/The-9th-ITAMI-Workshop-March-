import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import qrcode from './vendor/qrcode.mjs';
import { cardInventory, prepareUpload, reserveCard, slotIds, submitDrawing, workshopFolder } from '../site/upload.js';
import { saveEventRounds } from '../site/event-ranking.js';

const site = fileURLToPath(new URL('../site/', import.meta.url));
const local = fileURLToPath(new URL('./local-workshop/', import.meta.url));
const published = 'https://met-achievements.github.io/The-9th-ITAMI-Workshop-March-/oekaki-webar';
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.patt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};
const publishedViewers = new Set(['/vendor/model-viewer.js', '/vendor/aframe.js', '/vendor/zxing-reader.js', '/vendor/zxing_reader.wasm']);
const limit = 4 * 1024 * 1024 + 4096;
const key = () => randomBytes(16).toString('hex');
const fullView = { x: 0, y: 0, size: 1 };
const pngPrefix = 'data:image/png;base64,';
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function newDrawing() {
  return {
    id: key(), writer: null, listeners: new Set(), phones: new Set(), working: false, reservationTask: null, sourceSha: '',
    state: {
      image: '', viewport: fullView, connected: false, complete: false, started: false, startedAt: null,
      card: '', registration: '', drawingFile: '', importVersion: 0, recovered: false,
      numberStatus: '', numberError: '',
    },
  };
}
let drawing = newDrawing();
if (process.env.OEKAKI_RESUME_FILE) {
  const saved = JSON.parse(await readFile(process.env.OEKAKI_RESUME_FILE, 'utf8'));
  if (!/^[a-f\d]{32}$/.test(saved.id) || !saved.state?.viewport || typeof saved.state.image !== 'string') {
    throw new Error('ローカルのおえかきを復元できません。');
  }
  drawing.id = saved.id;
  drawing.state = { ...drawing.state, ...saved.state, connected: saved.state.complete === true };
  if (drawing.state.numberStatus === 'pending') drawing.state.numberStatus = '';
  if (drawing.state.registration === 'restore') drawing.sourceSha = saved.sourceSha || '';
}
const monitorKey = key();
let staffToken = '';
const pairingListeners = new Set();
const rankingSessions = new Map();
const interfaces = Object.entries(networkInterfaces())
  .flatMap(([name, addresses]) => (addresses ?? []).filter(({ family, internal, address }) =>
    family === 'IPv4' && !internal && !address.startsWith('169.254.')).map(({ address }) => ({ name, address })));
const defaultHost = interfaces.find(({ name }) => /wi-?fi|wlan|wireless/i.test(name))?.address ?? interfaces[0]?.address;
const host = process.argv[2] ?? defaultHost ?? '127.0.0.1';
const port = Number(process.argv[3] ?? 8787);
if (!/^[\w.-]+$/.test(host) || !Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('使い方: node scripts/local-workshop.mjs [PCのIPv4アドレス] [ポート]');
}
let phoneOrigin;

const studioPage = await readFile(path.join(site, 'index.html'), 'utf8');
const timerParts = studioPage.match(/<div id="drawing-time-(?:guide|note)"[^>]*>[\s\S]*?<\/div>/g);
if (timerParts?.length !== 2) throw new Error('お絵描き時間の目安を読み込めませんでした。');
const monitor = (await readFile(path.join(local, 'monitor.html'), 'utf8'))
  .replace('{{drawingTimeGuide}}', () => timerParts.join('\n'));
const ordinaryStudio = studioPage
  .replace('</head>', `  <link rel="stylesheet" href="/_local/mode-entry.css">
    <script type="module" src="/_local/mode-entry.js"></script>
  </head>`)
  .replace('<h2>店頭端末の設定</h2>', `<h2>店頭端末の設定</h2>
        <section class="local-mode-entry" aria-labelledby="local-pair-heading">
          <h3 id="local-pair-heading">スマホで描く</h3>
          <img id="local-pair-qr" alt="スマホでお絵かき画面を開くQR" width="166" height="166" hidden>
          <p id="local-pair-status" class="small" role="status">接続用QRを表示しています…</p>
          <a id="open-paired-monitor" href="/monitor" hidden>モニター画面を開く</a>
        </section>`)
  .replace('</body>', `  <dialog id="local-pc-monitor" aria-label="スマホ接続モニター">
      <iframe title="絵の全体を見るモニター画面"></iframe>
    </dialog>
  </body>`);
const studio = studioPage
  .replace('data-phase="start"', 'data-phase="studio" data-local-phone')
  .replace(/<a class="brand" href="\.\/">(.*?)<\/a>/, '<span class="brand">$1</span>')
  .replace("connect-src 'self' https://api.github.com", "connect-src 'self'; frame-src 'self'")
  .replace('</head>', '  <link rel="stylesheet" href="/_local/phone.css">\n  </head>')
  .replace(/<script src="studio\.js[^"]*" type="module"><\/script>/,
    '<script src="/_local/phone.js" type="module"></script>');
const game = (await readFile(path.join(site, 'christmas-game/index.html'), 'utf8'))
  .replace('立体化が終わるまでは再挑戦できます。', '何回でも再挑戦できます。')
  .replace('</head>', '  <link rel="stylesheet" href="/_local/local-game.css">\n</head>');

function respond(response, status, body = '', type = 'text/plain; charset=utf-8') {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}

async function publicWork(requestRoute, response, search) {
  try {
    const source = await fetch(published + requestRoute + search, { signal: AbortSignal.timeout(10000) });
    if (!source.ok) return respond(response, source.status);
    return respond(response, 200, Buffer.from(await source.arrayBuffer()), types[path.extname(requestRoute)]);
  } catch {
    return respond(response, 502, '公開されている作品を取得できませんでした。');
  }
}

function sendState(listener, state) {
  if (listener.writableLength > limit * 2) listener.destroy();
  else listener.write(`data: ${JSON.stringify(state)}\n\n`);
}

function subscribe(response, listeners, state) {
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  listeners.add(response);
  response.on('close', () => listeners.delete(response));
  sendState(response, state);
}

function pairingState() {
  const { id: session, state: { connected, complete } } = drawing;
  return { session, connected, complete };
}

function notifyPairing() {
  const state = pairingState();
  for (const listener of pairingListeners) sendState(listener, state);
}

function phoneState(session) {
  const { card, registration, importVersion, numberStatus } = session.state;
  return { card, registration, importVersion, numberStatus, staffReady: Boolean(staffToken) };
}

function updateState(session, changes, phoneUpdate) {
  const pairingChanged = (changes.connected !== undefined && changes.connected !== session.state.connected)
    || (changes.complete !== undefined && changes.complete !== session.state.complete);
  Object.assign(session.state, changes);
  for (const listener of session.listeners) sendState(listener, changes);
  if (pairingChanged) notifyPairing();
  if (phoneUpdate) {
    for (const listener of session.phones) sendState(listener, { ...phoneState(session), ...phoneUpdate });
  }
}

async function readJson(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw Object.assign(new Error('画像が大きすぎます。'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks)); }
  catch { throw Object.assign(new Error('送信内容を読み取れませんでした。'), { status: 400 }); }
}

function allowRanking(session) {
  const { complete, card, registration } = session.state;
  if (!complete || !session.writer || !slotIds.includes(card) || !['registered', 'restore'].includes(registration)) return;
  const now = Date.now();
  for (const [id, access] of rankingSessions) {
    if (access.expires <= now) rankingSessions.delete(id);
  }
  if (!rankingSessions.has(session.id)) {
    rankingSessions.set(session.id, { card, writer: session.writer, expires: now + 86400000 });
  }
}

async function syncRanking(request, response, sessionId) {
  const access = rankingSessions.get(sessionId);
  if (!access || access.expires <= Date.now() || request.headers['x-drawing-writer'] !== access.writer) {
    return respond(response, 403, 'この作品の会場ランキングを開けません。');
  }
  if (!staffToken) return respond(response, 422, 'スタッフにPCの受付設定を確認してもらってください。');
  const rounds = await readJson(request);
  if (!Array.isArray(rounds) || rounds.some((round) => round?.card !== access.card)) {
    return respond(response, 400, 'ゲームの記録を確認してください。');
  }
  try {
    const ledger = await saveEventRounds(staffToken, rounds);
    return respond(response, 200, JSON.stringify(ledger), types['.json']);
  } catch (error) {
    return respond(response, 422, error.message || '会場の順位を更新できません。');
  }
}

function pngBytes(image) {
  if (typeof image !== 'string' || !image.startsWith(pngPrefix)) return null;
  const bytes = Buffer.from(image.slice(pngPrefix.length), 'base64');
  return bytes.subarray(0, 8).equals(pngSignature) ? bytes : null;
}

function reserveNumber(session, retry = false) {
  if (session.reservationTask) return session.reservationTask;
  const { card, complete, started, numberStatus } = session.state;
  if (!staffToken || !started || card || complete || session.working || (!retry && numberStatus === 'error')) return null;
  session.working = true;
  updateState(session, { numberStatus: 'pending', numberError: '' }, {});
  session.reservationTask = reserveCard(staffToken, session.id)
    .then(({ slot }) => updateState(session, { card: slot, registration: 'reserve', numberStatus: '' }, {}))
    .catch((error) => updateState(session, {
      numberStatus: 'error', numberError: error.message || 'GitHubで作品番号を確保できませんでした。',
    }, {}))
    .finally(() => {
      session.working = false;
      session.reservationTask = null;
    });
  return session.reservationTask;
}

async function registerCard(request, response, session) {
  const input = await readJson(request);
  if (drawing !== session) return respond(response, 409, '次のおえかきを始めてください。');
  if (session.working) return respond(response, 423, '受付の処理中です。少し待ってください。');
  const mode = input?.mode;
  const card = input?.card;
  const token = typeof input?.token === 'string' ? input.token.trim() || staffToken : '';
  if (!['configure', 'restore'].includes(mode) || (mode === 'restore' && !slotIds.includes(card)))
    return respond(response, 400, '復元する作品番号を入力してください。');
  if (mode === 'restore' && session.state.complete) return respond(response, 409, '次のおえかきを始めてください。');
  if ((token || mode === 'configure') && !/^[\w-]{1,512}$/.test(token))
    return respond(response, 400, 'GitHubの受付用トークンを入力してください。');
  if (mode === 'restore' && session.state.card && (session.state.card !== card || session.state.registration !== mode)) {
    return respond(response, 409, 'この接続の作品番号は' + session.state.card + '番に決まっています。');
  }
  session.working = true;
  try {
    const inventory = await cardInventory(token);
    if (mode === 'restore') {
      const sha = inventory.used.get(card);
      if (!sha) return respond(response, 422, card + '番には、登録済みの絵がありません。');
      session.sourceSha = sha;
      updateState(session, {
        card, registration: mode, drawingFile: inventory.drawingFiles.get(card), numberStatus: '', numberError: '',
      }, {});
    } else {
      staffToken = token;
      updateState(session, { staffReady: true }, {});
    }
  } catch (error) {
    return respond(response, 422, error.message || 'GitHubの受付を確認できませんでした。');
  } finally {
    session.working = false;
  }
  if (mode === 'configure') reserveNumber(session, true);
  return respond(response, 204);
}

async function importDrawing(request, response, session) {
  const input = await readJson(request);
  if (drawing !== session || session.state.complete) return respond(response, 409, '次のおえかきを始めてください。');
  if (session.working) return respond(response, 423, '受付の処理中です。少し待ってください。');
  if (session.state.registration !== 'restore') return respond(response, 409, 'PNGを復元する元の作品番号を選んでください。');
  if (input?.card !== session.state.card) return respond(response, 409, '作品番号を確認してから、もう一度PNGを選んでください。');
  const bytes = pngBytes(input.image);
  if (!bytes) return respond(response, 400, 'PNG画像を選んでください。');
  const sha = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  if (sha !== session.sourceSha) {
    return respond(response, 422, session.state.card + '番のGitHubからダウンロードした元のPNGを選んでください。');
  }
  const importVersion = session.state.importVersion + 1;
  updateState(session, { image: input.image, importVersion, recovered: true }, { image: input.image });
  return respond(response, 204);
}

async function receiveUpdate(request, response, session) {
  const update = await readJson(request);
  if (drawing !== session) return respond(response, 410);
  if (!update || !/^[a-f\d]{32}$/.test(update.writer)) return respond(response, 400);
  if (session.writer !== update.writer) return respond(response, 409);
  if (session.state.complete) return respond(response, update.complete === true ? 200 : 409,
    update.complete === true ? JSON.stringify(phoneState(session)) : '', 'application/json');
  if ((update.importVersion ?? 0) !== session.state.importVersion) return respond(response, 412);

  const { viewport, image, complete } = update;
  if (!viewport || ![viewport.x, viewport.y, viewport.size].every(Number.isFinite) ||
      viewport.x < 0 || viewport.y < 0 || viewport.size < 0.19 || viewport.size > 1 ||
      viewport.x + viewport.size > 1.001 || viewport.y + viewport.size > 1.001) return respond(response, 400);
  if (image !== undefined && (typeof image !== 'string' || !/^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+=*$/.test(image))) {
    return respond(response, 400);
  }
  if (session.state.startedAt === null && update.started === true) {
    updateState(session, { started: true, startedAt: Date.now() });
  }
  if (complete === true) {
    const bytes = pngBytes(image);
    if (!bytes) return respond(response, 400, '完成した絵をPNGにできませんでした。');
    if (!staffToken && session.state.registration !== 'restore') {
      return respond(response, 422, '作品番号の受付にはスタッフ設定が必要です。絵は残っています。');
    }
    if (!session.state.card) {
      if (!session.state.started) updateState(session, { started: true, startedAt: Date.now() });
      const reservation = reserveNumber(session, true);
      if (reservation) await reservation;
      if (!session.state.card && !session.working) {
        return respond(response, 422, session.state.numberError || 'GitHubで作品番号を確保できませんでした。');
      }
    }
    if (session.working) return respond(response, 423, '作品番号を確認しています。少し待ってから完成を押してください。');
    if (session.state.registration === 'restore' && !session.state.recovered) {
      return respond(response, 422, session.state.card + '番の元のPNGをPCの「スタッフ用」から読み込んでください。');
    }
    if (session.state.registration === 'reserve') {
      session.working = true;
      try {
        if (!staffToken) throw new Error('PCの「スタッフ用」で、同じ番号のトークン設定をしてください。');
        const upload = await prepareUpload(new Blob([bytes], { type: 'image/png' }));
        const card = await submitDrawing(staffToken, upload, session.id, session.state.card);
        if (card !== session.state.card) throw new Error('作品番号を確認できませんでした。');
        session.state.registration = 'registered';
        session.state.drawingFile = workshopFolder + 'assets/' + card + '/drawing.png';
      } catch (error) {
        return respond(response, 422, error.message || 'GitHubに絵を保存できませんでした。');
      } finally {
        session.working = false;
      }
    }
  }
  const changes = { viewport, connected: true, complete: complete === true };
  if (image !== undefined) changes.image = image;
  if (complete === true) {
    changes.registration = session.state.registration;
    changes.drawingFile = session.state.drawingFile;
  }
  updateState(session, changes);
  if (complete === true) allowRanking(session);
  else reserveNumber(session);
  return complete === true ? respond(response, 200, JSON.stringify(phoneState(session)), 'application/json')
    : respond(response, 204);
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const route = url.pathname;
    const active = url.searchParams.get('session') === drawing.id;
    const isPc = request.socket.remoteAddress === '127.0.0.1';
    if (request.method === 'POST') {
      if (request.headers.origin !== `http://${request.headers.host}`) return respond(response, 403);
      if (route === '/_local/ranking') return await syncRanking(request, response, url.searchParams.get('session'));
      if (route === '/_local/state' && active) return await receiveUpdate(request, response, drawing);
      if (!isPc || request.headers['x-monitor-key'] !== monitorKey) return respond(response, active ? 403 : 410);
      if (!active) return respond(response, 410);
      if (route === '/_local/register') return await registerCard(request, response, drawing);
      if (route === '/_local/import') return await importDrawing(request, response, drawing);
      if (route !== '/_local/new') return respond(response, 404);
      if (drawing.working) return respond(response, 423, '受付の処理中です。少し待ってください。');
      if (drawing.state.complete) {
        for (const listener of [...drawing.listeners, ...drawing.phones]) listener.end();
        drawing = newDrawing();
        notifyPairing();
      } else {
        drawing.writer = null;
        updateState(drawing, { connected: false });
      }
      return respond(response, 204);
    }
    if (request.method !== 'GET') return respond(response, 405);
    if (route === '/_local/state') {
      if (!active) return respond(response, 410);
      const writer = request.headers['x-drawing-writer'];
      if (!/^[a-f\d]{32}$/.test(writer)) return respond(response, 400);
      if (drawing.writer && drawing.writer !== writer) return respond(response, 409);
      drawing.writer = writer;
      if (drawing.state.complete) allowRanking(drawing);
      return respond(response, 200, JSON.stringify({ ...drawing.state, ...phoneState(drawing) }), 'application/json');
    }
    const phone = `${phoneOrigin}/draw?session=${drawing.id}`;
    if (route === '/' || route === '/index.html') {
      return respond(response, 200, isPc ? ordinaryStudio : studioPage, types['.html']);
    }
    if (route === '/monitor') return isPc ? respond(response, 200, monitor
      .replaceAll('{{session}}', drawing.id).replace('{{phone}}', phone).replace('{{monitorKey}}', monitorKey)
      .replace('{{hasToken}}', String(Boolean(staffToken))), types['.html'])
      : respond(response, 403, 'スマホではノートPCのQRを読み取ってください。');
    if (route === '/draw') return /^[a-f\d]{32}$/.test(url.searchParams.get('session')) ? respond(response, 200, studio, types['.html'])
      : respond(response, 410, 'ノートPCの新しいQRを読み取ってください。');
    if (route === '/_local/pairing') return isPc ? subscribe(response, pairingListeners, pairingState()) : respond(response, 403);
    if ((route === '/_local/qr' || route === '/_local/events') && !active) return respond(response, 410);
    if (route === '/_local/qr') {
      const qr = qrcode(0, 'M');
      qr.addData(phone);
      qr.make();
      return respond(response, 200, qr.createSvgTag(5, 20), types['.svg']);
    }
    if (route === '/_local/events') {
      const controls = url.searchParams.has('controls');
      if (!isPc && !controls) return respond(response, 403);
      const listeners = controls ? drawing.phones : drawing.listeners;
      const state = controls ? { ...phoneState(drawing), image: drawing.state.image } : drawing.state;
      return subscribe(response, listeners, state);
    }
    if (route === '/christmas-game/' && url.searchParams.has('local')) return respond(response, 200, game, types['.html']);
    if (route === '/catalog.json' || publishedViewers.has(route) ||
        /^\/assets\/(?:0[1-9]|[1-9]\d|100)\/(?:drawing\.png|marker\.(?:svg|png)|pattern\.patt|\d{2,3}\.glb)$/.test(route)) {
      return await publicWork(route, response, url.search);
    }
    const base = route.startsWith('/_local/') ? local : site;
    const tail = base === local ? route.slice('/_local/'.length) : route.slice(1);
    const file = path.resolve(base, decodeURIComponent(tail) + (route.endsWith('/') ? 'index.html' : ''));
    const type = types[path.extname(file)];
    if (!type || !file.startsWith(path.resolve(base) + path.sep)) return respond(response, 404);
    const content = await readFile(file).catch(() => null);
    return content ? respond(response, 200, content, type) : respond(response, 404);
  } catch (error) {
    if (response.headersSent) response.destroy();
    else if ([400, 413].includes(error.status)) respond(response, error.status, error.message);
    else respond(response, error instanceof URIError ? 400 : 500);
  }
});

server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
server.listen(port, '0.0.0.0', () => {
  const activePort = server.address().port;
  phoneOrigin = `http://${host}:${activePort}`;
  console.log(`ノートPC: http://localhost:${activePort}/\niPadで直接描く: ${phoneOrigin}/\nスマホ接続: ノートPCの端末設定からQRを読み取る`);
});
