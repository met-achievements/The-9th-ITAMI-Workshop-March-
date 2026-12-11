export function workshopPages(studioPage, monitorPage, published = false) {
  const assetPath = published ? './pairing/' : '/_local/';
  const timerParts = studioPage.match(/<div id="drawing-time-(?:guide|note)"[^>]*>[\s\S]*?<\/div>/g);
  if (timerParts?.length !== 2) throw new Error('お絵描き時間の目安を読み込めませんでした。');
  const cardPicker = studioPage.match(/<dialog id="card-picker"[\s\S]*?<\/dialog>/)?.[0];
  if (!cardPicker) throw new Error('作品番号の選択画面を読み込めませんでした。');
  const monitor = monitorPage
    .replace('{{drawingTimeGuide}}', () => timerParts.join('\n'))
    .replace('</body>', () => cardPicker + '\n  </body>');
  const ordinaryStudio = (published ? studioPage.replace("https://api.github.com;", "https://api.github.com https://0.peerjs.com wss://0.peerjs.com;") : studioPage)
    .replace('</head>', `  <link rel="stylesheet" href="${assetPath}mode-entry.css">
      <script type="module" src="${assetPath}mode-entry.js?v=3"></script>
    </head>`)
    .replace('<h2>店頭端末の設定</h2>', `<h2>店頭端末の設定</h2>
          <section class="local-mode-entry" aria-labelledby="local-pair-heading">
            <h3 id="local-pair-heading">スマホで描く</h3>
            <img id="local-pair-qr" alt="スマホでお絵かき画面を開くQR" width="166" height="166" hidden>
            <p id="local-pair-status" class="small" role="status">接続用QRを表示しています…</p>
            <a id="open-paired-monitor" href="${published ? './pairing-monitor.html?v=3' : '/monitor'}" hidden>モニター画面を開く</a>
          </section>`)
    .replace('</body>', `  <dialog id="local-pc-monitor" aria-label="スマホ接続モニター">
        <iframe title="絵の全体を見るモニター画面"></iframe>
      </dialog>
    </body>`);
  const studio = studioPage
    .replace('width=device-width,initial-scale=1', 'width=device-width,initial-scale=1,viewport-fit=cover')
    .replace('data-phase="start"', 'data-phase="studio" data-local-phone')
    .replace(/<a class="brand" href="\.\/">(.*?)<\/a>/, '<span class="brand">$1</span>')
    .replace("connect-src 'self' https://api.github.com", published ? "connect-src 'self' https://0.peerjs.com wss://0.peerjs.com" : "connect-src 'self'; frame-src 'self'")
    .replace('</head>', `  <link rel="stylesheet" href="${assetPath}phone.css?v=4">\n  </head>`)
    .replace(/<script src="studio\.js[^"]*" type="module"><\/script>/,
      `<script src="${assetPath}phone.js?v=3" type="module"></script>`);
  return { ordinaryStudio, studio, monitor };
}
