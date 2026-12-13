import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import qrcode from './vendor/qrcode.mjs';
import { workshopPages } from './workshop-pages.mjs';
import { createWorkshopSession, key, messageLimit as limit } from '../site/pairing-session.js';

const site = fileURLToPath(new URL('../site/', import.meta.url));
const local = fileURLToPath(new URL('./local-workshop/', import.meta.url));
const published = 'https://met-achievements.github.io/The-9th-ITAMI-Workshop-March-/oekaki-webar';
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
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
const saved = process.env.OEKAKI_RESUME_FILE ? JSON.parse(await readFile(process.env.OEKAKI_RESUME_FILE, 'utf8')) : undefined;
const room = createWorkshopSession({ saved });
const monitorKey = key();
let invite = key();
let phoneStream;
const listeners = { monitor: new Set(), phone: new Set() };
room.subscribe((topic, data) => {
  if (topic === 'finished') {
    phoneStream = undefined;
    for (const response of listeners.phone) response.end();
    return;
  }
  if (topic === 'new' || topic === 'reset') {
    invite = key();
    phoneStream = undefined;
    for (const response of listeners.phone) response.end();
    if (topic === 'new') for (const response of listeners.monitor) response.end();
    return;
  }
  for (const response of listeners[topic === 'pairing' ? 'monitor' : topic] ?? []) sendState(response, data);
});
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
const { ordinaryStudio, studio, monitor } = workshopPages(studioPage, await readFile(path.join(local, 'monitor.html'), 'utf8'));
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

function reply(response, result) {
  const { status, body } = result;
  if (typeof body === 'string') return respond(response, status, body);
  return respond(response, status, JSON.stringify(body), types['.json']);
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const route = url.pathname;
    const session = url.searchParams.get('session');
    const active = session === room.session;
    const invited = active && url.searchParams.get('invite') === invite;
    const isPc = request.socket.remoteAddress === '127.0.0.1';
    if (request.method === 'POST') {
      if (request.headers.origin !== 'http://' + request.headers.host) return respond(response, 403);
      const writer = request.headers['x-drawing-writer'];
      if (route === '/_local/ranking') return reply(response, await room.phone(session, 'ranking', writer, await readJson(request)));
      if (route === '/_local/finish') return reply(response, await room.phone(session, 'finish', writer));
      if (route === '/_local/number' && writer) return invited
        ? reply(response, await room.phone(session, 'number', writer, await readJson(request))) : respond(response, 410);
      if (route === '/_local/state') {
        if (!invited) return respond(response, 410);
        const update = await readJson(request);
        return reply(response, await room.phone(session, 'update', update?.writer, update));
      }
      if (!isPc || request.headers['x-monitor-key'] !== monitorKey) return respond(response, active ? 403 : 410);
      if (!active) return respond(response, 410);
      const action = route.slice('/_local/'.length);
      if (!route.startsWith('/_local/') || !['new', 'reset', 'register', 'import', 'control', 'number', 'ranking-access'].includes(action)) return respond(response, 404);
      const body = ['new', 'reset', 'ranking-access'].includes(action) ? undefined : await readJson(request);
      return reply(response, await room.staff(session, action, body));
    }
    if (request.method !== 'GET') return respond(response, 405);
    if (route === '/_local/state') return invited
      ? reply(response, await room.phone(session, 'connect', request.headers['x-drawing-writer'])) : respond(response, 410);
    const phone = `${phoneOrigin}/draw?session=${room.session}&invite=${invite}`;
    if (route === '/' || route === '/index.html') {
      return respond(response, 200, isPc ? ordinaryStudio : studioPage, types['.html']);
    }
    if (route === '/monitor') return isPc ? respond(response, 200, monitor
      .replaceAll('{{session}}', room.session).replaceAll('{{invite}}', invite).replace('{{phone}}', phone).replace('{{monitorKey}}', monitorKey)
      .replace('{{hasToken}}', String(room.hasToken)), types['.html'])
      : respond(response, 403, 'スマホではノートPCのQRを読み取ってください。');
    if (route === '/draw') return invited ? respond(response, 200, studio, types['.html'])
      : respond(response, 410, 'PCの「接続用QRを作り直す」から、新しいQRを読み取ってください。');
    if ((route === '/_local/qr' || route === '/_local/events') && !active) return respond(response, 410);
    if (route === '/_local/qr') {
      if (!isPc || !invited) return respond(response, 410);
      const qr = qrcode(0, 'M');
      qr.addData(phone);
      qr.make();
      return respond(response, 200, qr.createSvgTag(5, 20), types['.svg']);
    }
    if (route === '/_local/events') {
      const controls = url.searchParams.has('controls');
      if (!controls) return isPc
        ? subscribe(response, listeners.monitor, { ...room.snapshot('monitor'), ...room.snapshot('pairing') })
        : respond(response, 403);
      const writer = url.searchParams.get('writer');
      if (!invited || !room.isWriter(session, writer)) return respond(response, 410);
      const previous = phoneStream;
      phoneStream = response;
      previous?.end();
      response.on('close', () => {
        if (phoneStream !== response) return;
        phoneStream = undefined;
        room.disconnect(session, writer);
      });
      return subscribe(response, listeners.phone, room.snapshot('phone'));
    }
    if (route === '/christmas-game/' && url.searchParams.has('local')) return respond(response, 200, game, types['.html']);
    if (route === '/vendor/workshop-qrcode.mjs') return respond(response, 200, await readFile(new URL('./vendor/qrcode.mjs', import.meta.url)), types['.mjs']);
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
  console.log(`ノートPC: http://localhost:${activePort}/\niPadで直接描く: ${phoneOrigin}/\nスマホ接続: ノートPCの「スマホで描く」からQRを読み取る`);
});
