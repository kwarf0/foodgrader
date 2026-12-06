// Accounts end to end: real sign-up, sign-in, sync and deletion in a browser, against the
// Firebase Auth and Firestore emulators. Run with: npm run e2e:accounts

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PROJECT = 'demo-foodgrader';
const AUTH = 'http://127.0.0.1:9099';
const FIRESTORE = 'http://127.0.0.1:8085';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  try {
    const body = await readFile(join(root, path === '/' ? 'index.html' : path));
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'text/html' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/?emulator`;

// Start clean: no accounts, no data.
await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
await fetch(`${FIRESTORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });

/** Load database rules into the emulator (to replay a project whose rules are out of date). */
async function loadRules(content) {
  const res = await fetch(`${FIRESTORE}/emulator/v1/projects/${PROJECT}:securityRules`, {
    method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }),
  });
  assert.ok(res.ok, `loading rules failed: ${res.status}`);
}
const currentRules = await readFile(join(fileURLToPath(new URL('..', import.meta.url)), 'firestore.rules'), 'utf8');
// The rules as they were before custom goals existed (what the live project had at first).
const rulesWithoutGoals = currentRules
  .replace("'myFoods', 'goals', 'updatedAt'", "'myFoods', 'updatedAt'")
  .replace(/\n\s*&& \(!\('goals' in d\)[^\n]*\);/, ';');

/** Read what the database really holds (as an admin, bypassing the rules). */
async function serverDocs(path) {
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, { headers: { Authorization: 'Bearer owner' } });
  if (res.status === 404) return null;
  return res.json();
}

const browser = await chromium.launch();
const errors = [];
async function device() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => process.env.DEBUG && console.log('  [console]', m.type(), m.text().slice(0, 200)));
  page.on('requestfailed', (r) => process.env.DEBUG && console.log('  [failed]', r.url().slice(0, 120)));
  page.on('dialog', (d) => d.accept());
  await page.route('https://**', (route) => route.abort()); // no outside network: everything below is local
  await page.goto(base);
  return page;
}

let passed = 0;
async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    console.log(`not ok - ${name}\n  ${err.message.split('\n').slice(0, 6).join('\n  ')}`);
    process.exitCode = 1;
  }
}

const until = (page, fn, arg, timeout = 10000) => page.waitForFunction(fn, arg, { timeout });
const openAccount = async (page) => { await page.click('#account-btn'); await page.waitForSelector('#account[open]'); };
const closeAccount = async (page) => { if (await page.locator('#account[open]').count()) await page.click('#account-close'); };
async function signUp(page, email, password = 'secret123', create = true) {
  await openAccount(page);
  await page.fill('#account input[name=email]', email);
  await page.fill('#account input[name=password]', password);
  await page.click(create ? '#account >> text=Create account' : '#account button[type=submit]');
}
const signedInAs = (page, letter) => until(page, (l) => document.querySelector('#account-btn .avatar')?.textContent === l, letter);
const uidOf = (page) => page.evaluate(() => Object.keys(localStorage).find((k) => k.startsWith('foodgrader-u-'))?.split('-')[2]);
async function signOut(page) {
  await openAccount(page);
  await page.click('#account >> text=Sign out');
  await until(page, () => document.querySelector('#account-btn')?.textContent === 'Sign in');
  await closeAccount(page);
}

const phone = await device();
let aliceUid;

await step('the header offers sign-in, with Google and email', async () => {
  await phone.waitForSelector('#account-btn:not([hidden])');
  assert.equal(await phone.textContent('#account-btn'), 'Sign in');
  await openAccount(phone);
  assert.match(await phone.textContent('#account'), /Continue with Google/);
  assert.equal(await phone.locator('#account input[type=email]').count(), 1);
  await closeAccount(phone);
});

await step('as a guest, the log and list work as before (saved on this device)', async () => {
  await phone.click('text=Coke vs Diet Coke');
  await phone.waitForSelector('#verdict:not([hidden])');
  await phone.click('#slot-a .add-today');
  await phone.click('#slot-b .add-list');
  assert.ok(await phone.evaluate(() => localStorage.getItem('foodgrader-log')));
});

await step('creating an account moves the guest data into it', async () => {
  await openAccount(phone);
  assert.match(await phone.textContent('#account'), /already saved on this device will move into your account/);
  await closeAccount(phone);
  await signUp(phone, 'alice@example.com');
  await signedInAs(phone, 'A');
  await until(phone, () => document.querySelector('#toast')?.textContent.includes('Moved 1 food on 1 day and 1 list item'));
  assert.equal(await phone.textContent('#toast'), 'Moved 1 food on 1 day and 1 list item from this device into your account.');
  aliceUid = await uidOf(phone);
  assert.ok(aliceUid, 'a per-account local copy exists');
  assert.equal(await phone.evaluate(() => localStorage.getItem('foodgrader-log')), null, 'the guest copy is gone');
  await closeAccount(phone);
});

await step('the data really is in the database, under that person only', async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const days = await serverDocs(`users/${aliceUid}/days`);
  assert.equal(days.documents.length, 1);
  assert.match(JSON.stringify(days.documents[0].fields.entries), /Coca-Cola Can/);
  const profile = await serverDocs(`users/${aliceUid}`);
  assert.match(JSON.stringify(profile.fields.list), /Diet Coke/);
  await openAccount(phone);
  await until(phone, () => document.querySelector('.sync-line')?.textContent === 'Saved to your account');
  assert.match(await phone.textContent('#account'), /1 day of food log, 1 list item/);
  await closeAccount(phone);
});

await step('changes while signed in are saved to the account', async () => {
  await phone.click('#tab-today');
  await phone.click('[aria-label="More Coca-Cola Can"]');
  await until(phone, () => document.querySelector('#account-btn')?.classList.contains('saved'));
  const days = await serverDocs(`users/${aliceUid}/days`);
  assert.match(JSON.stringify(days.documents[0].fields.entries), /"servings":\{"doubleValue":1\.5\}/);
});

await step('if the account refuses a change (out-of-date rules), nothing disappears; “Try again” sends it later', async () => {
  assert.notEqual(rulesWithoutGoals, currentRules);
  await loadRules(rulesWithoutGoals);
  await phone.click('text=＋ New goal');
  await phone.fill('#goal-editor input[name=goal-name]', 'Gym days');
  await phone.click('#goal-editor button[type=submit]');
  await until(phone, () => document.querySelector('#account-btn')?.classList.contains('error'));
  await phone.waitForTimeout(1500); // give any rolled-back copy time to arrive
  assert.equal(await phone.textContent('.chip.custom'), '⭐ Gym days', 'the goal is still there');
  await openAccount(phone);
  assert.match(await phone.textContent('.sync-line'), /didn’t accept the latest change to your custom goals\. It’s kept on this device/);
  // The database rules get updated; "Try again" sends the goal.
  await loadRules(currentRules);
  await phone.click('#account .retry-btn');
  await until(phone, () => document.querySelector('.sync-line')?.textContent === 'Saved to your account');
  const profile = await serverDocs(`users/${aliceUid}`);
  assert.match(JSON.stringify(profile.fields.goals), /Gym days/);
  await closeAccount(phone);
});

await step('staying signed in across a reload', async () => {
  await phone.reload();
  await signedInAs(phone, 'A');
  assert.equal(await phone.locator('.entry').count(), 1);
});

await step('signing out removes the data from this device (it stays in the account)', async () => {
  await signOut(phone);
  assert.equal(await phone.locator('.entry').count(), 0);
  assert.equal(await phone.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('foodgrader-u-')).length), 0);
  assert.ok(await serverDocs(`users/${aliceUid}`));
});

await step('a second person on the same phone sees none of the first person’s data', async () => {
  await signUp(phone, 'bob@example.com');
  await signedInAs(phone, 'B');
  await closeAccount(phone);
  await phone.click('#tab-today');
  assert.equal(await phone.locator('.entry').count(), 0);
  await phone.click('#tab-list');
  assert.equal(await phone.locator('.shop-item').count(), 0);
  await signOut(phone);
});

await step('helpful errors: wrong password, short password, email already used', async () => {
  await signUp(phone, 'alice@example.com', 'wrongpass', false);
  await until(phone, () => document.querySelector('#account .error')?.textContent.includes('don’t match an account'));
  // The error doesn't wipe what was typed.
  assert.equal(await phone.inputValue('#account input[name=email]'), 'alice@example.com');
  await phone.fill('#account input[name=password]', '123');
  await phone.click('#account >> text=Create account');
  // the browser's own check (6+ characters) stops it before Firebase is asked
  assert.equal(await phone.evaluate(() => document.querySelector('#account input[name=password]').validity.tooShort), true);
  await phone.fill('#account input[name=password]', 'secret123');
  await phone.click('#account >> text=Create account');
  await until(phone, () => document.querySelector('#account .error')?.textContent.includes('already an account'));
  await phone.click('#account >> text=Forgot password?');
  await until(phone, () => document.querySelector('#account .ok-note')?.textContent.includes('reset link'));
  await closeAccount(phone);
});

const laptop = await device();
await step('signing in on a new device brings the data back', async () => {
  await signUp(laptop, 'alice@example.com', 'secret123', false);
  await signedInAs(laptop, 'A');
  await closeAccount(laptop);
  await laptop.click('#tab-today');
  await until(laptop, () => document.querySelectorAll('.entry').length === 1);
  assert.match(await laptop.textContent('.entry'), /1\.5 × 1 Can/);
  await laptop.click('#tab-list');
  assert.equal(await laptop.locator('.shop-item').count(), 1);
});

await step('two devices stay in sync live', async () => {
  await signUp(phone, 'alice@example.com', 'secret123', false);
  await signedInAs(phone, 'A');
  await closeAccount(phone);
  await phone.click('#tab-list');
  await laptop.click('text=+ Add item');
  await laptop.fill('#picker input[name=pq]', 'bananas');
  await laptop.click('#picker .plain-add');
  await until(phone, () => document.querySelectorAll('.shop-item').length === 2); // appears on the phone by itself
  assert.match(await phone.textContent('#view-list'), /bananas/);
  // A custom goal made on the laptop shows up on the phone too.
  await laptop.click('text=＋ New goal');
  await laptop.fill('#goal-editor input[name=goal-name]', 'Gym days');
  await laptop.click('#goal-editor button[type=submit]');
  await until(phone, () => document.querySelector('.chip.custom')?.textContent === '⭐ Gym days');
});

await step('deleting the account deletes all its data', async () => {
  await openAccount(laptop);
  await laptop.click('#account summary');
  await laptop.click('#account >> text=Delete my account and data');
  // Deleting removes every day of the log, then the profile, then the account: allow time on a busy machine.
  await until(laptop, () => document.querySelector('#account-btn')?.textContent === 'Sign in', undefined, 30000);
  assert.equal(await serverDocs(`users/${aliceUid}`), null);
  const days = await serverDocs(`users/${aliceUid}/days`);
  assert.ok(!days?.documents?.length, 'no food log left');
  await signUp(laptop, 'alice@example.com', 'secret123', false);
  await until(laptop, () => document.querySelector('#account .error')?.textContent.includes('don’t match an account'));
});

await step('no JavaScript errors', async () => {
  assert.deepEqual(errors, []);
});

await browser.close();
server.close();
console.log(`\n${passed} account checks passed${process.exitCode ? ', some FAILED' : ''}`);
