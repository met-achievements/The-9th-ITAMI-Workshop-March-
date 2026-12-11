export function installCardPicker(openers, requestNumber) {
  const dialog = document.getElementById('card-picker');
  const select = document.getElementById('chosen-card');
  const status = document.getElementById('card-picker-status');
  const refresh = document.getElementById('refresh-card-picker');
  const close = document.getElementById('close-card-picker');
  const form = dialog.querySelector('form');
  const apply = form.querySelector('button[type="submit"]');
  let pending = false;

  async function load() {
    pending = true;
    refresh.disabled = apply.disabled = select.disabled = true;
    status.textContent = '空き状況を確認しています…';
    try {
      const { available, card } = await requestNumber();
      select.replaceChildren(new Option('番号を選択', ''), ...available.map((id) => new Option(id + '番', id)));
      if (available.includes(card)) select.value = card;
      status.textContent = available.length ? '使用中の番号は一覧から外れています。' : '現在、空いている番号がありません。';
      select.disabled = available.length === 0;
      apply.disabled = !select.value;
    } catch (error) {
      status.textContent = error.message || '空き状況を確認できませんでした。';
    } finally {
      pending = refresh.disabled = false;
    }
  }

  for (const opener of openers) opener.addEventListener('click', () => {
    if (pending || dialog.open) return;
    dialog.showModal();
    load();
  });
  refresh.addEventListener('click', load);
  close.addEventListener('click', () => dialog.close());
  select.addEventListener('change', () => { apply.disabled = !select.value; });
  dialog.addEventListener('cancel', (event) => {
    if (close.disabled) event.preventDefault();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (pending || !select.value) return;
    pending = true;
    refresh.disabled = apply.disabled = select.disabled = close.disabled = true;
    status.textContent = '作品番号を確保しています…';
    try {
      await requestNumber(select.value);
      dialog.close();
    } catch (error) {
      status.textContent = error.message || '作品番号を確保できませんでした。';
    } finally {
      pending = refresh.disabled = apply.disabled = select.disabled = close.disabled = false;
    }
  });
}
