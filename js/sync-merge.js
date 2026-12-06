// Pure helpers for syncing with an account (no Firebase, no DOM), so they can be unit-tested.

const bare = (c) => String(c || '').replace(/\D/g, '').replace(/^0+/, '');
const byId = (items) => new Map(items.map((x) => [x.id, x]));

/**
 * Firestore stores plain JSON-like data: no `undefined`, no functions, no NaN.
 * Round-tripping through JSON gives exactly what will be stored (and read back).
 */
export const plain = (value) => JSON.parse(JSON.stringify(value ?? null));

/** Which days changed between two logs: { changed: [day], removed: [day] }. */
export function diffLog(before, after) {
  const changed = [];
  const removed = [];
  for (const [day, entries] of Object.entries(after)) {
    if (JSON.stringify(entries) !== JSON.stringify(before[day])) changed.push(day);
  }
  for (const day of Object.keys(before)) if (!(day in after)) removed.push(day);
  return { changed: changed.sort(), removed: removed.sort() };
}

/**
 * Move the data a guest built up on this device into their account, without losing or
 * doubling anything: log entries and list items are matched by id, saved labels by
 * barcode (else by name). The account keeps its own calorie target if it has one.
 * Returns { data, added: { entries, days, items, foods } }.
 */
export function mergeGuestIntoAccount(account, guest) {
  const log = { ...plain(account.log || {}) };
  let entries = 0;
  const days = new Set();
  for (const [day, guestEntries] of Object.entries(guest.log || {})) {
    const mine = byId(log[day] || []);
    const fresh = guestEntries.filter((e) => !mine.has(e.id));
    if (!fresh.length) continue;
    log[day] = [...(log[day] || []), ...plain(fresh)].sort((a, b) => String(a.time).localeCompare(String(b.time)));
    entries += fresh.length;
    days.add(day);
  }

  const listIds = byId(account.list || []);
  const newItems = (guest.list || []).filter((x) => !listIds.has(x.id));
  const list = [...plain(account.list || []), ...plain(newItems)];

  const key = (f) => (bare(f.code) ? `code:${bare(f.code)}` : `name:${String(f.name || '').trim().toLowerCase()}`);
  const known = new Set((account.myFoods || []).map(key));
  const newFoods = (guest.myFoods || []).filter((f) => !known.has(key(f)));
  const myFoods = [...plain(account.myFoods || []), ...plain(newFoods)].slice(0, 50);

  const goalIds = new Set((account.goals || []).map((g) => g.id));
  const newGoals = (guest.goals || []).filter((g) => !goalIds.has(g.id));
  const goals = [...plain(account.goals || []), ...plain(newGoals)].slice(0, 20);

  const calorieTarget = account.calorieTarget ?? guest.calorieTarget ?? null;
  return {
    data: { log, list, myFoods, calorieTarget, goals },
    added: { entries, days: days.size, items: newItems.length, foods: newFoods.length, goals: newGoals.length },
  };
}

/** "3 foods on 2 days, 1 list item and 1 saved label" — or '' if nothing moved. */
export function describeMerge(added) {
  const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const parts = [];
  if (added.entries) parts.push(`${n(added.entries, 'food')} on ${n(added.days, 'day')}`);
  if (added.items) parts.push(n(added.items, 'list item'));
  if (added.foods) parts.push(n(added.foods, 'saved label'));
  if (added.goals) parts.push(n(added.goals, 'custom goal'));
  if (!parts.length) return '';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** Plain-English messages for Firebase sign-in errors. */
export function friendlyAuthError(err) {
  const code = String(err?.code || '');
  const messages = {
    'auth/invalid-credential': 'That email and password don’t match an account. Check them, or create an account.',
    'auth/wrong-password': 'That email and password don’t match an account. Check them, or create an account.',
    'auth/user-not-found': 'That email and password don’t match an account. Check them, or create an account.',
    'auth/invalid-email': 'That doesn’t look like an email address.',
    'auth/missing-password': 'Type a password.',
    'auth/weak-password': 'Use a password of at least 6 characters.',
    'auth/email-already-in-use': 'There’s already an account with that email. Sign in instead, or reset the password.',
    'auth/too-many-requests': 'Too many tries. Wait a few minutes, or reset your password.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/popup-closed-by-user': 'Google sign-in was closed before it finished.',
    'auth/cancelled-popup-request': 'Google sign-in was closed before it finished.',
    'auth/popup-blocked': 'Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.',
    'auth/unauthorized-domain': 'Sign-in isn’t allowed from this web address yet. (Add it under Authentication → Settings → Authorized domains.)',
    'auth/operation-not-allowed': 'This sign-in method isn’t turned on yet. (Enable it under Authentication → Sign-in method.)',
    'auth/requires-recent-login': 'For your safety, sign out, sign in again, and then try that once more.',
  };
  return messages[code] || `Something went wrong (${code || err?.message || 'unknown error'}). Try again.`;
}
