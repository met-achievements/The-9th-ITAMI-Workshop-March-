import { availableCardNumbers, cardInventory, prepareUpload, reserveCard, slotIds, submitDrawing, workshopFolder } from './upload.js?v=6';
import { saveEventRounds } from './event-ranking.js';
import { drawingTemplates } from './drawing-templates.js?v=5';
import { templateLimit } from './template-composition.js?v=7';

export const messageLimit = 4 * 1024 * 1024 + 4096;
export const validId = /^[a-f\d]{32}$/;
const fullView = { x: 0, y: 0, size: 1 };
const pngPrefix = 'data:image/png;base64,';
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const reply = (status, body = '') => ({ status, body });
const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export const key = () => toHex(crypto.getRandomValues(new Uint8Array(16)));

export function createWorkshopSession({ token = '', saved, readToken, onToken = () => {} } = {}) {
  function newDrawing() {
    return {
      id: key(), writer: null, working: false, reservationTask: null, sourceSha: '',
      state: {
        image: '', viewport: fullView, connected: false, complete: false, started: false, startedAt: null, workSource: '',
        card: '', registration: '', drawingFile: '', importVersion: 0, recovered: false,
        numberStatus: '', numberError: '', tools: null, control: null, controlError: '', phoneEnded: false,
      },
    };
  }

  const rankingSessions = new Map();
  let drawing = newDrawing();
  if (saved) {
    if (!/^[a-f\d]{32}$/.test(saved.id) || !saved.state?.viewport || typeof saved.state.image !== 'string') {
      throw new Error('ローカルのおえかきを復元できません。');
    }
    drawing.id = saved.id;
    if (validId.test(saved.writer)) drawing.writer = saved.writer;
    drawing.state = { ...drawing.state, ...saved.state, connected: saved.state.complete === true && !saved.state.phoneEnded };
    if (drawing.state.numberStatus === 'pending') drawing.state.numberStatus = '';
    if (drawing.state.registration === 'restore') drawing.sourceSha = saved.sourceSha || '';
    if (drawing.state.complete) allowRanking(drawing);
  }

  let staffToken = token;
  const getToken = () => readToken ? readToken() : staffToken;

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

  async function syncRanking(sessionId, writer, rounds) {
    const access = rankingSessions.get(sessionId);
    if (!access || access.expires <= Date.now() || writer !== access.writer) {
      return reply(403, 'この作品の会場ランキングを開けません。');
    }
    if (!getToken()) return reply(422, 'スタッフにPCの受付設定を確認してもらってください。');
    if (!Array.isArray(rounds) || rounds.some((round) => round?.card !== access.card)) {
      return reply(400, 'ゲームの記録を確認してください。');
    }
    try {
      const ledger = await saveEventRounds(getToken(), rounds);
      return reply(200, ledger);
    } catch (error) {
      return reply(422, error.message || '会場の順位を更新できません。');
    }
  }

  function pngBytes(image) {
    if (typeof image !== 'string' || !image.startsWith(pngPrefix)) return null;
    let bytes;
    try { bytes = Uint8Array.from(atob(image.slice(pngPrefix.length)), (character) => character.charCodeAt(0)); }
    catch { return null; }
    return pngSignature.every((byte, index) => bytes[index] === byte) ? bytes : null;
  }

  function reserveNumber(session, retry = false) {
    if (session.reservationTask) return session.reservationTask;
    const { card, complete, started, numberStatus } = session.state;
    if (!getToken() || !started || card || complete || session.working || (!retry && numberStatus === 'error')) return null;
    session.working = true;
    updateState(session, { numberStatus: 'pending', numberError: '' }, {});
    session.reservationTask = reserveCard(getToken(), session.id)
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

  async function chooseNumber(session, selection) {
    const token = getToken();
    if (!token) return reply(422, 'PCの「スタッフ用」でGitHubトークンを保存してください。');
    if (selection !== undefined && !slotIds.includes(selection)) return reply(400, '01〜100番から選んでください。');
    if (session.reservationTask) await session.reservationTask;
    if (drawing !== session || session.state.complete || session.state.registration === 'restore') {
      return reply(409, 'この作品の番号は変更できません。');
    }
    if (session.working) return reply(423, '受付の処理中です。少し待ってください。');

    if (selection) session.working = true;
    try {
      if (!selection) {
        const inventory = await cardInventory(token);
        return reply(200, { available: availableCardNumbers(inventory, session.id), card: session.state.card });
      }
      const { slot } = await reserveCard(token, session.id, selection);
      updateState(session, { card: slot, registration: 'reserve', numberStatus: '', numberError: '' }, {});
      return reply(200, { card: slot });
    } catch (error) {
      return reply(422, error.message || '作品番号を確認できませんでした。');
    } finally {
      if (selection) session.working = false;
    }
  }

  async function registerCard(session, input) {
    if (drawing !== session) return reply(409, '次のおえかきを始めてください。');
    if (session.working) return reply(423, '受付の処理中です。少し待ってください。');
    const mode = input?.mode;
    const card = input?.card;
    const token = typeof input?.token === 'string' ? input.token.trim() || getToken() : '';
    if (!['configure', 'restore'].includes(mode) || (mode === 'restore' && !slotIds.includes(card)))
      return reply(400, '復元する作品番号を入力してください。');
    if (mode === 'restore' && session.state.complete) return reply(409, '次のおえかきを始めてください。');
    if ((token || mode === 'configure') && !/^[\w-]{1,512}$/.test(token))
      return reply(400, 'GitHubの受付用トークンを入力してください。');
    if (mode === 'restore' && session.state.card && (session.state.card !== card || session.state.registration !== mode)) {
      return reply(409, 'この接続の作品番号は' + session.state.card + '番に決まっています。');
    }
    session.working = true;
    try {
      const inventory = await cardInventory(token);
      if (mode === 'restore') {
        const sha = inventory.used.get(card);
        if (!sha) return reply(422, card + '番には、登録済みの絵がありません。');
        session.sourceSha = sha;
        updateState(session, {
          card, registration: mode, drawingFile: inventory.drawingFiles.get(card), numberStatus: '', numberError: '',
        }, {});
      } else {
        staffToken = token;
        onToken(token);
        updateState(session, { staffReady: true }, {});
      }
    } catch (error) {
      return reply(422, error.message || 'GitHubの受付を確認できませんでした。');
    } finally {
      session.working = false;
    }
    if (mode === 'configure') reserveNumber(session, true);
    return reply(204);
  }

  async function importDrawing(session, input) {
    if (drawing !== session || session.state.complete) return reply(409, '次のおえかきを始めてください。');
    if (session.working) return reply(423, '受付の処理中です。少し待ってください。');
    if (session.state.registration !== 'restore') return reply(409, 'PNGを復元する元の作品番号を選んでください。');
    if (input?.card !== session.state.card) return reply(409, '作品番号を確認してから、もう一度PNGを選んでください。');
    const bytes = pngBytes(input.image);
    if (!bytes) return reply(400, 'PNG画像を選んでください。');
    const header = new TextEncoder().encode('blob ' + bytes.length + '\0');
    const object = new Uint8Array(header.length + bytes.length);
    object.set(header);
    object.set(bytes, header.length);
    const sha = toHex(new Uint8Array(await crypto.subtle.digest('SHA-1', object)));
    if (sha !== session.sourceSha) {
      return reply(422, session.state.card + '番のGitHubからダウンロードした元のPNGを選んでください。');
    }
    const importVersion = session.state.importVersion + 1;
    const workSource = await drawingSource(bytes);
    if (drawing !== session || session.state.complete || session.working || session.state.control) return reply(423, 'おえかきの操作が終わってから読み込んでください。');
    updateState(session, { image: input.image, importVersion, workSource, recovered: true }, { image: input.image });
    return reply(204);
  }

  async function receiveUpdate(session, update) {
    if (drawing !== session) return reply(410);
    if (!update || !/^[a-f\d]{32}$/.test(update.writer)) return reply(400);
    if (session.writer !== update.writer) return reply(409);
    if (session.state.complete) return reply(update.complete === true ? 200 : 409,
      update.complete === true ? phoneState(session) : '');
    if ((update.importVersion ?? 0) !== session.state.importVersion) return reply(412);

    const { viewport, image, complete } = update;
    if (!viewport || ![viewport.x, viewport.y, viewport.size].every(Number.isFinite) ||
        viewport.x < 0 || viewport.y < 0 || viewport.size < 0.19 || viewport.size > 1 ||
        viewport.x + viewport.size > 1.001 || viewport.y + viewport.size > 1.001) return reply(400);
    if (image !== undefined && (typeof image !== 'string' || !/^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+=*$/.test(image))) {
      return reply(400);
    }
    if (session.state.startedAt === null && update.started === true) {
      updateState(session, { started: true, startedAt: Date.now() });
    }
    if (complete === true) {
      const bytes = pngBytes(image);
      if (!bytes) return reply(400, '完成した絵をPNGにできませんでした。');
      if (!getToken() && session.state.registration !== 'restore') {
        return reply(422, '作品番号の受付にはスタッフ設定が必要です。絵は残っています。');
      }
      if (!session.state.card) {
        if (!session.state.started) updateState(session, { started: true, startedAt: Date.now() });
        const reservation = reserveNumber(session, true);
        if (reservation) await reservation;
        if (!session.state.card && !session.working) {
          return reply(422, session.state.numberError || 'GitHubで作品番号を確保できませんでした。');
        }
      }
      if (session.working) return reply(423, '作品番号を確認しています。少し待ってから完成を押してください。');
      if (session.state.registration === 'restore' && !session.state.recovered) {
        return reply(422, session.state.card + '番の元のPNGをPCの「スタッフ用」から読み込んでください。');
      }
      if (session.state.registration === 'reserve') {
        session.working = true;
        try {
          if (!getToken()) throw new Error('PCの「スタッフ用」で、同じ番号のトークン設定をしてください。');
          const workSource = await drawingSource(bytes);
        const upload = await prepareUpload(new Blob([bytes], { type: 'image/png' }));
          const card = await submitDrawing(getToken(), upload, session.id, session.state.card);
          if (card !== session.state.card) throw new Error('作品番号を確認できませんでした。');
          session.state.registration = 'registered';
        session.state.workSource = workSource;
          session.state.drawingFile = workshopFolder + 'assets/' + card + '/drawing.png';
        } catch (error) {
          return reply(422, error.message || 'GitHubに絵を保存できませんでした。');
        } finally {
          session.working = false;
        }
      }
    }
    const changes = { viewport, connected: true, complete: complete === true };
    const tools = validateTools(update.tools);
    if (tools) changes.tools = tools;
    const command = session.state.control;
    if (command && (complete === true || update.controlResult?.id === command.id)) {
      changes.control = null;
      changes.controlError = complete === true ? '' : String(update.controlResult?.error ?? '').slice(0, 240);
    }
    if (image !== undefined) changes.image = image;
    if (complete === true) {
      changes.registration = session.state.registration;
      changes.drawingFile = session.state.drawingFile;
      changes.workSource = session.state.workSource;
    }
    updateState(session, changes, changes.control === null ? {} : undefined);
    if (complete === true) allowRanking(session);
    else reserveNumber(session);
    return complete === true ? reply(200, phoneState(session))
      : reply(204);
  }

  function queueControl(session, input) {
    const { connected, complete, control, tools } = session.state;
    if (!connected || complete || !tools) return reply(409, 'スマホの描画画面を開いてください。');
    if (control) return reply(423, 'スマホに操作を反映しています。');
    const { action, value } = input ?? {};
    const allowed = {
      template: () => drawingTemplates.some((template) => template.name === value) && tools.templates < templateLimit,
      move: () => typeof value === 'boolean' && (tools.templates > 0 || tools.canMove),
      color: () => validColor(value),
      width: () => validWidth(value),
      complete: () => tools.ink,
    };
    if (!Object.hasOwn(allowed, action) || !allowed[action]()) return reply(400, '今の絵にはこの操作を使えません。');
    updateState(session, { control: { id: key(), action, value }, controlError: '' }, {});
    return reply(204);
  }

  const listeners = new Set();
  const notify = (topic, changes) => { for (const listener of listeners) listener(topic, changes); };

  function pairingState() {
    const { id: session, state: { connected, complete } } = drawing;
    return { session, connected, complete, claimed: Boolean(drawing.writer) };
  }

  function phoneState(session) {
    const { card, registration, importVersion, numberStatus, control, workSource } = session.state;
    return { card, registration, importVersion, numberStatus, control, workSource, staffReady: Boolean(getToken()) };
  }

  function updateState(session, changes, phoneUpdate) {
    const pairingChanged = (changes.connected !== undefined && changes.connected !== session.state.connected)
      || (changes.complete !== undefined && changes.complete !== session.state.complete);
    Object.assign(session.state, changes);
    notify('monitor', changes);
    if (pairingChanged) notify('pairing', pairingState());
    if (phoneUpdate) notify('phone', { ...phoneState(session), ...phoneUpdate });
  }

  function connect(writer) {
    if (!validId.test(writer)) return reply(400);
    if (drawing.writer && drawing.writer !== writer) return reply(409);
    drawing.writer = writer;
    if (drawing.state.complete) allowRanking(drawing);
    else if (!drawing.state.connected) updateState(drawing, { connected: true });
    return reply(200, { ...drawing.state, ...phoneState(drawing) });
  }

  function resetConnection() {
    if (drawing.working) return reply(423, '受付の処理中です。少し待ってください。');
    if (drawing.state.complete) return reply(409, '「次のおえかき」から始めてください。');
    drawing.writer = null;
    notify('reset', drawing.id);
    Object.assign(drawing.state, { connected: false, control: null, controlError: '' });
    notify('monitor', { control: null, controlError: '' });
    notify('pairing', pairingState());
    return reply(204);
  }

  function nextDrawing() {
    if (drawing.working) return reply(423, '受付の処理中です。少し待ってください。');
    if (!drawing.state.complete) return reply(409, '描きかけの絵を続けるには「接続用QRを作り直す」を押してください。');
    drawing = newDrawing();
    notify('new', drawing.id);
    notify('pairing', pairingState());
    return reply(204);
  }

  return {
    get session() { return drawing.id; },
    checkpoint() {
      return { id: drawing.id, state: drawing.state, writer: drawing.writer, sourceSha: drawing.sourceSha };
    },
    get hasToken() { return Boolean(getToken()); },
    isWriter(session, writer) {
      return session === drawing.id && !drawing.state.phoneEnded && Boolean(drawing.writer) && drawing.writer === writer;
    },
    disconnect(session, writer) {
      if (session === drawing.id && drawing.writer === writer && drawing.state.connected && !drawing.state.complete) {
        updateState(drawing, { connected: false });
      }
    },
    snapshot(topic) {
      if (topic === 'pairing') return pairingState();
      if (topic === 'phone') return { ...phoneState(drawing), image: drawing.state.image };
      return { ...drawing.state };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    phone(session, action, writer, input) {
      if (action === 'ranking') return syncRanking(session, writer, input);
      if (session !== drawing.id || drawing.state.phoneEnded) return reply(410);
      if (action === 'finish') {
        if (!drawing.writer || drawing.writer !== writer) return reply(403);
        if (!drawing.state.complete) return reply(409, '作品を完成させてから接続を終了してください。');
        updateState(drawing, { connected: false, phoneEnded: true });
        notify('finished');
        return reply(204);
      }
      if (action === 'connect') return connect(writer);
      if (action === 'number' && drawing.writer && drawing.writer === writer) return chooseNumber(drawing, input?.card);
      if (action === 'update' && writer === input?.writer) return receiveUpdate(drawing, input);
      return reply(400);
    },
    staff(session, action, input) {
      if (session !== drawing.id) return reply(410);
      if (action === 'ranking-access') {
        const access = rankingSessions.get(session);
        return access?.expires > Date.now()
          ? reply(200, { writer: access.writer }) : reply(403, 'この作品の会場ランキングを開けません。');
      }
      if (action === 'number') return chooseNumber(drawing, input?.card);
      if (action === 'register') return registerCard(drawing, input);
      if (action === 'import') return importDrawing(drawing, input);
      if (action === 'new') return nextDrawing();
      if (action === 'reset') return resetConnection();
      if (action === 'control') return queueControl(drawing, input);
      return reply(404);
    },
  };
}

async function drawingSource(bytes) {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

function validColor(value) {
  return typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value);
}

function validWidth(value) {
  return Number.isInteger(value) && value >= 3 && value <= 65;
}

function validateTools(tools) {
  if (!tools || !validColor(tools.color) || !validWidth(tools.width) ||
      !Number.isInteger(tools.templates) || tools.templates < 0 || tools.templates > templateLimit ||
      typeof tools.moving !== 'boolean' || typeof tools.ink !== 'boolean') return null;
  const { color, width, templates, moving, ink } = tools;
  return { color, width, templates, moving, ink, canMove: tools.canMove === true };
}
