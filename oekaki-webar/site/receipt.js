const receiptKey = 'oekaki-webar:submitted-card';
const drawingKey = 'oekaki-webar:game-drawing';

export function readReceipt() {
  try {
    return sessionStorage.getItem(receiptKey);
  } catch {
    return null;
  }
}

export function saveReceipt(card, templateName, canvas) {
  try {
    sessionStorage.removeItem(drawingKey);
    sessionStorage.setItem(receiptKey, card);
    if (canvas) {
      const preview = document.createElement('canvas');
      const scale = Math.min(1, 256 / Math.max(canvas.width, canvas.height));
      preview.width = Math.max(1, Math.round(canvas.width * scale));
      preview.height = Math.max(1, Math.round(canvas.height * scale));
      preview.getContext('2d').drawImage(canvas, 0, 0, preview.width, preview.height);
      sessionStorage.setItem(drawingKey, JSON.stringify({ card, name: templateName, image: preview.toDataURL() }));
    }
  } catch {
    // The current page can still show the receipt when storage is blocked.
  }
}

export function readGameDrawing(card) {
  try {
    const drawing = JSON.parse(sessionStorage.getItem(drawingKey));
    if (drawing?.card === card && card === readReceipt() && drawing.image?.startsWith('data:image/png;base64,'))
      return drawing;
  } catch {
    // Cards submitted before game artwork was introduced have no preview.
  }
  return null;
}

export function clearReceipt() {
  try {
    sessionStorage.removeItem(receiptKey);
    sessionStorage.removeItem(drawingKey);
  } catch {
    // There is no accessible receipt to clear when storage is blocked.
  }
}
