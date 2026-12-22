import { makeDrawingPiece } from "./cutout.js";
import { randomDropLevel } from "./difficulty.js";

const WIDTH = 400;
const HEIGHT = 500;
const LEFT = 21;
const RIGHT = 379;
const FLOOR = 478;
const LIMIT = 94;
const STEP = 1 / 120;
const ROUND_COUNTDOWN_SECONDS = 3;
const ROUND_START_BANNER_DURATION = 650;
const ROUND_START_DURATION = ROUND_COUNTDOWN_SECONDS * 1000 + ROUND_START_BANNER_DURATION;
const DEFAULT_MARCHE_ROUND_DURATION = 60_000;
const DEMO_GENERATION_DURATION = 180;
const TREE_BONUS = 100;
const PLAY_RANKING_LIMIT = 5;
const RANKING_NEIGHBORS = 3;
const MERGE_GLINT_DURATION = 0.17;
const TREE_GLINT_DURATION = 0.25;
const STORAGE_KEY = "christmas-workshop:scores:v1";

const engine = Matter.Engine.create({ enableSleeping: true, positionIterations: 8, velocityIterations: 6 });
engine.gravity.scale = 0.00092;
const walls = [
  Matter.Bodies.rectangle(LEFT - 40, 180, 80, 680, { isStatic: true, friction: 0.35 }),
  Matter.Bodies.rectangle(RIGHT + 40, 180, 80, 680, { isStatic: true, friction: 0.35 }),
  Matter.Bodies.rectangle(WIDTH / 2, FLOOR + 30, WIDTH, 60, { isStatic: true, friction: 0.48 })
];
Matter.Composite.add(engine.world, walls);
const mergeQueue = [];

function boundsForPiece({ parts, radius }) {
  const points = parts.flatMap((part) => part.points);
  const scale = radius / 25;
  return {
    minX: Math.min(...points.map(([x]) => x)) * scale,
    maxX: Math.max(...points.map(([x]) => x)) * scale,
    maxY: Math.max(...points.map(([, y]) => y)) * scale
  };
}
const pieceBounds = pieces.map(boundsForPiece);


const byId = (id) => document.getElementById(id);
const board = byId("board");
const nextCanvas = byId("next-piece");
const context = board.getContext("2d");
const boardArt = document.createElement("canvas");
const boardTheme = readBoardTheme();
const scoreNumber = byId("score");
const scoreGain = byId("score-gain");
const nameField = byId("player-name");
const nicknameError = byId("nickname-error");
const roundStartCue = byId("round-start");
const roundStartLabel = byId("round-start-label");
const marcheClock = byId("marche-clock");
const timeRemaining = byId("time-remaining");
const marcheSettings = byId("marche-settings");
const generationProgress = byId("progress");
const reduceMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
const leaderboard = byId("leaderboard");
const rankingScroll = byId("ranking-scroll");
const workDialog = byId("work-dialog");
const workCanvas = byId("work-preview");
const format = new Intl.NumberFormat("ja-JP");
const gameQuery = new URLSearchParams(window.location.search);
const personal = Boolean(marcheClock && gameQuery.has("personal"));
const inWaitingViewer = !marcheClock && window.parent !== window && gameQuery.get("embedded") === "1";
const localDrawing = inWaitingViewer && gameQuery.get("local") === "1";
const cardParam = personal ? gameQuery.get("personal") : inWaitingViewer && gameQuery.get("id");
const drawingCard = /^(?:0[1-9]|[1-9]\d|100)$/.test(cardParam) ? cardParam : null;
const eventCard = inWaitingViewer && gameQuery.get("practice") !== "1" ? drawingCard : null;
let drawingUrl = "";

let scores = marcheClock || eventCard ? [] : readScores();
let loadedEventScores = false;
let pendingRoundId = "";
let lastRoundEnd = "";
let name = "";
let mode = "intro";
const gameGuide = createGameGuide();
let generationCompletesAt = 0;
let roundStartsAt = 0;
let marcheRoundDuration = DEFAULT_MARCHE_ROUND_DURATION;
let ready = false;
let generationFailed = false;
let bodies = [];
let effects = [];
let score = 0;
let current = 0;
let next = 0;
let aim = WIDTH / 2;
let cooldown = 0;
let lastFrame = 0;
let pendingTime = 0;
let activePointer = null;
let scoreBump;
let gainFlash;

function readScores() {
  try {
    const records = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (!Array.isArray(records)) return [];
    return records.filter((entry) =>
      entry && typeof entry.name === "string" && Number.isSafeInteger(entry.score) &&
      entry.score >= 0 && Number.isFinite(entry.updatedAt)
    );
  } catch {
    return [];
  }
}

function rankedScores() {
  const entries = scores.filter((entry) => !hasProhibitedNickname(entry.name))
    .sort((first, second) => second.score - first.score ||
      first.updatedAt - second.updatedAt || first.name.localeCompare(second.name, "ja"));
  let rank = 1;
  return entries.map((entry, index) => {
    if (index > 0 && entry.score !== entries[index - 1].score) rank = index + 1;
    return { ...entry, rank };
  });
}

function roundId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function recordScore() {
  if (eventCard) {
    pendingRoundId = roundId();
    setRankingNotice("この回の点数を会場に記録しています…");
    window.parent.postMessage({
      type: "oekaki-wait-game:round",
      round: { id: pendingRoundId, name, score, updatedAt: Date.now() },
    }, window.location.origin);
    return;
  }
  const savedScores = readScores();
  for (const entry of savedScores) {
    const existing = scores.findIndex((record) => record.name === entry.name);
    if (existing < 0) scores.push(entry);
    else if (entry.score > scores[existing].score) scores[existing] = entry;
  }

  const index = scores.findIndex((entry) => entry.name === name);
  const result = { name, score, updatedAt: Date.now() };
  if (index < 0) scores.push(result);
  else if (score > scores[index].score) scores[index] = result;

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(scores));
  } catch {
    // The game keeps the scores for this page when storage is unavailable.
  }
}

function isPlayer(entry) {
  return Boolean(entry && (eventCard ? entry.card === eventCard : entry.name === name));
}

function playerLabel(entry, entries) {
  if (eventCard && entries.some((other) => other.card !== entry.card && other.name === entry.name))
    return `${entry.name}（${entry.card}番）`;
  return entry.name;
}

function setRankingNotice(message) {
  for (const id of ["round-sync", "ranking-sync"]) {
    byId(id).textContent = message;
    byId(id).hidden = !message;
  }
}

function ownPlacement(entries) {
  const entry = entries.find(isPlayer);
  if (!entry) return "";
  return `${entries.length}人中 ${entry.rank}位`;
}

function setRankingPadding(id, emptyRows) {
  const spacer = byId(id);
  spacer.hidden = emptyRows === 0;
  spacer.style.setProperty("--empty-rows", String(emptyRows));
}

function alignResultRanking(playerRow) {
  rankingScroll.scrollTop = 0;
  if (!playerRow) return;
  const viewport = rankingScroll.getBoundingClientRect();
  const columnsHeight = byId("ranking-columns").getBoundingClientRect().height;
  const player = playerRow.getBoundingClientRect();
  const viewportCenter = (rankingScroll.clientHeight + columnsHeight) / 2;
  rankingScroll.scrollTop = player.top - viewport.top + player.height / 2 - viewportCenter;
}

function renderScores() {
  const entries = rankedScores();
  const position = ownPlacement(entries);
  const resultView = mode === "between" || mode === "complete";
  byId("my-ranking").hidden = !position;
  byId("my-ranking").textContent = position ? `あなたの順位  ${position}` : "";
  byId("open-work").hidden = mode !== "complete" || !ready;
  byId("empty-ranking").hidden = entries.length > 0 || Boolean(eventCard && !loadedEventScores);
  byId("ranking-list").hidden = entries.length === 0;
  rankingScroll.setAttribute("data-result-view", String(resultView));

  const rows = document.createDocumentFragment();
  const podium = document.createDocumentFragment();
  let playerRow = null;
  let playerIndex = -1;
  entries.forEach((entry, index) => {
    const fields = [`${entry.rank}位`, playerLabel(entry, entries), format.format(entry.score)];
    const row = document.createElement("tr");
    if (isPlayer(entry)) {
      row.className = "own-score";
      row.setAttribute("aria-current", "true");
      if (resultView) {
        playerRow = row;
        playerIndex = index;
      }
    }
    fields.forEach((field, fieldIndex) => {
      const cell = row.insertCell();
      cell.textContent = field;
      if (fieldIndex === 1) cell.title = field;
    });
    rows.append(row);

    if (index < 3) {
      const card = document.createElement("div");
      card.className = "podium-card";
      const rankLabel = document.createElement("strong");
      rankLabel.textContent = fields[0];
      const playerLabel = document.createElement("span");
      playerLabel.textContent = fields[1];
      const pointsLabel = document.createElement("span");
      pointsLabel.textContent = `${fields[2]} 点`;
      card.append(rankLabel, playerLabel, pointsLabel);
      podium.append(card);
    }
  });
  byId("ranking-rows").replaceChildren(rows);
  byId("podium").replaceChildren(podium);
  setRankingPadding("ranking-padding-start", playerRow ? Math.max(0, RANKING_NEIGHBORS - playerIndex) : 0);
  const followingRows = entries.length - playerIndex - 1;
  setRankingPadding("ranking-padding-end", playerRow ? Math.max(0, RANKING_NEIGHBORS - followingRows) : 0);
  if (leaderboard.open) alignResultRanking(playerRow);
  return playerRow;
}

function renderPlayRanking() {
  const entries = rankedScores();
  const leaders = entries.slice(0, PLAY_RANKING_LIMIT);
  const ownEntry = entries.find(isPlayer);
  // Include the player when a tie at the cutoff extends past the displayed rows.
  if (ownEntry && ownEntry.rank <= PLAY_RANKING_LIMIT && !leaders.includes(ownEntry)) {
    leaders[leaders.length - 1] = ownEntry;
  }
  const rows = document.createDocumentFragment();
  for (let slot = 0; slot < PLAY_RANKING_LIMIT; slot += 1) {
    const entry = leaders[slot];
    const position = entry?.rank ?? slot + 1;
    const row = document.createElement("li");
    row.setAttribute("data-rank", position);
    if (!entry) row.setAttribute("data-empty", "true");
    const isOwnEntry = isPlayer(entry);
    if (isOwnEntry) row.setAttribute("aria-current", "true");
    const rank = document.createElement("span");
    rank.className = "rank-chip";
    rank.textContent = `${position}位`;
    const player = document.createElement("span");
    player.className = "rank-player";
    player.title = entry ? playerLabel(entry, entries) : "記録なし";
    const nickname = document.createElement("span");
    nickname.className = "rank-name";
    nickname.textContent = entry ? player.title : "—";
    player.append(nickname);
    if (isOwnEntry) {
      const label = document.createElement("span");
      label.className = "rank-owner";
      label.textContent = "あなた";
      player.append(label);
    }
    const points = document.createElement("strong");
    points.textContent = entry ? format.format(entry.score) : "—";
    row.append(rank, player, points);
    rows.append(row);
  }
  byId("play-leaders").replaceChildren(rows);
}

function updateScore() {
  scoreNumber.textContent = format.format(score);
  if (marcheClock) return;
  const best = scores.find(isPlayer);
  byId("best-score").textContent = best ? format.format(best.score) : "—";
  const opponents = scores.filter((entry) => !isPlayer(entry) && !hasProhibitedNickname(entry.name));
  const currentRank = 1 + opponents.filter((entry) => entry.score > score).length;
  byId("play-rank").textContent = opponents.length ? `${currentRank}位` : "—";
}

function clearScoreFeedback() {
  scoreBump?.cancel();
  gainFlash?.cancel();
  scoreBump = undefined;
  gainFlash = undefined;
  scoreGain.textContent = "";
}

function showScoreGain(points) {
  clearScoreFeedback();
  scoreGain.textContent = `+${format.format(points)}`;
  if (!reduceMotion?.matches) {
    scoreBump = scoreNumber.animate?.([
      { transform: "scale(1)" },
      { transform: "scale(1.1, 1.16)", offset: 0.34 },
      { transform: "scale(1)" }
    ], { duration: 245, easing: "ease-out" });
  }
  gainFlash = scoreGain.animate?.([
    { opacity: 0 },
    { opacity: 1, offset: 0.12 },
    { opacity: 1, offset: 0.66 },
    { opacity: 0 }
  ], { duration: 630 });
}

function setRoundStartLabel(secondsLeft) {
  const counting = secondsLeft > 0;
  const label = counting ? String(secondsLeft) : "ゲームスタート！";
  if (roundStartLabel.textContent === label) return;
  roundStartLabel.textContent = label;
  roundStartCue.setAttribute("data-counting", String(counting));
}

function formatMarcheDuration() {
  const seconds = marcheRoundDuration / 1000;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes ? `${minutes}分` : ""}${remainder ? `${remainder}秒` : ""}`;
}

function updateMarcheClock(millisecondsLeft, playing = false) {
  const secondsLeft = Math.max(0, Math.ceil(millisecondsLeft / 1000));
  const label = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;
  if (timeRemaining.textContent !== label) timeRemaining.textContent = label;
  marcheClock.toggleAttribute("data-ending", playing && secondsLeft <= 10);
}

function startRound(now = performance.now()) {
  mode = "starting";
  roundStartsAt = now + ROUND_START_DURATION;
  Matter.Composite.remove(engine.world, bodies);
  mergeQueue.length = 0;
  bodies = [];
  effects = [];
  score = 0;
  current = drawingCard || localDrawing ? 1 : randomDropLevel(0);
  next = randomDropLevel(0);
  aim = WIDTH / 2;
  cooldown = 0;
  pendingTime = 0;
  activePointer = null;
  byId("round-result").hidden = true;
  byId("game-overlay").hidden = true;
  setRoundStartLabel(ROUND_COUNTDOWN_SECONDS);
  roundStartCue.hidden = false;
  clearScoreFeedback();
  updateScore();
  if (!marcheClock) renderPlayRanking();
  else if (!personal) updateMarcheClock(marcheRoundDuration);
  updateNextPiece();
  drawBoard();
  board.focus({ preventScroll: true });
}

function showRoundResult() {
  const entries = rankedScores();
  const position = ownPlacement(entries);
  const personalRank = entries.find(isPlayer)?.rank ?? Infinity;
  byId("round-title").textContent = lastRoundEnd === "return" ? "今回はここまで！"
    : ready ? "立体ができました！"
      : generationFailed ? "立体化を確認してください" : "箱がいっぱい！";
  byId("round-score").textContent = `${format.format(score)} 点`;
  const rankBadge = byId("round-top-five");
  rankBadge.hidden = Boolean(pendingRoundId) || personalRank > PLAY_RANKING_LIMIT;
  rankBadge.textContent = rankBadge.hidden ? "" : `トップ${personalRank}位！`;
  byId("round-rank").textContent = position && !pendingRoundId ? `ベストスコアで ${position}` : "";
  byId("retry").hidden = generationFinished();
  byId("show-results").hidden = !generationFinished();
  byId("show-results").textContent = ready ? "ランキングと作品へ" : "ランキングを見る";
  byId("round-result").hidden = false;
  byId("game-overlay").hidden = false;
  if (leaderboard.open) renderScores();
}

function endRound(reason = "overflow") {
  if (mode !== "playing") return;
  lastRoundEnd = reason;
  mode = generationFinished() ? "complete" : "between";
  effects = [];
  clearScoreFeedback();
  if (marcheClock) {
    byId("round-reason").textContent = reason === "time" ? `${formatMarcheDuration()}たったよ！` : "箱がいっぱい！";
    byId("round-score").textContent = `${format.format(score)} 点`;
    byId("round-result").hidden = false;
    byId("game-overlay").hidden = false;
    byId("round-title").focus({ preventScroll: true });
    return;
  }
  recordScore();
  updateScore();
  renderPlayRanking();
  showRoundResult();
  if (!leaderboard.open && reason !== "return") byId("round-title").focus({ preventScroll: true });
}

function generationFinished() {
  return ready || generationFailed;
}

function showWorkInViewer() {
  window.parent.postMessage({ type: "oekaki-wait-game:show-work" }, window.location.origin);
}

function finishGeneration(state = "ready") {
  if (generationFinished()) return;
  ready = state === "ready";
  generationFailed = state === "failed";
  generationProgress.value = DEMO_GENERATION_DURATION;
  generationProgress.hidden = generationFailed;
  byId("status-title").textContent = ready ? "立体ができました！" : "立体化を確認してください";
  byId("status-icon").textContent = ready ? "✓" : "!";
  if (inWaitingViewer && (mode === "intro" || mode === "rules")) showWorkInViewer();
  if (mode === "between") {
    const focusWasOnRetry = document.activeElement === byId("retry");
    mode = "complete";
    showRoundResult();
    if (focusWasOnRetry) byId("show-results").focus({ preventScroll: true });
  }
}

function updateSessionTime(now) {
  if (generationCompletesAt && !generationFinished()) {
    const secondsLeft = Math.max(0, Math.ceil((generationCompletesAt - now) / 1000));
    const elapsed = DEMO_GENERATION_DURATION - secondsLeft;
    if (generationProgress.value !== elapsed) generationProgress.value = elapsed;
    if (secondsLeft === 0) finishGeneration();
  }

  if (mode === "starting") {
    if (now < roundStartsAt) {
      const countdownSeconds = Math.ceil((roundStartsAt - ROUND_START_BANNER_DURATION - now) / 1000);
      setRoundStartLabel(countdownSeconds);
      return;
    }
    mode = "playing";
    roundStartCue.hidden = true;
  }

  if (marcheClock && !personal && mode === "playing") {
    const millisecondsLeft = roundStartsAt + marcheRoundDuration - now;
    updateMarcheClock(millisecondsLeft, true);
    if (millisecondsLeft <= 0) endRound("time");
  }
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function boundedAim(x, level) {
  const { minX, maxX } = pieceBounds[level];
  return clamp(x, LEFT - minX, RIGHT - maxX);
}

function dropHeight(level) {
  return LIMIT - pieceBounds[level].maxY - 9;
}

const bodyOptions = { friction: 0.4, frictionStatic: 0.65, frictionAir: 0.012, restitution: 0.14 };

function body(level, x, y, velocity = { x: 0, y: 0 }) {
  const scale = pieces[level].radius / 25;
  const parts = pieces[level].parts.map(({ points }) => {
    const vertices = Matter.Vertices.clockwiseSort(points.map(([x, y]) => ({ x: x * scale, y: y * scale })));
    return Matter.Body.create({ ...bodyOptions, position: Matter.Vertices.centre(vertices), vertices });
  });
  const piece = Matter.Body.create({ ...bodyOptions, parts });
  const origin = { ...piece.position };
  piece.decoration = { level, origin, danger: 0 };
  Matter.Body.setPosition(piece, { x: x + origin.x, y: y + origin.y });
  Matter.Body.setVelocity(piece, velocity);
  return piece;
}

function addPiece(piece) {
  bodies.push(piece);
  Matter.Composite.add(engine.world, piece);
}

async function useGameDrawing(drawing) {
  if ((!drawingCard && !localDrawing) || drawing?.card !== drawingCard) return;
  let url;
  if (drawing.image?.startsWith("data:image/png;base64,")) url = drawing.image;
  else if (/^[a-f0-9]{64}$/.test(drawing.source)) url = `../assets/${drawingCard}/drawing.png?v=${drawing.source}`;
  if (!url || url === drawingUrl) return;
  drawingUrl = url;
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    if (drawingUrl === url) drawingUrl = "";
    return;
  }
  if (drawingUrl !== url) return;
  const cutout = makeDrawingPiece(image, Matter.Vertices.hull);
  if (!cutout) return;
  pieces[1] = { ...pieces[1], ...cutout, name: drawing.name ? "自分の" + drawing.name : "自分の作品" };
  pieceBounds[1] = boundsForPiece(pieces[1]);

  // A published drawing can arrive after play starts. Give pieces already on the board
  // their new collision shapes without resetting their motion, score, or round.
  bodies = bodies.map((previous) => {
    if (previous.decoration.level !== 1) return previous;
    const updated = body(1, 0, 0, Matter.Body.getVelocity(previous));
    Matter.Body.setAngle(updated, previous.angle);
    Matter.Body.setPosition(updated, previous.position);
    Matter.Body.setAngularVelocity(updated, Matter.Body.getAngularVelocity(previous));
    updated.decoration.danger = previous.decoration.danger;
    Matter.Composite.remove(engine.world, previous);
    Matter.Composite.add(engine.world, updated);
    return updated;
  });
  if (!personal) byId("welcome-hint").textContent = "最初に落とすピースは、きみの絵を型抜きした形だよ。";
  drawTutorial();
  gameGuide.refresh();
  buildPieceGuide();
  updateNextPiece();
  drawBoard();
  return true;
}

async function preparePersonalGame() {
  const start = byId("open-rules");
  const hint = byId("play-hint");
  const back = byId("back-to-ar");
  document.title = "クリスマス工房｜自分の絵で遊ぶ";
  document.querySelector(".marche-event").textContent =
    drawingCard ? `作品カード ${drawingCard} 番　·　時間制限なし` : "作品カード";
  byId("round-title").textContent = "今回のスコア";
  byId("retry").textContent = "もう一度遊ぶ";
  start.disabled = true;
  hint.setAttribute("role", "status");
  hint.textContent = "きみのえを よみこんでいるよ…";
  document.documentElement.dataset.loaded = "";
  if (!drawingCard) {
    hint.textContent = "作品カードのQRから開いてね。";
    start.hidden = true;
    return;
  }
  const camera = new URL("../v/ar.html", location.href);
  camera.searchParams.set("id", drawingCard);
  if (gameQuery.get("paired") === "1") camera.searchParams.set("paired", "1");
  back.href = camera.href;
  back.hidden = false;
  try {
    const { workCatalog } = await import("../work-catalog.js");
    const work = (await workCatalog())[drawingCard];
    if (work?.preview && await useGameDrawing({ card: drawingCard, source: work.source })) {
      hint.innerHTML = "きみの<ruby>絵<rt>え</rt></ruby>やかざりをタップで<ruby>落<rt>お</rt></ruby>として、<br><ruby>同<rt>おな</rt></ruby>じものをくっつけよう！";
      start.disabled = false;
      return;
    }
    hint.textContent = work?.preview ? "絵を読み込めませんでした。" : "このカードの絵はまだ届いていないよ。";
  } catch {
    hint.textContent = "絵を読み込めませんでした。通信を確認してね。";
  }
  start.hidden = true;
  byId("reload-drawing").hidden = false;
  byId("reload-drawing").addEventListener("click", () => location.reload());
}

function drop() {
  const now = performance.now();
  updateSessionTime(now);
  if (mode !== "playing" || cooldown > 0 || leaderboard?.open || workDialog?.open) return;
  addPiece(body(current, boundedAim(aim, current), dropHeight(current), { x: 0, y: 1.25 }));
  current = next;
  next = randomDropLevel(now - roundStartsAt);
  cooldown = 0.32;
  updateNextPiece();
}

Matter.Events.on(engine, "collisionStart", ({ pairs }) => {
  for (const { collision } of pairs) {
    const { parentA, parentB } = collision;
    if (parentA.decoration && parentA.decoration.level === parentB.decoration?.level) {
      mergeQueue.push([parentA, parentB]);
    }
  }
});

function merge(first, second) {
  Matter.Composite.remove(engine.world, first);
  Matter.Composite.remove(engine.world, second);

  const x = (first.position.x + second.position.x) / 2;
  const y = (first.position.y + second.position.y) / 2;
  const level = first.decoration.level + 1;
  const combined = pieces[level];
  const points = combined ? combined.points : TREE_BONUS;
  const duration = combined ? MERGE_GLINT_DURATION : TREE_GLINT_DURATION;
  score += points;
  effects.push({
    x,
    y,
    radius: (combined ?? pieces.at(-1)).radius,
    treeBonus: !combined,
    duration,
    time: duration,
    color: combined?.light ?? "#ffe5a0"
  });

  if (combined) {
    const firstVelocity = Matter.Body.getVelocity(first);
    const secondVelocity = Matter.Body.getVelocity(second);
    addPiece(body(level, boundedAim(x, level), Math.min(y, FLOOR - pieceBounds[level].maxY), {
      x: (firstVelocity.x + secondVelocity.x) / 2,
      y: (firstVelocity.y + secondVelocity.y) / 2
    }));
  }
}

function step() {
  cooldown = Math.max(0, cooldown - STEP);
  effects = effects.filter((effect) => {
    effect.time -= STEP;
    return effect.time > 0;
  });

  Matter.Engine.update(engine, STEP * 1000);
  if (mergeQueue.length) {
    const previousScore = score;
    const merged = new Set();
    for (const [first, second] of mergeQueue) {
      if (merged.has(first) || merged.has(second)) continue;
      merged.add(first);
      merged.add(second);
      merge(first, second);
    }
    mergeQueue.length = 0;
    bodies = bodies.filter((piece) => !merged.has(piece));
    updateScore();
    showScoreGain(score - previousScore);
  }

  for (const piece of bodies) {
    const info = piece.decoration;
    info.danger = piece.bounds.min.y < LIMIT ? info.danger + STEP : 0;
    if (info.danger >= 0.85) {
      endRound();
      break;
    }
  }
}


function updateNextPiece() {
  const ctx = nextCanvas.getContext("2d");
  ctx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);
  paintPiece(ctx, next, 42, 42, 37);
  nextCanvas.setAttribute("aria-label", `次の飾り ${pieces[next].name}`);
}

function drawMergeGlints() {
  const directions = [[-0.88, -0.48], [0.47, -0.88], [0.86, 0.51], [-0.58, 0.81]];
  for (const effect of effects) {
    const fade = effect.time / effect.duration;
    const distance = effect.radius * 0.94 + 3 + (1 - fade) * 7;
    const length = effect.treeBonus ? 10 : 5;
    const count = effect.treeBonus ? directions.length : directions.length - 1;
    context.save();
    context.globalAlpha = fade * 0.95;
    context.lineWidth = effect.treeBonus ? 3.2 : 2.3;
    context.lineCap = "round";
    context.beginPath();
    for (let index = 0; index < count; index += 1) {
      const [dx, dy] = directions[index];
      context.moveTo(effect.x + dx * distance, effect.y + dy * distance);
      context.lineTo(effect.x + dx * (distance + length), effect.y + dy * (distance + length));
    }
    context.strokeStyle = effect.treeBonus ? "#865017" : "#4c7768";
    context.lineWidth += 1.4;
    context.stroke();
    context.strokeStyle = effect.color;
    context.lineWidth -= 1.4;
    context.stroke();
    context.restore();
  }
}

function readBoardTheme() {
  const style = getComputedStyle(document.documentElement);
  const color = (name, fallback) => style.getPropertyValue("--board-" + name).trim() || fallback;
  return {
    skyTop: color("sky-top", "#d5f5e7"),
    skyBottom: color("sky-bottom", "#a9dccd"),
    trayTop: color("tray-top", "#fcfff4"),
    trayBottom: color("tray-bottom", "#e3f5e9"),
    snow: color("snow", "#fffef2"),
    snowShade: color("snow-shade", "#a3d2bf55"),
    edge: color("edge", "#5a9f8c"),
    edgeLight: color("edge-light", "#b5e7d0"),
    limit: color("limit", "#b45263"),
    guide: color("guide", "#4d8e7b80"),
  };
}

function drawBoardArt() {
  boardArt.width = board.width;
  boardArt.height = board.height;
  const ctx = boardArt.getContext("2d");
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  const mint = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  mint.addColorStop(0, boardTheme.skyTop);
  mint.addColorStop(1, boardTheme.skyBottom);
  ctx.fillStyle = mint;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const tray = ctx.createLinearGradient(0, LIMIT, 0, FLOOR);
  tray.addColorStop(0, boardTheme.trayTop);
  tray.addColorStop(1, boardTheme.trayBottom);
  ctx.fillStyle = tray;
  ctx.fillRect(LEFT, LIMIT, RIGHT - LEFT, FLOOR - LIMIT);
  for (let index = 0; index < 27; index += 1) {
    const x = 6 + ((index * 137) % 389);
    const y = 14 + ((index * 53) % 470);
    circle(ctx, x, y, index % 4 ? 1.4 : 2.5, y < LIMIT ? boardTheme.snow : boardTheme.snowShade);
  }

  ctx.beginPath();
  ctx.moveTo(LEFT - 4, LIMIT - 4);
  ctx.lineTo(LEFT - 4, FLOOR + 5);
  ctx.lineTo(RIGHT + 4, FLOOR + 5);
  ctx.lineTo(RIGHT + 4, LIMIT - 4);
  ctx.strokeStyle = boardTheme.edge;
  ctx.lineWidth = 8;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.strokeStyle = boardTheme.edgeLight;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.beginPath();
  ctx.setLineDash([5, 6]);
  ctx.moveTo(LEFT + 5, LIMIT);
  ctx.lineTo(RIGHT - 5, LIMIT);
  ctx.strokeStyle = boardTheme.limit;
  ctx.lineWidth = 1.7;
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawBoard() {
  context.setTransform(2, 0, 0, 2, 0, 0);
  context.drawImage(boardArt, 0, 0, WIDTH, HEIGHT);

  if (mode === "playing") {
    const x = boundedAim(aim, current);
    context.beginPath();
    context.moveTo(x, LIMIT);
    context.lineTo(x, FLOOR);
    context.strokeStyle = boardTheme.guide;
    context.lineWidth = 1.25;
    context.stroke();
    paintPiece(context, current, x, dropHeight(current), pieces[current].radius, { alpha: cooldown > 0 ? 0.42 : 1 });
  }
  for (const piece of bodies) {
    const { level, origin } = piece.decoration;
    paintPiece(context, level, piece.position.x, piece.position.y, pieces[level].radius, { angle: piece.angle, origin });
  }

  drawMergeGlints();
}

function frame(now) {
  const elapsed = Math.min(0.05, (now - (lastFrame || now)) / 1000);
  lastFrame = now;
  updateSessionTime(performance.now());
  if (mode === "playing" && !leaderboard?.open && !workDialog?.open) {
    pendingTime += elapsed;
    while (pendingTime >= STEP && mode === "playing") {
      step();
      pendingTime -= STEP;
    }
    drawBoard();
  }
  requestAnimationFrame(frame);
}

function buildPieceGuide() {
  byId("piece-guide").replaceChildren();
  pieces.forEach((piece, index) => {
    const item = document.createElement("li");
    item.title = piece.name;
    const art = document.createElement("canvas");
    art.width = 84;
    art.height = 84;
    art.setAttribute("role", "img");
    art.setAttribute("aria-label", piece.name);
    paintPiece(art.getContext("2d"), index, 42, 42, 22 + index * 2.7);
    item.append(art);
    byId("piece-guide").append(item);
  });
}

function showNicknameError(message) {
  nicknameError.textContent = message;
  nicknameError.hidden = !message;
  nameField.setAttribute("aria-invalid", message ? "true" : "false");
  if (message) nameField.focus();
}

byId("start-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const candidate = nameField.value.trim();
  if (!candidate.replace(/[\p{Cf}\p{M}]/gu, "").trim()) return showNicknameError("ニックネームを入れてください。");
  if (candidate.length > nameField.maxLength) return showNicknameError("16文字以内で入力してください。");
  if (hasProhibitedNickname(candidate)) {
    return showNicknameError("使えない言葉が含まれています。別のニックネームにしてください。");
  }
  showNicknameError("");
  name = candidate;
  openRules();
});

function openRules() {
  if (generationFinished()) return;
  mode = "rules";
  const timed = marcheClock && !personal;
  const kind = personal ? "personal" : timed ? "marche" : localDrawing ? "local"
    : inWaitingViewer ? "waiting" : "practice";
  gameGuide.open({ kind, card: drawingCard, seconds: timed ? marcheRoundDuration / 1000 : null });
}

byId("open-rules")?.addEventListener("click", openRules);

byId("back-to-welcome").addEventListener("click", () => {
  mode = "intro";
  gameGuide.close();
  byId("welcome-screen").hidden = false;
  (nameField || byId("open-rules")).focus();
});

byId("begin-game").addEventListener("click", () => {
  if (mode !== "rules" || generationFinished()) return;
  gameGuide.close();
  byId("game-screen").hidden = false;
  const now = performance.now();
  if (!marcheClock) {
    if (!inWaitingViewer) generationCompletesAt = now + DEMO_GENERATION_DURATION * 1000;
    byId("status-title").textContent = "立体化中";
  }
  startRound(now);
});

nameField?.addEventListener("input", () => showNicknameError(""));
byId("retry").addEventListener("click", () => {
  const now = performance.now();
  updateSessionTime(now);
  if (!generationFinished() && mode === "between") startRound(now);
});

if (marcheSettings && !personal) {
  const secondsField = byId("marche-duration-seconds");
  byId("marche-open-settings").addEventListener("click", () => {
    secondsField.value = String(marcheRoundDuration / 1000);
    marcheSettings.showModal();
  });
  byId("marche-cancel-settings").addEventListener("click", () => marcheSettings.close());
  byId("marche-time-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const now = performance.now();
    updateSessionTime(now);
    marcheRoundDuration = secondsField.valueAsNumber * 1000;
    byId("marche-turn-duration").textContent = formatMarcheDuration();
    marcheSettings.close();
    if (mode === "intro" || mode === "starting") updateMarcheClock(marcheRoundDuration);
    else if (mode === "playing") updateSessionTime(now);
  });
  marcheSettings.addEventListener("close", () => {
    if (mode === "between") byId("round-title").focus({ preventScroll: true });
  });
}

function openRanking() {
  if (eventCard) window.parent.postMessage({ type: "oekaki-wait-game:refresh-ranking" }, window.location.origin);
  const playerRow = renderScores();
  if (leaderboard.open) return;
  leaderboard.showModal();
  leaderboard.scrollTop = 0;
  alignResultRanking(playerRow);
}

byId("open-leaderboard")?.addEventListener("click", openRanking);
byId("show-results")?.addEventListener("click", openRanking);

function aimAt(event) {
  const bounds = board.getBoundingClientRect();
  aim = (event.clientX - bounds.left) * WIDTH / bounds.width;
}

board.addEventListener("pointerdown", (event) => {
  if (mode !== "playing" || !event.isPrimary || event.button !== 0) return;
  activePointer = event.pointerId;
  board.setPointerCapture(event.pointerId);
  board.focus({ preventScroll: true });
  aimAt(event);
});

board.addEventListener("pointermove", (event) => {
  if (event.pointerType === "mouse" || event.pointerId === activePointer) aimAt(event);
});

board.addEventListener("pointerup", (event) => {
  if (event.pointerId !== activePointer) return;
  activePointer = null;
  aimAt(event);
  drop();
});

board.addEventListener("lostpointercapture", (event) => {
  if (event.pointerId === activePointer) activePointer = null;
});

board.addEventListener("keydown", (event) => {
  if (mode !== "playing") return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    aim = boundedAim(aim + (event.key === "ArrowLeft" ? -15 : 15), current);
  }
  if (event.code === "Space" || event.key === "Enter") {
    event.preventDefault();
    if (!event.repeat) drop();
  }
});

let workAngle = 0.7;
let dragX = null;

function drawWork() {
  const ctx = workCanvas.getContext("2d");
  const facets = [];
  const sides = 9;
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.fillStyle = "#d9f3e9";
  ctx.fillRect(0, 0, 400, 270);
  circle(ctx, 200, 119, 95, "#f8fdef");
  ctx.fillStyle = "#9bcdbc";
  ctx.beginPath();
  ctx.ellipse(200, 222, 112, 19, 0, 0, Math.PI * 2);
  ctx.fill();

  function point(radius, height, sector) {
    const angle = (sector * Math.PI * 2 / sides) + workAngle;
    const depth = Math.sin(angle) * radius;
    return { x: 200 + Math.cos(angle) * radius, y: 218 - height + depth * 0.28, depth };
  }

  const tiers = [
    { radius: 15, bottom: 1, top: 46, tip: 15, hue: 24 },
    { radius: 84, bottom: 24, top: 119, tip: 4, hue: 153 },
    { radius: 63, bottom: 63, top: 158, tip: 3, hue: 151 },
    { radius: 42, bottom: 105, top: 191, tip: 0, hue: 148 }
  ];

  for (const tier of tiers) {
    const layer = [];
    for (let sector = 0; sector < sides; sector += 1) {
      const vertices = [
        point(tier.radius, tier.bottom, sector),
        point(tier.radius, tier.bottom, sector + 1),
        point(tier.tip, tier.top, sector + 1),
        point(tier.tip, tier.top, sector)
      ];
      const depth = (vertices[0].depth + vertices[1].depth) / 2;
      const lightness = 32 + Math.cos(sector * Math.PI * 2 / sides + workAngle - 0.7) * 13;
      layer.push({ vertices, depth, fill: `hsl(${tier.hue} 39% ${lightness}%)` });
    }
    facets.push(...layer.sort((first, second) => first.depth - second.depth));
  }
  for (const facet of facets) {
    shape(ctx, facet.vertices.map(({ x, y }) => [x, y]), facet.fill);
  }
  for (const [index, tier] of tiers.slice(1).entries()) {
    for (let sector = 0; sector < sides; sector += 1) {
      const ornament = point(tier.radius * 0.84, tier.bottom + 12, sector + index * 0.7);
      if (ornament.depth > 0) circle(ctx, ornament.x, ornament.y, 3.7, sector % 2 ? "#f6d681" : "#e68168");
    }
  }
  ctx.save();
  ctx.translate(200, 27);
  ctx.scale(0.5 + 0.5 * Math.abs(Math.cos(workAngle)), 1);
  star(ctx, 0, 0, 13, "#ffd779");
  ctx.restore();
}

byId("open-work")?.addEventListener("click", () => {
  if (inWaitingViewer) {
    showWorkInViewer();
    return;
  }
  leaderboard.close();
  drawWork();
  workDialog.showModal();
  workCanvas.focus();
});
workDialog?.addEventListener("close", () => byId("show-results").focus({ preventScroll: true }));
workCanvas?.addEventListener("pointerdown", (event) => {
  dragX = event.clientX;
  workCanvas.setPointerCapture(event.pointerId);
});
workCanvas?.addEventListener("pointermove", (event) => {
  if (dragX === null) return;
  workAngle += (event.clientX - dragX) * 0.018;
  dragX = event.clientX;
  drawWork();
});
workCanvas?.addEventListener("lostpointercapture", () => { dragX = null; });
workCanvas?.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  workAngle += event.key === "ArrowLeft" ? -0.22 : 0.22;
  drawWork();
});

buildPieceGuide();
roundStartCue.style.setProperty("--round-start-duration", `${ROUND_START_DURATION}ms`);
drawBoardArt();
drawBoard();
if (personal) preparePersonalGame();
if (inWaitingViewer) {
  generationProgress.removeAttribute("value");
  byId("open-work").textContent = "立体化した作品を見る";
  if (eventCard) {
    byId("player-label").textContent = "会場ランキングに載せるニックネーム";
    byId("play-ranking-title").textContent = "会場ランキング";
    byId("leaderboard-title").textContent = "会場ランキング";
    byId("ranking-source").textContent = "会場の全端末";
    setRankingNotice("会場のランキングを読み込み中…");
  }
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin || event.source !== window.parent) return;
    if (event.data?.type === "oekaki-wait-game:state" &&
      (event.data.state === "ready" || event.data.state === "failed")) {
      finishGeneration(event.data.state);
    }
    if (event.data?.type === "oekaki-wait-game:drawing") useGameDrawing(event.data.drawing);
    if (!eventCard) return;
    if (event.data?.type === "oekaki-wait-game:closed") {
      if (mode === "playing") endRound("return");
      if (mode === "starting") {
        roundStartCue.hidden = true;
        byId("game-screen").hidden = true;
        openRules();
      }
    }
    if (event.data?.type === "oekaki-wait-game:ranking") {
      loadedEventScores = true;
      scores = event.data.scores;
      if (event.data.recorded.includes(pendingRoundId)) pendingRoundId = "";
      setRankingNotice(pendingRoundId ? "この回の点数を会場に記録しています…" : "");
      if (!pendingRoundId && (mode === "between" || mode === "complete")) {
        byId("round-sync").textContent = `今回の${format.format(score)}点を会場に記録しました。`;
        byId("round-sync").hidden = false;
      }
      updateScore();
      renderPlayRanking();
      if (mode === "between" || mode === "complete") showRoundResult();
      else if (leaderboard.open) renderScores();
    }
    if (event.data?.type === "oekaki-wait-game:ranking-error") {
      setRankingNotice((pendingRoundId ? "この回の点数は送信待ちです。 " : "会場の順位を更新できません。 ") + event.data.message);
    }
  });
  window.parent.postMessage({ type: "oekaki-wait-game:connected" }, window.location.origin);
}
requestAnimationFrame(frame);
