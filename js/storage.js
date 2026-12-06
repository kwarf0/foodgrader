// What FoodGrader saves, kept in this browser's localStorage.
//
// Signed out ("guest"), the food log, shopping list, saved labels and calorie target live only
// on this device. Signed in, the same keys are kept per account (a local copy, so the app works
// offline and stays fast) and every change is reported to the sync layer (js/account.js),
// which saves it to the person's account in Firebase.

let scope = 'guest'; // 'guest' or a Firebase user id
let onWrite = null; // (field, value) => void, set by the sync layer while signed in
let quiet = false; // true while applying data that came FROM the account (don't echo it back)

const SYNCED = ['log', 'list', 'my-foods', 'calorie-target', 'goals'];
const keyFor = (field, who = scope) => (who === 'guest' ? `foodgrader-${field}` : `foodgrader-u-${who}-${field}`);

const read = (field, fallback, who) => {
  try {
    const value = JSON.parse(localStorage.getItem(keyFor(field, who)));
    return value ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (field, value) => {
  localStorage.setItem(keyFor(field), JSON.stringify(value));
  if (onWrite && !quiet && SYNCED.includes(field)) onWrite(field, value);
};

export const store = {
  // Device settings: never synced (the USDA key stays on the device that has it).
  get usdaKey() { return localStorage.getItem('foodgrader-usda-key') || ''; },
  set usdaKey(v) { if (v) localStorage.setItem('foodgrader-usda-key', v); else localStorage.removeItem('foodgrader-usda-key'); },
  // Synced with the account when signed in.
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
  /** Custom goals: [{ id, name, weights, alwaysCountProtein, targets }] (checked by sanitizeGoals before use) */
  get goals() { return read('goals', []); },
  set goals(list) { write('goals', list); },
};

/** Whose data the store reads and writes now: null for a guest, else the user id. */
export function useScope(uid, syncHook = null) {
  scope = uid || 'guest';
  onWrite = uid ? syncHook : null;
}

export const currentScope = () => scope;

/** Apply data from the account to the local copy without sending it back. */
export function applyRemote(field, value) {
  quiet = true;
  try { write(field, value); } finally { quiet = false; }
}

/** The guest data on this device: { log, list, myFoods, calorieTarget } (what an account can adopt). */
export function guestData() {
  return {
    log: read('log', {}, 'guest'),
    list: read('list', [], 'guest'),
    myFoods: read('my-foods', [], 'guest'),
    calorieTarget: read('calorie-target', null, 'guest'),
    goals: read('goals', [], 'guest'),
  };
}

export const hasGuestData = (g = guestData()) => Object.keys(g.log).length > 0 || g.list.length > 0 || g.myFoods.length > 0 || g.goals.length > 0;

/** Forget a scope's local copy (guest data after it moved into an account; an account's copy on sign-out). */
export function clearScope(uid) {
  for (const field of SYNCED) localStorage.removeItem(keyFor(field, uid || 'guest'));
}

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
