export function cardNumber(query) {
  const value = query.get('id') || query.get('model') || '';
  return /^(?:0?[1-9]|[1-9]\d|100)$/.test(value) ? value.padStart(2, '0') : null;
}
export const slot = cardNumber(new URLSearchParams(location.search));

import { workCatalog } from '../work-catalog.js';
export { workCatalog };
export async function currentWork() {
  return (await workCatalog())[slot];
}
export function asset(name, version, number = slot) {
  return '../assets/' + number + '/' + name + (version ? '?v=' + encodeURIComponent(version) : '');
}
