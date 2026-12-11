import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { workshopPages } from './workshop-pages.mjs';

const [output, peerBundle, peerLicense] = process.argv.slice(2);
if (!output || !peerBundle || !peerLicense) throw new Error('配信先、PeerJSのファイル、ライセンスを指定してください。');
const local = new URL('./local-workshop/', import.meta.url);
const index = join(output, 'index.html');
const { ordinaryStudio, studio, monitor } = workshopPages(
  await readFile(index, 'utf8'), await readFile(new URL('monitor.html', local), 'utf8'), true);
const publishedMonitor = monitor
  .replace(/ data-session="[^"]+" data-monitor-key="[^"]+" data-has-token="[^"]+"/, ' data-published-monitor')
  .replaceAll('="/_local/', '="./pairing/')
  .replaceAll('="/', '="./')
  .replace(' src="./pairing/qr?session={{session}}"', '')
  .replace(' href="{{phone}}"', '');
await Promise.all([
  mkdir(join(output, 'pairing'), { recursive: true }),
  mkdir(join(output, 'vendor'), { recursive: true }),
]);
await Promise.all([
  writeFile(index, ordinaryStudio),
  writeFile(join(output, 'pairing-draw.html'), studio),
  writeFile(join(output, 'pairing-monitor.html'), publishedMonitor),
  ...['mode-entry', 'monitor', 'phone'].flatMap((name) => ['js', 'css'].map((extension) => {
    const file = name + '.' + extension;
    return copyFile(new URL(file, local), join(output, 'pairing', file));
  })),
  copyFile(new URL('./vendor/qrcode.mjs', import.meta.url), join(output, 'vendor', 'workshop-qrcode.mjs')),
  copyFile(new URL('./vendor/LICENSE-qrcode.txt', import.meta.url), join(output, 'vendor', 'workshop-qrcode.LICENSE.txt')),
  copyFile(peerBundle, join(output, 'vendor', 'peerjs.min.js')),
  copyFile(peerLicense, join(output, 'vendor', 'peerjs.LICENSE.txt')),
]);
