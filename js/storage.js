// Everything FoodGrader saves lives in this browser's localStorage: no server, no account.

const read = (key, fallback) => {
  try {
    const value = JSON.parse(localStorage.getItem(`foodgrader-${key}`));
    return value ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => localStorage.setItem(`foodgrader-${key}`, JSON.stringify(value));

export const store = {
  get usdaKey() { return localStorage.getItem('foodgrader-usda-key') || ''; },
  set usdaKey(v) { if (v) localStorage.setItem('foodgrader-usda-key', v); else localStorage.removeItem('foodgrader-usda-key'); },
  get myFoods() { return read('my-foods', []); },
  set myFoods(list) { write('my-foods', list); },
  /** Food log: { "2026-12-06": [entry, ...], ... } */
  get log() { return read('log', {}); },
  set log(log) { write('log', log); },
  /** Shopping list: [item, ...] */
  get list() { return read('list', []); },
  set list(items) { write('list', items); },
  get calorieTarget() {
    const n = Number(read('calorie-target', 2000));
    return n >= 500 && n <= 10000 ? n : 2000;
  },
  set calorieTarget(n) { write('calorie-target', Number(n)); },
};

export const bareCode = (c) => String(c || '').replace(/\D/g, '').replace(/^0+/, '');

/** Save a hand-entered (or corrected) label to My foods. One per barcode, else one per name. */
export function saveMyFood(label) {
  const name = String(label.name || '').trim();
  if (!name) return;
  const code = bareCode(label.code);
  const list = store.myFoods.filter((f) => (code
    ? bareCode(f.code) !== code
    : f.name.trim().toLowerCase() !== name.toLowerCase()));
  list.unshift({ ...label, name });
  store.myFoods = list.slice(0, 50);
}
