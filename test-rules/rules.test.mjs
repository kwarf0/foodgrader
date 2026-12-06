// Security rules tests: run against the Firestore emulator with `npm run test:rules`.
// The point: each person can read and write ONLY their own data, and only in the expected shape.
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, collection, getDocs } from 'firebase/firestore';

let env;
let alice;
let bob;
let anon;

const day = (n = 1) => ({ entries: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, name: 'Oats', servings: 1 })) });
const profile = { calorieTarget: 2000, list: [{ id: 'l1', name: 'milk', qty: 1 }], myFoods: [] };

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-foodgrader',
    firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8085 },
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  // Alice already has data (written with rules off, like an existing account).
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/alice'), profile);
    await setDoc(doc(db, 'users/alice/days/2026-12-06'), day(2));
  });
  alice = env.authenticatedContext('alice').firestore();
  bob = env.authenticatedContext('bob').firestore();
  anon = env.unauthenticatedContext().firestore();
});

test('a person can read, change and delete their own data', async () => {
  await assertSucceeds(getDoc(doc(alice, 'users/alice')));
  await assertSucceeds(getDocs(collection(alice, 'users/alice/days')));
  await assertSucceeds(setDoc(doc(alice, 'users/alice/days/2026-12-07'), day(1)));
  await assertSucceeds(updateDoc(doc(alice, 'users/alice'), { calorieTarget: 1800 }));
  await assertSucceeds(setDoc(doc(alice, 'users/alice'), { list: [] }, { merge: true }));
  await assertSucceeds(deleteDoc(doc(alice, 'users/alice/days/2026-12-06')));
  await assertSucceeds(deleteDoc(doc(alice, 'users/alice')));
});

test('a new person can create their own account data', async () => {
  await assertSucceeds(setDoc(doc(bob, 'users/bob'), profile));
  await assertSucceeds(setDoc(doc(bob, 'users/bob/days/2026-12-06'), day(1)));
});

test('nobody can read or change someone else’s data', async () => {
  await assertFails(getDoc(doc(bob, 'users/alice')));
  await assertFails(getDoc(doc(bob, 'users/alice/days/2026-12-06')));
  await assertFails(getDocs(collection(bob, 'users/alice/days')));
  await assertFails(setDoc(doc(bob, 'users/alice'), profile));
  await assertFails(updateDoc(doc(bob, 'users/alice'), { calorieTarget: 1800 }));
  await assertFails(setDoc(doc(bob, 'users/alice/days/2026-12-07'), day(1)));
  await assertFails(deleteDoc(doc(bob, 'users/alice/days/2026-12-06')));
  await assertFails(deleteDoc(doc(bob, 'users/alice')));
});

test('signed-out visitors can read and write nothing', async () => {
  await assertFails(getDoc(doc(anon, 'users/alice')));
  await assertFails(getDocs(collection(anon, 'users/alice/days')));
  await assertFails(setDoc(doc(anon, 'users/anon'), profile));
  await assertFails(getDocs(collection(anon, 'users')));
});

test('no one can list all users or use any other collection', async () => {
  await assertFails(getDocs(collection(alice, 'users')));
  await assertFails(getDoc(doc(alice, 'admin/settings')));
  await assertFails(setDoc(doc(alice, 'anything/x'), { a: 1 }));
  await assertFails(setDoc(doc(alice, 'users/alice/secrets/x'), { a: 1 }));
});

test('profile data must have the expected shape', async () => {
  const ref = doc(alice, 'users/alice');
  await assertFails(setDoc(ref, { ...profile, isAdmin: true })); // unknown field
  await assertFails(setDoc(ref, { calorieTarget: 50 })); // out of range
  await assertFails(setDoc(ref, { calorieTarget: '2000' })); // not a number
  await assertFails(setDoc(ref, { list: 'milk' })); // not a list
  await assertFails(setDoc(ref, { list: Array.from({ length: 301 }, (_, i) => ({ id: String(i) })) })); // too long
  await assertFails(setDoc(ref, { myFoods: Array.from({ length: 51 }, () => ({})) }));
  await assertSucceeds(setDoc(ref, { list: Array.from({ length: 300 }, (_, i) => ({ id: String(i) })) }));
  // Custom goals: a list of at most 20.
  const goal = (i) => ({ id: `custom-${i}`, name: 'Gym days', weights: { proteins: 3 }, alwaysCountProtein: true, targets: { proteins: 120 } });
  await assertSucceeds(setDoc(ref, { goals: Array.from({ length: 20 }, (_, i) => goal(i)) }, { merge: true }));
  await assertFails(setDoc(ref, { goals: Array.from({ length: 21 }, (_, i) => goal(i)) }, { merge: true }));
  await assertFails(setDoc(ref, { goals: 'gym' }, { merge: true }));
});

test('food log days must be named by date and hold a list of at most 200 entries', async () => {
  await assertFails(setDoc(doc(alice, 'users/alice/days/today'), day(1)));
  await assertFails(setDoc(doc(alice, 'users/alice/days/2026-12-06'), { entries: 'oats' }));
  await assertFails(setDoc(doc(alice, 'users/alice/days/2026-12-06'), { ...day(1), extra: 1 }));
  await assertFails(setDoc(doc(alice, 'users/alice/days/2026-12-06'), day(201)));
  await assertSucceeds(setDoc(doc(alice, 'users/alice/days/2026-12-06'), day(200)));
});
