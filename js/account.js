// Accounts and sync, with Firebase Authentication + Cloud Firestore.
//
// Signed in, the app keeps working on its local copy (js/storage.js) and this module:
//   - pushes every change to users/{uid} (profile) and users/{uid}/days/{day} (food log),
//   - listens for changes made on the person's other devices and applies them locally,
//   - on the first sign-in on a device, moves the guest's data into the account.
// firestore.rules makes sure each person can only ever read and write their own data.

import { firebaseConfig } from './firebase-config.js';
import { store, useScope, applyRemote, guestData, hasGuestData, clearScope } from './storage.js';
import { diffLog, mergeGuestIntoAccount, describeMerge, plain } from './sync-merge.js';
import { dayKey, shiftDay } from './tracker.js';

const SDK = '../vendor/firebase/13.4.0';

// Local testing against the Firebase emulators: http://localhost:8080/?emulator
const EMULATOR = new URLSearchParams(location.search).has('emulator') && ['localhost', '127.0.0.1'].includes(location.hostname);
// Test mode always uses a stand-in project, never the real one.
const config = EMULATOR ? { apiKey: 'demo-key', authDomain: 'localhost', projectId: 'demo-foodgrader', appId: 'demo' } : firebaseConfig;

export const accountsEnabled = () => Boolean(config);

let fb = null; // the loaded SDK modules: { app, auth, firestore }
let app = null;
let auth = null;
let db = null;
let user = null;
let unsubscribers = [];
let lastLog = {};
let pending = 0;
let status = { state: 'idle', message: '' }; // idle | syncing | saved | offline | error
let handlers = { onUser() {}, onData() {}, onStatus() {}, onMoved() {} };

const setStatus = (state, message = '') => { status = { state, message }; handlers.onStatus(status); };
export const syncStatus = () => status;
export const currentUser = () => user;

async function loadSdk() {
  if (fb) return fb;
  const [appMod, authMod, firestoreMod] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
  ]);
  fb = { app: appMod, auth: authMod, firestore: firestoreMod };
  return fb;
}

/** Start Firebase (if configured). handlers: { onUser(user), onData(), onStatus(status), onMoved(text) } */
export async function initAccount(h) {
  handlers = { ...handlers, ...h };
  if (!config) return;
  await loadSdk();
  app = fb.app.initializeApp(config);
  auth = fb.auth.getAuth(app);
  if (EMULATOR) fb.auth.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  window.addEventListener('online', () => { if (user && status.state === 'offline') setStatus(pending ? 'syncing' : 'saved'); });
  window.addEventListener('offline', () => { if (user) setStatus('offline'); });
  fb.auth.onAuthStateChanged(auth, async (u) => {
    if (u && user?.uid === u.uid) return;
    if (user) await stopSync();
    user = u;
    if (u) startSync(u); // loads in the background; the screen updates as data arrives
    handlers.onUser(u);
    handlers.onData();
  });
}

function openDb() {
  const { initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator } = fb.firestore;
  let instance;
  try {
    // An offline cache: changes made without a connection are saved and sent later.
    instance = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  } catch {
    instance = getFirestore(app);
  }
  if (EMULATOR) {
    try { connectFirestoreEmulator(instance, '127.0.0.1', 8085); } catch { /* already connected */ }
  }
  return instance;
}

// ------------------------------------------------------------------ push ----
const FIELD_NAMES = { log: 'food log', list: 'shopping list', 'my-foods': 'saved labels', 'calorie-target': 'calorie target', goals: 'custom goals' };
const READ_LOCAL = { log: () => store.log, list: () => store.list, 'my-foods': () => store.myFoods, 'calorie-target': () => store.calorieTarget, goals: () => store.goals };

// Changes the account refused (e.g. database rules not updated yet). Until a later change
// is accepted, they are kept on this device and NOT overwritten by the account's copy:
// a refused save must never make someone's data disappear.
const refused = new Set();
const lastSent = {}; // field -> the value most recently sent (restored if the account refuses it)
export const refusedFields = () => [...refused].map((f) => FIELD_NAMES[f]);

function errorText() {
  return `Your account didn’t accept the latest change to your ${refusedFields().join(' and ')}. It’s kept on this device; tap “Try again” later.`;
}

function track(promise, field) {
  pending++;
  setStatus(navigator.onLine === false ? 'offline' : 'syncing');
  promise.then(() => {
    pending--;
    refused.delete(field);
    if (!pending) setStatus(refused.size ? 'error' : 'saved', refused.size ? errorText() : '');
  }, (err) => {
    pending--;
    if (err?.code === 'permission-denied') {
      refused.add(field);
      // Firestore rolls a refused write back in its cache (and may already have told us so);
      // put back exactly what this device sent.
      if (field in lastSent) applyRemote(field, lastSent[field]);
      handlers.onData();
      setStatus('error', errorText());
    } else {
      setStatus('error', `Not saved to your account: ${err?.message || err}`);
    }
  });
}

/** Send everything the account refused again (e.g. after the database rules were fixed). */
export function retryRefused() {
  for (const field of [...refused]) {
    if (field === 'log') lastLog = {}; // resend every day
    push(field, READ_LOCAL[field]());
  }
}

function push(field, value) {
  if (!user || !db) return;
  lastSent[field] = plain(value);
  const { doc, setDoc, deleteDoc, serverTimestamp } = fb.firestore;
  const uid = user.uid;
  if (field === 'log') {
    const { changed, removed } = diffLog(lastLog, value);
    for (const day of changed) {
      track(setDoc(doc(db, 'users', uid, 'days', day), { entries: plain(value[day]), updatedAt: serverTimestamp() }), 'log');
    }
    for (const day of removed) track(deleteDoc(doc(db, 'users', uid, 'days', day)), 'log');
    lastLog = plain(value);
    return;
  }
  const name = { list: 'list', 'my-foods': 'myFoods', 'calorie-target': 'calorieTarget', goals: 'goals' }[field];
  track(setDoc(doc(db, 'users', uid), { [name]: plain(value), updatedAt: serverTimestamp() }, { merge: true }), field);
}

// ------------------------------------------------------------------ pull ----
function startSync(u) {
  db = openDb();
  useScope(u.uid, push);
  lastLog = store.log;
  setStatus('syncing');
  const { doc, collection, query, where, documentId, onSnapshot } = fb.firestore;
  const profileRef = doc(db, 'users', u.uid);
  const oldest = shiftDay(dayKey(), -90);
  const daysQuery = query(collection(db, 'users', u.uid, 'days'), where(documentId(), '>=', oldest));

  // Resolves once both listeners have heard from the server (or the cache, when offline).
  let gotProfile;
  let gotDays;
  const ready = Promise.all([new Promise((r) => { gotProfile = r; }), new Promise((r) => { gotDays = r; })]);
  let account = { log: {}, list: [], myFoods: [], calorieTarget: null, goals: [] };

  unsubscribers.push(onSnapshot(profileRef, { includeMetadataChanges: true }, (snap) => {
    const data = snap.data() || {};
    account = { ...account, list: data.list || [], myFoods: data.myFoods || [], calorieTarget: data.calorieTarget ?? null, goals: data.goals || [] };
    if (!snap.metadata.fromCache || navigator.onLine === false) gotProfile();
    if (snap.metadata.hasPendingWrites) return; // our own change, already applied locally
    applyIfChanged('list', account.list, store.list);
    applyIfChanged('my-foods', account.myFoods, store.myFoods);
    applyIfChanged('goals', account.goals, store.goals);
    if (account.calorieTarget != null) applyIfChanged('calorie-target', account.calorieTarget, store.calorieTarget);
    handlers.onData();
  }, (err) => setStatus('error', `Couldn’t load your account: ${err.message}`)));

  unsubscribers.push(onSnapshot(daysQuery, { includeMetadataChanges: true }, (snap) => {
    const log = {};
    for (const d of snap.docs) log[d.id] = d.data().entries || [];
    account = { ...account, log };
    if (!snap.metadata.fromCache || navigator.onLine === false) gotDays();
    if (snap.metadata.hasPendingWrites) return;
    if (applyIfChanged('log', log, store.log)) lastLog = plain(log);
    handlers.onData();
  }, (err) => setStatus('error', `Couldn’t load your food log: ${err.message}`)));

  // First sign-in on this device with guest data: move it into the account
  // once the account's own data has arrived (so nothing is overwritten).
  const guest = guestData();
  if (hasGuestData(guest)) {
    Promise.race([ready, new Promise((r) => setTimeout(r, 8000))]).then(() => moveGuestData(u, guest, () => account));
  } else {
    ready.then(() => { if (user?.uid === u.uid && !pending) setStatus('saved'); });
  }
}

function moveGuestData(u, guest, getAccount) {
  {
    if (user?.uid !== u.uid) return; // signed out meanwhile
    const account = getAccount();
    const { data, added } = mergeGuestIntoAccount(account, guest);
    store.log = data.log; // each setter pushes its change to the account
    store.list = data.list;
    store.myFoods = data.myFoods;
    store.goals = data.goals;
    if (data.calorieTarget != null) store.calorieTarget = data.calorieTarget;
    clearScope(null); // the guest copy now lives in the account
    const text = describeMerge(added);
    if (text) handlers.onMoved(`Moved ${text} from this device into your account.`);
    handlers.onData();
  }
}

export const hasUnsavedChanges = () => pending > 0;

function applyIfChanged(field, remote, local) {
  if (refused.has(field)) return false; // keep this device's version until the account accepts it
  if (JSON.stringify(remote) === JSON.stringify(local)) return false;
  applyRemote(field, remote);
  return true;
}

async function stopSync() {
  for (const off of unsubscribers) off();
  unsubscribers = [];
  const uid = user?.uid;
  // A shared phone shouldn't keep someone else's food log: forget the local copy and cache.
  if (uid) clearScope(uid);
  useScope(null);
  if (db) {
    const old = db;
    db = null;
    try {
      await fb.firestore.terminate(old);
      await fb.firestore.clearIndexedDbPersistence(old);
    } catch { /* another tab still has it open: it is cleared when that tab closes */ }
  }
  pending = 0;
  refused.clear();
  setStatus('idle');
}

// --------------------------------------------------------------- actions ----
export async function signInWithGoogle() {
  const provider = new fb.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    await fb.auth.signInWithPopup(auth, provider);
  } catch (err) {
    if (err?.code === 'auth/popup-blocked') return fb.auth.signInWithRedirect(auth, provider);
    throw err;
  }
}

export const signInWithEmail = (email, password) => fb.auth.signInWithEmailAndPassword(auth, email.trim(), password);
export const createAccount = (email, password) => fb.auth.createUserWithEmailAndPassword(auth, email.trim(), password);
export const resetPassword = (email) => fb.auth.sendPasswordResetEmail(auth, email.trim());
export const signOutUser = () => fb.auth.signOut(auth);

/** Delete everything stored for this person, then the account itself. */
export async function deleteAccount() {
  const u = auth.currentUser;
  if (!u) return;
  // Firebase only deletes accounts that signed in within the last few minutes. Check first,
  // so we never delete the data and then fail to delete the account.
  const lastSignIn = Date.parse(u.metadata.lastSignInTime || 0);
  if (!(Date.now() - lastSignIn < 4 * 60 * 1000)) {
    throw Object.assign(new Error('recent sign-in needed'), { code: 'auth/requires-recent-login' });
  }
  const { collection, getDocs, deleteDoc, doc } = fb.firestore;
  const days = await getDocs(collection(db, 'users', u.uid, 'days'));
  await Promise.all(days.docs.map((d) => deleteDoc(d.ref)));
  await deleteDoc(doc(db, 'users', u.uid));
  await fb.auth.deleteUser(u); // may ask for a recent sign-in (auth/requires-recent-login)
}
