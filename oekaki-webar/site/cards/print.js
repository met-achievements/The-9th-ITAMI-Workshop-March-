import { createCardFace, downloadCard, prepareArtwork } from './artwork.js?v=4';

const first = document.getElementById('first'),
  last = document.getElementById('last');
const list = document.getElementById('cards'),
  form = document.getElementById('controls');
const cardsPerPage = 25;
const feedback = document.getElementById('error');
let revision = 0;
const selected = Number(new URLSearchParams(location.search).get('id'));
if (Number.isInteger(selected) && selected >= 1 && selected <= 100) first.value = last.value = selected;
async function draw() {
  const current = ++revision;
  const start = first.valueAsNumber,
    end = last.valueAsNumber;
  last.setCustomValidity(end < start ? '最後の番号を、最初の番号以上にしてください。' : '');
  list.replaceChildren();
  if (!form.checkValidity()) return false;
  feedback.textContent = 'カードを読み込んでいます…';
  try {
    await prepareArtwork();
    const faces = await Promise.all(Array.from({ length: end - start + 1 }, (_, offset) =>
      createCardFace(String(start + offset).padStart(2, '0'))));
    if (current !== revision) return false;
    const fragment = document.createDocumentFragment();
    let page;
    for (let number = start; number <= end; number++) {
      if ((number - start) % cardsPerPage === 0) {
        page = document.createElement('div');
        page.className = 'card-sheet';
        fragment.append(page);
      }
      const id = String(number).padStart(2, '0');
      const card = document.createElement('article');
      card.className = 'printed-card';
      const face = faces[number - start];
      const link = document.createElement('a');
      link.className = 'no-print';
      link.href = '../v/?id=' + id + '&view=3d';
      link.textContent = 'この番号の作品を見る';
      const hint = document.createElement('p');
      hint.className = 'no-print';
      hint.textContent = 'QRを読んでカメラを許可し、このカードの黒い枠全体を映してね。';
      const downloads = document.createElement('div');
      downloads.className = 'card-downloads no-print';
      for (const format of ['png', 'svg']) {
        const save = document.createElement('button');
        save.type = 'button';
        save.textContent = format.toUpperCase() + 'で保存';
        save.setAttribute('aria-label', id + 'のカードを' + save.textContent);
        save.addEventListener('click', async () => {
          save.disabled = true;
          try {
            await downloadCard(face, id, format);
          } catch {
            feedback.textContent = 'カードを保存できませんでした。接続を確認して、もう一度お試しください。';
          } finally {
            save.disabled = false;
          }
        });
        downloads.append(save);
      }
      card.append(face, link, hint, downloads);
      page.append(card);
    }
    list.append(fragment);
    feedback.textContent = '';
    return true;
  } catch {
    if (current === revision) feedback.textContent = 'カードを読み込めませんでした。接続を確認してください。';
    return false;
  }
}
form.addEventListener('input', draw);
form.onsubmit = async (event) => {
  event.preventDefault();
  try {
    if (!(await draw())) return;
    await new Promise(requestAnimationFrame);
    window.print();
  } catch {
    document.getElementById('error').textContent =
      'カードを読み込めませんでした。接続を確認してください。';
  }
};
draw();
