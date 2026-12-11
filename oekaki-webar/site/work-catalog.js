const workshop = 'https://met-achievements.github.io/The-9th-ITAMI-Workshop-March-/oekaki-webar/';

export function publishedWorkLink(card, mode = '3d', { paired = false } = {}) {
  const target = new URL(mode === 'ar' ? 'v/ar.html' : 'v/', workshop);
  target.searchParams.set('id', card);
  if (mode === '3d') target.searchParams.set('view', '3d');
  if (mode === 'ar' && paired) target.searchParams.set('paired', '1');
  return target.href;
}

export async function workCatalog(signal) {
  const url = new URL('./catalog.json', import.meta.url);
  url.searchParams.set('t', Math.floor(Date.now() / 15000));
  const response = await fetch(url, { cache: 'no-store', signal });
  if (!response.ok) throw new Error('catalog');
  return response.json();
}

export function watchWorkshopWork(card, source, onChange) {
  const controller = new AbortController();
  let timer;
  let checking = false;
  let previous = 'pending';
  const { signal } = controller;

  async function check() {
    if (signal.aborted || checking) return;
    clearTimeout(timer);
    checking = true;
    try {
      if (!document.hidden) {
        const work = (await workCatalog(signal))[card];
        if (signal.aborted) return;
        const state = work && (!source || work.source === source) ? work.state : 'pending';
        if (state !== previous) {
          previous = state;
          onChange(state);
        }
      }
    } catch { /* The published catalog can be unavailable while Pages is being updated. */ }
    finally {
      checking = false;
      if (!signal.aborted && previous !== 'ready') timer = setTimeout(check, 15000);
    }
  }

  const resume = () => { if (!document.hidden && previous !== 'ready') check(); };
  document.addEventListener('visibilitychange', resume, { signal });
  window.addEventListener('online', resume, { signal });
  check();
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}
