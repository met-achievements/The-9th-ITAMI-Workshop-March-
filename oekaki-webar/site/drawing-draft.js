const tabKey = 'oekaki-webar:drawing-draft';
const storeName = 'drawing';

export function openDrawingDraft(newId, slot = tabKey) {
  let id;
  try {
    id = sessionStorage.getItem(slot) || newId;
    sessionStorage.setItem(slot, id);
  } catch {
    return null;
  }

  const database = new Promise((resolve) => {
    let request;
    try { request = indexedDB.open('oekaki-workshop-drafts', 1); }
    catch { resolve(null); return; }
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(null);
  });

  async function access(mode, action) {
    const db = await database;
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const transaction = db.transaction(storeName, mode);
        const request = action(transaction.objectStore(storeName));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = transaction.onerror = () => resolve(undefined);
      } catch { resolve(undefined); }
    });
  }

  return {
    read: () => access('readonly', (store) => store.get(id)),
    save: (drawing) => access('readwrite', (store) => store.put(drawing, id)),
    clear: () => access('readwrite', (store) => store.delete(id)),
  };
}
