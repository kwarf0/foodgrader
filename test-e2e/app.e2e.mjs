// End-to-end test: drives the real app in a headless browser, the way a user would.
// Network calls to Open Food Facts are faked, so the test is fast and repeatable.
//
//   npm run e2e         (needs Playwright: npm i -D playwright && npx playwright install chromium)

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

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
const base = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => { errors.push(`unexpected dialog: ${d.message()}`); d.dismiss(); });

// Fake Open Food Facts.
const fakeProducts = {
  '0000000000017': { product_name: 'Test Crackers', brands: 'Acme', nutriments: { 'energy-kj_100g': 1900, sugars_100g: 4, 'saturated-fat_100g': 2, salt_100g: 1.5, proteins_100g: 9, fiber_100g: 3 } },
  '0000000000024': { product_name: '<img src=x onerror="alert(1)">Evil', nutriments: { 'energy-kj_100g': 100, sugars_100g: 1, 'saturated-fat_100g': 0, salt_100g: 0 } },
  '0000000000031': { product_name: 'No facts', nutriments: {} },
};
await page.route('https://world.openfoodfacts.org/**', (route) => {
  const code = route.request().url().match(/product\/(\d+)\.json/)?.[1];
  const product = fakeProducts[code];
  if (!product) return route.fulfill({ status: 404, body: '{}' });
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 1, product }) });
});

let passed = 0;
async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (err) {
    console.log(`not ok - ${name}\n  ${err.message}`);
    process.exitCode = 1;
  }
}

await page.goto(base);

await step('page loads with goal chips and two empty slots', async () => {
  assert.equal(await page.locator('.chip').count(), 5);
  assert.equal(await page.locator('.barcode-form').count(), 2);
  assert.equal(await page.locator('#verdict').isHidden(), true);
});

await step('sample pair: regular Coke gets F, Coke Zero gets C and wins', async () => {
  await page.click('text=Coke vs Coke Zero');
  await page.waitForSelector('#verdict:not([hidden])');
  assert.equal(await page.textContent('#slot-a .grade'), 'F');
  assert.equal(await page.textContent('#slot-b .grade'), 'C');
  assert.match(await page.textContent('#verdict h2'), /Buy Coca-Cola zero sugar/);
  assert.match(await page.textContent('#verdict .tradeoffs'), /artificial sweeteners/);
  assert.equal(await page.locator('#slot-b.winner .winner-badge').count(), 1);
});

await step('cereal pair: oats beat chocolate cereal', async () => {
  await page.click('text=Two cereals');
  await page.waitForFunction(() => document.querySelector('#verdict h2')?.textContent.includes('Quaker'));
  assert.equal(await page.textContent('#slot-a .grade'), 'A');
});

await step('changing the goal re-grades instantly and is remembered', async () => {
  await page.click('text=The granola trap');
  await page.waitForSelector('#verdict:not([hidden])');
  const before = await page.textContent('#slot-b .grade');
  await page.click('.chip[data-goal="low-sugar"]');
  assert.equal(await page.getAttribute('.chip[data-goal="low-sugar"]', 'aria-checked'), 'true');
  assert.match(await page.textContent('#goal-note'), /Sugar points count double/);
  assert.match(await page.textContent('#verdict'), /cut sugar/);
  assert.ok(before);
  await page.reload();
  assert.equal(await page.getAttribute('.chip[data-goal="low-sugar"]', 'aria-checked'), 'true');
  await page.click('.chip[data-goal="general"]');
});

await step('barcode lookup grades a product from the database', async () => {
  await page.fill('#slot-a input[name=barcode]', '0000000000017');
  await page.click('#slot-a button[type=submit]');
  await page.waitForSelector('#slot-a .grade');
  assert.equal(await page.textContent('#slot-a .food-name'), 'Test Crackers');
});

await step('unknown barcode shows a friendly error', async () => {
  await page.fill('#slot-b input[name=barcode]', '0000000000099');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .error:not([hidden])');
  assert.match(await page.textContent('#slot-b .error'), /No product found/);
});

await step('product with no nutrition facts asks for manual entry', async () => {
  await page.fill('#slot-b input[name=barcode]', '0000000000031');
  await page.click('#slot-b button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#slot-b .error')?.textContent.includes('by hand'));
});

await step('product names are shown as text, never run as code', async () => {
  await page.fill('#slot-b input[name=barcode]', '0000000000024');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .grade');
  assert.match(await page.textContent('#slot-b .food-name'), /<img src=x/);
  assert.equal(await page.locator('#slot-b img').count(), 0);
});

await step('manual label entry converts per-serving values and grades', async () => {
  await page.click('#slot-b >> text=Change food');
  await page.click('#slot-b .manual-btn');
  const f = '#manual-form';
  await page.fill(`${f} [name=name]`, 'Protein bar');
  await page.fill(`${f} [name=servingGrams]`, '60');
  await page.fill(`${f} [name=calories]`, '210');
  await page.fill(`${f} [name=fat]`, '7');
  await page.fill(`${f} [name=saturatedFat]`, '3');
  await page.fill(`${f} [name=sodiumMg]`, '200');
  await page.fill(`${f} [name=sugars]`, '2');
  await page.fill(`${f} [name=fiber]`, '8');
  await page.fill(`${f} [name=protein]`, '20');
  await page.click(`${f} button[value=ok]`);
  await page.waitForSelector('#slot-b .grade');
  assert.equal(await page.textContent('#slot-b .food-name'), 'Protein bar');
  assert.match(await page.textContent('#slot-b .food-meta'), /Entered by hand/);
  // 60 g serving -> per 100 g: 350 kcal (1464 kJ, 4 pts), sugar 3.3 g (0), sat fat 5 g (4),
  // salt 0.83 g (4) => 12 negative, so protein does not count; fiber 13.3 g (5) => 7 => C
  assert.equal(await page.textContent('#slot-b .grade'), 'C');
  await page.waitForSelector('#verdict:not([hidden])');
});

await step('manual form will not submit with required fields empty', async () => {
  await page.click('#slot-b >> text=Change food');
  await page.click('#slot-b .manual-btn');
  await page.click('#manual-form button[value=ok]');
  assert.equal(await page.locator('#manual[open]').count(), 1);
  await page.click('#manual-form button[value=cancel]');
  assert.equal(await page.locator('#manual[open]').count(), 0);
});

await step('no JavaScript errors on the page', async () => {
  assert.deepEqual(errors, []);
});

await page.screenshot({ path: join(root, 'test-e2e', 'last-run.png'), fullPage: true });
await browser.close();
server.close();
console.log(`\n${passed} e2e checks passed${process.exitCode ? ', some FAILED' : ''}`);
