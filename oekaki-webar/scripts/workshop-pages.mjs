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
    .replace('</head>', `  <link rel="stylesheet" href="${assetPath}mode-entry.css?v=2">
      <script type="module" src="${assetPath}mode-entry.js?v=10"></script>
    </head>`)
    .replace('<button type="button" id="start-workshop" class="primary">スタート</button>', `<div class="welcome-actions">
          <button type="button" id="start-workshop" class="primary">スタート</button>
          <button type="button" data-open-phone aria-haspopup="dialog">スマホで描く</button>
        </div>
        <p id="open-phone-status" class="small" role="status" hidden></p>`)
    .replace('<h2>店頭端末の設定</h2>', `<h2>店頭端末の設定</h2>
        <button type="button" data-open-phone aria-haspopup="dialog">スマホで描く</button>
        <p id="setup-phone-status" class="small" role="status" hidden></p>`)
    .replace('</body>', `  <dialog id="local-pc-monitor" aria-label="スマホ接続モニター"
          data-monitor-url="${published ? './pairing-monitor.html?v=8' : '/monitor'}">
        <iframe title="絵の全体を見るモニター画面"></iframe>
      </dialog>
    </body>`);
  const studio = studioPage
    .replace('width=device-width,initial-scale=1', 'width=device-width,initial-scale=1,viewport-fit=cover')
    .replace('data-phase="start"', 'data-phase="studio" data-local-phone')
    .replace(/<a class="brand" href="\.\/">(.*?)<\/a>/, '<span class="brand">$1</span>')
    .replace("connect-src 'self' https://api.github.com", published ? "connect-src 'self' https://0.peerjs.com wss://0.peerjs.com" : "connect-src 'self'; frame-src 'self'")
    .replace('</head>', `  <link rel="stylesheet" href="${assetPath}phone.css?v=10">\n  </head>`)
    .replace(/<script src="studio\.js[^"]*" type="module"><\/script>/,
      `<script src="${assetPath}phone.js?v=11" type="module"></script>`);
  return { ordinaryStudio, studio, monitor };
}
