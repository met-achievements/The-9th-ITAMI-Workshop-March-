"use strict";

// Shared by the workshop, timed event and standalone game.
const createGameGuide = (() => {
  // Draw with the same cutout and decoration artwork as the board.
  function line(ctx, points, color, width = 3, dash = []) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.stroke();
    ctx.restore();
  }

  function sparkle(ctx, x, y, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    shape(ctx, [[0,-1],[.27,-.25],[1,0],[.27,.25],[0,1],[-.27,.25],[-1,0],[-.27,-.25]], "#ed9522");
    ctx.restore();
  }

  function drawGrowth(ctx) {
    circle(ctx, 235, 78, 61, "#fffdf4");
    paintPiece(ctx, 0, 40, 78, 29, { angle: -.17 });
    paintPiece(ctx, 0, 117, 78, 29, { angle: .16 });
    line(ctx, [[72,78],[86,78]], "#193a83", 4);
    line(ctx, [[79,71],[79,85]], "#193a83", 4);
    line(ctx, [[151,78],[175,78]], "#193a83", 4);
    line(ctx, [[167,70],[175,78],[167,86]], "#193a83", 4);
    paintPiece(ctx, 1, 236, 67, 51);
    for (const [x,y,r] of [[186,38,8],[289,105,7],[289,42,5],[198,119,5]]) sparkle(ctx, x, y, r);
    line(ctx, [[15,157],[299,157]], "#e6cc90", 1.5, [2,5]);
    const centers = [20,57,95,135,178,224,282];
    centers.forEach((x, index) => {
      paintPiece(ctx, index, x, 187, 12 + index * 2.25);
      if (index === centers.length - 1) return;
      const mid = (centers[index + 1] + x) / 2;
      line(ctx, [[mid-2,184],[mid+1,187],[mid-2,190]], "#bd9252", 2.5);
    });
  }

  function tray(ctx, top) {
    ctx.fillStyle = "#ffffffdc";
    ctx.fillRect(38, top, 238, 199 - top);
    line(ctx, [[38,top],[38,199],[276,199],[276,top]], "#385cd2", 5);
  }

  function drawDrop(ctx) {
    tray(ctx, 92);
    line(ctx, [[38,92],[276,92]], "#dc3853", 2.4, [5,5]);
    paintPiece(ctx, 3, 90, 161, 40, { angle: -.05 });
    paintPiece(ctx, 0, 146, 176, 24, { angle: .18 });
    paintPiece(ctx, 1, 201, 171, 30, { alpha: .38 });
    paintPiece(ctx, 1, 201, 47, 37);
    line(ctx, [[85,51],[153,51]], "#138268", 3.4);
    line(ctx, [[93,43],[85,51],[93,59]], "#138268", 3.4);
    line(ctx, [[145,43],[153,51],[145,59]], "#138268", 3.4);
    line(ctx, [[201,85],[201,135]], "#138268", 3, [4,5]);
    line(ctx, [[193,127],[201,135],[209,127]], "#138268", 3.5);
    ctx.save();
    ctx.translate(222, 46);
    ctx.rotate(-.42);
    const hand = new Path2D("M0 22V1Q0 -7 8 -5Q12 -4 12 2V14Q19 10 22 17Q30 14 32 21Q41 19 41 27V36Q41 45 34 50V56H8V51L-10 30Q-16 21 -7 20L0 25Z");
    ctx.lineWidth = 2.6;
    ctx.fillStyle = "#fff";
    ctx.fill(hand);
    ctx.strokeStyle = "#183471";
    ctx.stroke(hand);
    ctx.restore();
    sparkle(ctx, 247, 28, 6);
    sparkle(ctx, 173, 20, 5);
  }

  function drawLimit(ctx) {
    tray(ctx, 85);
    paintPiece(ctx, 4, 86, 153, 49);
    paintPiece(ctx, 3, 162, 161, 42, { angle: -.06 });
    paintPiece(ctx, 2, 232, 157, 43, { angle: .12 });
    paintPiece(ctx, 1, 124, 80, 37, { angle: -.22 });
    paintPiece(ctx, 0, 196, 106, 26, { angle: .14 });
    paintPiece(ctx, 1, 242, 102, 21, { angle: .1 });
    line(ctx, [[26,85],[287,85]], "#da2245", 3, [6,5]);
    circle(ctx, 278, 85, 13, "#d82d4a");
    line(ctx, [[278,78],[278,86]], "#fff", 3);
    circle(ctx, 278, 91, 1.7, "#fff");
    line(ctx, [[165,57],[187,36],[203,36]], "#c82443", 2.5);
  }


  function createGuide() {
    const guide = document.getElementById("rules-screen");
    guide.innerHTML = `
      <div class="guide">
        <div class="guide-card" role="region" aria-label="あそびかた" aria-roledescription="スライド">
          <div class="guide-ribbon">あそびかた <span id="guide-page"></span></div>
          <div class="guide-slides" aria-live="polite" aria-atomic="true">
            <section>
              <h1></h1>
              <div class="guide-art">
                <canvas width="628" height="438" role="img" aria-label="かざりが大きくなる順番"></canvas>
                <span class="stars"><ruby>星<rt>ほし</rt></ruby>のチャーム</span>
                <span class="drawing"></span>
              </div>
              <p><ruby>同<rt>おな</rt></ruby>じかざりがくっつくと、<ruby>点<rt>てん</rt></ruby>が<ruby>入<rt>はい</rt></ruby>るよ。<br>
                どんどん<ruby>大<rt>おお</rt></ruby>きくして、<em>ツリー</em>を<ruby>作<rt>つく</rt></ruby>ろう！</p>
            </section>
            <section hidden>
              <h1>ねらって、ポトン！</h1>
              <div class="guide-art">
                <canvas width="628" height="438" aria-hidden="true"></canvas>
                <span class="move"><ruby>左右<rt>さゆう</rt></ruby>にうごかす</span>
              </div>
              <p><ruby>落<rt>お</rt></ruby>としたいところを<em>タップ！</em><br>
                <ruby>左右<rt>さゆう</rt></ruby>に<ruby>動<rt>うご</rt></ruby>かして、<ruby>指<rt>ゆび</rt></ruby>をはなしてもいいよ。</p>
            </section>
            <section hidden>
              <h1><ruby>赤<rt>あか</rt></ruby>い<ruby>線<rt>せん</rt></ruby>に<ruby>気<rt>き</rt></ruby>をつけて！</h1>
              <div class="guide-art">
                <canvas width="628" height="438" aria-hidden="true"></canvas>
                <span class="overflow">はみ<ruby>出<rt>だ</rt></ruby>し</span>
              </div>
              <p><em><ruby>赤<rt>あか</rt></ruby>い<ruby>線<rt>せん</rt></ruby></em>から はみ<ruby>出<rt>だ</rt></ruby>したままだと おしまい。<br>
                <span class="limit-hint">すきまをねらって、くっつけよう！</span></p>
            </section>
          </div>
          <nav aria-label="ページをえらぶ">
            <button id="guide-prev" type="button" aria-label="まえのページ"></button>
            <div class="guide-dots" aria-hidden="true"><i></i><i></i><i></i></div>
            <button id="guide-next" type="button" aria-label="つぎのページ"></button>
          </nav>
        </div>
        <button id="begin-game" class="button primary" type="button">ゲームスタート</button>
        <p class="guide-note"></p>
      </div>`;
    const pages = guide.querySelectorAll(".guide-slides section");
    const dots = guide.querySelectorAll(".guide-dots i");
    const prev = guide.querySelector("#guide-prev");
    const next = guide.querySelector("#guide-next");
    const counter = guide.querySelector("#guide-page");
    const panel = guide.querySelector(".guide-card");
    const note = guide.querySelector(".guide-note");
    const first = pages[0];
    // The drawing may arrive by postMessage after the rules are already open.
    function refresh() {
      if (guide.hidden) return;
      const custom = Boolean(pieces[1].artwork);
      first.querySelector("h1").innerHTML = custom
        ? '<ruby>星<rt>ほし</rt></ruby> <ruby>２<rt>ふた</rt></ruby>つがきみの<ruby>絵<rt>え</rt></ruby>に！'
        : 'ツリーを<ruby>作<rt>つく</rt></ruby>ろう！';
      first.querySelector(".drawing").innerHTML = custom ? 'きみの<ruby>絵<rt>え</rt></ruby>' : 'オーナメント';
      first.querySelector("canvas").setAttribute("aria-label",
        "小さい順に" + pieces.map(piece => piece.name).join("、") + "。");
      [drawGrowth, drawDrop, drawLimit].forEach((draw, i) => {
        const ctx = pages[i].querySelector("canvas").getContext("2d");
        ctx.setTransform(2, 0, 0, 2, 0, 0);
        ctx.clearRect(0, 0, 314, 219);
        for (let n = 0; n < 29; n++) circle(ctx, (n*81+22)%314, (n*39+12)%219, 1 + n%3*.6, "#ffffffcc");
        draw(ctx);
      });
    }

    let index = 0;
    function show(target) {
      index = Math.max(0, Math.min(pages.length - 1, target));
      pages.forEach((page, i) => {
        page.hidden = i !== index;
        dots[i].classList.toggle("selected", i === index);
      });
      counter.textContent = (index + 1) + " / " + pages.length;
      prev.disabled = index === 0;
      next.disabled = index === pages.length - 1;
    }
    prev.addEventListener("click", () => show(index - 1));
    next.addEventListener("click", () => show(index + 1));
    guide.addEventListener("keydown", event => {
      if (event.key === "ArrowRight") show(index + 1);
      if (event.key === "ArrowLeft") show(index - 1);
    });
    let swipe;
    panel.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
      swipe = { x: event.clientX, y: event.clientY, id: event.pointerId };
      panel.setPointerCapture(event.pointerId);
    });
    panel.addEventListener("lostpointercapture", () => { swipe = null; });
    panel.addEventListener("pointerup", event => {
      if (swipe?.id !== event.pointerId) return;
      const dx = event.clientX - swipe.x;
      const dy = event.clientY - swipe.y;
      if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy)) show(index - Math.sign(dx));
    });

    function duration(seconds) {
      const minutes = Math.floor(seconds / 60);
      const readings = ["じゅっぷん", "いっぷん", "にふん", "さんぷん", "よんぷん", "ごふん", "ろっぷん", "ななふん", "はっぷん", "きゅうふん"];
      let mins = "";
      if (minutes > 0 && minutes <= 10) mins = '<ruby>' + minutes + '分<rt>' + readings[minutes % 10] + '</rt></ruby>';
      if (minutes > 10) {
        const unit = [2,5,7,9].includes(minutes % 10) ? "ふん" : "ぷん";
        mins = minutes + '<ruby>分<rt>' + unit + '</rt></ruby>';
      }
      const secs = seconds % 60 ? seconds % 60 + '<ruby>秒<rt>びょう</rt></ruby>' : "";
      return mins + secs;
    }

    function open({ kind, card, seconds }) {
      const number = card ? '<ruby>作品<rt>さくひん</rt></ruby>カード <span></span> <ruby>番<rt>ばん</rt></ruby>　・　' : "";
      const unlimited = '<ruby>時間<rt>じかん</rt></ruby><ruby>制限<rt>せいげん</rt></ruby>なし';
      if (seconds) {
        note.innerHTML = (kind === "marche" ? "マルシェ　・　ひとり " : "１かい ") + duration(seconds);
        guide.querySelector(".limit-hint").innerHTML = '<ruby>時間<rt>じかん</rt></ruby>がゼロになっても おしまいだよ。';
      } else if (kind === "waiting") {
        note.innerHTML = number + '<ruby>立体<rt>りったい</rt></ruby>を<ruby>作<rt>つく</rt></ruby>っています';
      } else {
        note.innerHTML = (kind === "practice" ? "れんしゅう　・　" : number) + unlimited;
      }
      const slot = note.querySelector("span");
      if (slot) slot.textContent = card;
      document.documentElement.dataset.guide = "";
      document.getElementById("welcome-screen").hidden = true;
      guide.hidden = false;
      show(0);
      refresh();
      guide.scrollTop = 0;
      next.focus({ preventScroll: true });
    }

    function close() {
      guide.hidden = true;
      delete document.documentElement.dataset.guide;
    }

    return { open, close, refresh };
  }
  return createGuide;
})();
