import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffLog, mergeGuestIntoAccount, describeMerge, friendlyAuthError, plain } from '../js/sync-merge.js';

const e = (id, time = '2026-12-06T12:00:00Z') => ({ id, time, name: `food ${id}` });

test('diffLog finds changed, new and removed days', () => {
  const before = { '2026-12-04': [e('a')], '2026-12-05': [e('b')], '2026-12-06': [e('c')] };
  const after = { '2026-12-05': [e('b')], '2026-12-06': [e('c'), e('d')], '2026-12-07': [e('x')] };
  assert.deepEqual(diffLog(before, after), { changed: ['2026-12-06', '2026-12-07'], removed: ['2026-12-04'] });
  assert.deepEqual(diffLog(after, after), { changed: [], removed: [] });
});

test('plain() drops what the database can’t store', () => {
  assert.deepEqual(plain({ a: 1, b: undefined, c: [1, undefined], d: NaN }), { a: 1, c: [1, null], d: null });
  assert.equal(plain(undefined), null);
});

test('guest data merges into an account without losing or doubling anything', () => {
  const account = {
    log: { '2026-12-06': [e('a', '2026-12-06T08:00:00Z')] },
    list: [{ id: 'l1', name: 'Oats' }],
    myFoods: [{ name: 'Granola', code: '0001234' }],
    calorieTarget: 1800,
  };
  const guest = {
    log: {
      '2026-12-06': [e('a', '2026-12-06T08:00:00Z'), e('b', '2026-12-06T07:00:00Z')], // 'a' is already in the account
      '2026-12-05': [e('c')],
    },
    list: [{ id: 'l1', name: 'Oats' }, { id: 'l2', name: 'milk' }],
    myFoods: [{ name: 'granola bar', code: '1234' }, { name: 'Apple' }], // same barcode as the account's: skipped
    calorieTarget: 2500,
  };
  const { data, added } = mergeGuestIntoAccount(account, guest);
  assert.deepEqual(data.log['2026-12-06'].map((x) => x.id), ['b', 'a']); // in time order
  assert.deepEqual(data.log['2026-12-05'].map((x) => x.id), ['c']);
  assert.deepEqual(data.list.map((x) => x.id), ['l1', 'l2']);
  assert.deepEqual(data.myFoods.map((x) => x.name), ['Granola', 'Apple']);
  assert.equal(data.calorieTarget, 1800); // the account's own setting wins
  assert.deepEqual(added, { entries: 2, days: 2, items: 1, foods: 1, goals: 0 });
  assert.equal(describeMerge(added), '2 foods on 2 days, 1 list item and 1 saved label');
});

test('custom goals merge by id', () => {
  const g = (id) => ({ id, name: id });
  const { data, added } = mergeGuestIntoAccount({ goals: [g('custom-a')] }, { log: {}, list: [], myFoods: [], goals: [g('custom-a'), g('custom-b')] });
  assert.deepEqual(data.goals.map((x) => x.id), ['custom-a', 'custom-b']);
  assert.equal(added.goals, 1);
  assert.equal(describeMerge(added), '1 custom goal');
});

test('a new account adopts the guest’s calorie target; empty guests merge nothing', () => {
  const { data } = mergeGuestIntoAccount({}, { log: {}, list: [], myFoods: [], calorieTarget: 2200 });
  assert.equal(data.calorieTarget, 2200);
  const none = mergeGuestIntoAccount({ log: { '2026-12-06': [e('a')] } }, { log: {}, list: [], myFoods: [] });
  assert.equal(describeMerge(none.added), '');
  assert.equal(describeMerge({ entries: 1, days: 1, items: 0, foods: 0 }), '1 food on 1 day');
});

test('sign-in errors read as plain English, never leaking which emails have accounts', () => {
  const wrong = friendlyAuthError({ code: 'auth/wrong-password' });
  assert.equal(friendlyAuthError({ code: 'auth/user-not-found' }), wrong);
  assert.equal(friendlyAuthError({ code: 'auth/invalid-credential' }), wrong);
  assert.match(friendlyAuthError({ code: 'auth/weak-password' }), /at least 6/);
  assert.match(friendlyAuthError({ code: 'auth/unknown-thing' }), /auth\/unknown-thing/);
});
