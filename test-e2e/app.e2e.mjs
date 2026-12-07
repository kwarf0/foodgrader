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
let expectConfirm = null; // set to a pattern to accept one expected confirm() pop-up
page.on('dialog', (d) => {
  if (expectConfirm && expectConfirm.test(d.message())) { expectConfirm = null; return d.accept(); }
  errors.push(`unexpected dialog: ${d.message()}`);
  return d.dismiss();
});

// Fake Open Food Facts.
const fakeProducts = {
  '0000000000017': { product_name: 'Test Crackers', brands: 'Acme', nutriments: { 'energy-kj_100g': 1900, sugars_100g: 4, 'saturated-fat_100g': 2, salt_100g: 1.5, proteins_100g: 9, fiber_100g: 3 } },
  '0000000000024': { product_name: '<img src=x onerror="alert(1)">Evil', nutriments: { 'energy-kj_100g': 100, sugars_100g: 1, 'saturated-fat_100g': 0, salt_100g: 0 } },
  '0000000000031': { product_name: 'No facts', nutriments: {} },
  // Modelled on a real vandalized Coca-Cola entry.
  '0000000000048': { product_name: 'RUDE NAME', brands: 'Coca-Cola', nutriments: { 'energy-kcal_100g': 230981560, sugars_100g: 1.8, fat_100g: 44092, 'saturated-fat_100g': 44092, salt_100g: 219520781, proteins_100g: 4154002, fiber_100g: 19316 } },
  // A real Coke can entry (049000006346) with believable-looking but wrong salt.
  '0000000000055': { product_name: 'Coca cola can', categories_tags: ['en:beverages'], nutriments: { 'energy-kcal_100g': 39.4, sugars_100g: 11, 'saturated-fat_100g': 0, salt_100g: 31.69, proteins_100g: 0 } },
};
await page.route('https://world.openfoodfacts.org/**', (route) => {
  const code = route.request().url().match(/product\/(\d+)\.json/)?.[1];
  const product = fakeProducts[code];
  if (!product) return route.fulfill({ status: 404, body: '{}' });
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 1, product }) });
});

// Fake USDA FoodData Central.
const usdaRequests = [];
await page.route('https://api.nal.usda.gov/**', (route) => {
  const url = new URL(route.request().url());
  usdaRequests.push(url);
  const q = url.searchParams.get('query') || '';
  if (url.pathname === '/fdc/v1/food/62') { // full record: label numbers for a 30 g serving
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      fdcId: 62, servingSize: 30, servingSizeUnit: 'GRM', householdServingFullText: '27 crackers',
      labelNutrients: {
        calories: { value: 150 }, fat: { value: 7.5 }, saturatedFat: { value: 1.8 }, sodium: { value: 270 },
        sugars: { value: 0.9 }, fiber: { value: 0.9 }, protein: { value: 3 },
      },
    }) });
  }
  if (q.includes('0000000000062')) {
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ foods: [{
      fdcId: 62, gtinUpc: '00000000000062', description: 'CHEESE CRACKERS', brandName: 'TESTCO', foodCategory: 'Snacks', servingSizeUnit: 'GRM',
      foodNutrients: [
        { nutrientNumber: '208', value: 500 }, { nutrientNumber: '269', value: 3 }, { nutrientNumber: '204', value: 25 },
        { nutrientNumber: '606', value: 6 }, { nutrientNumber: '307', value: 900 }, { nutrientNumber: '203', value: 10 },
        { nutrientNumber: '291', value: 3 },
      ],
    }] }) });
  }
  if (q.includes('0000000000079') || q === 'limit test') return route.fulfill({ status: 429, body: '{}' });
  if (q === 'cheese crackers') { // name search: two submissions of one product, plus another
    const sub = (fdcId, date) => ({ fdcId, gtinUpc: '00000000000062', description: 'CHEESE CRACKERS, 12 OZ',
      brandName: 'TESTCO', servingSize: 30, servingSizeUnit: 'GRM', householdServingFullText: '27 crackers', publishedDate: date });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ foods: [
      sub(61, '2020-01-01'), sub(62, '2024-01-01'),
      { fdcId: 70, description: 'CHEESE CRACKERS REDUCED FAT', brandName: 'TESTCO', servingSize: 30, servingSizeUnit: 'GRM' },
    ] }) });
  }
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ foods: [] }) });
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
  assert.equal(await page.locator('.chip[data-goal]').count(), 6);
  assert.equal(await page.locator('.search-form').count(), 2);
  assert.equal(await page.locator('#verdict').isHidden(), true);
});

await step('sample pair: Coke gets F, Diet Coke gets C and wins, in US units', async () => {
  await page.click('text=Coke vs Diet Coke');
  await page.waitForSelector('#verdict:not([hidden])');
  assert.equal(await page.textContent('#slot-a .grade'), 'F');
  assert.equal(await page.textContent('#slot-b .grade'), 'C');
  assert.match(await page.textContent('#verdict h2'), /Buy Diet Coke/);
  assert.match(await page.textContent('#verdict .why'), /less sugar \(0 g vs 39 g per 12 fl oz\)/);
  assert.match(await page.textContent('#verdict .tradeoffs'), /artificial sweeteners/);
  // Per serving, the way a US label shows it.
  const a = await page.textContent('#slot-a');
  assert.match(a, /per serving: 1 Can \(12 fl oz\)/);
  assert.match(a, /138 cal/);
  assert.match(a, /46 mg/); // sodium in mg, not grams of salt
  assert.match(a, /Sodium/);
  assert.doesNotMatch(a, /kcal|per 100/);
  assert.equal(await page.locator('#slot-b.winner .winner-badge').count(), 1);
});

await step('cereal pair: oats beat Froot Loops', async () => {
  await page.click('text=Two cereals');
  await page.waitForFunction(() => document.querySelector('#verdict h2')?.textContent.includes('Quaker'));
  assert.equal(await page.textContent('#slot-a .grade'), 'A');
  assert.equal(await page.textContent('#slot-b .grade'), 'D');
  assert.match(await page.textContent('#slot-b .food-name'), /^Kellogg's Froot Loops/);
});

await step('changing the goal re-grades instantly and is remembered', async () => {
  await page.click('text=Granola bar vs chips');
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
  await page.fill('#slot-a input[name=q]', '0000000000017');
  await page.click('#slot-a button[type=submit]');
  await page.waitForSelector('#slot-a .grade');
  assert.equal(await page.textContent('#slot-a .food-name'), 'Acme Test Crackers'); // brand added
});

await step("\"Doesn't match your package?\" pre-fills the form, and the fix sticks to the barcode", async () => {
  await page.click('#slot-a .fix-btn');
  const f = '#manual-form';
  assert.equal(await page.locator('#manual-fix-hint:not([hidden])').count(), 1);
  assert.equal(await page.inputValue(`${f} [name=name]`), 'Acme Test Crackers');
  assert.equal(await page.inputValue(`${f} [name=code]`), '0000000000017');
  assert.equal(await page.inputValue(`${f} [name=servingGrams]`), '28.4'); // 1 oz (no serving listed)
  assert.equal(await page.inputValue(`${f} [name=sugars]`), '1.1'); // 4 g per 100 g -> per oz
  assert.equal(await page.inputValue(`${f} [name=calories]`), '129'); // 1900 kJ per 100 g -> per oz
  await page.fill(`${f} [name=sugars]`, '9'); // the package says 9 g
  await page.click(`${f} button[value=ok]`);
  await page.waitForFunction(() => document.querySelector('#slot-a .food-meta')?.textContent.includes('Your corrected label'));
  assert.match(await page.textContent('#slot-a'), /9 g/);
  // Look the same barcode up again: your label wins over the database.
  await page.click('#slot-a >> text=Change food');
  await page.fill('#slot-a input[name=q]', '0000000000017');
  await page.click('#slot-a button[type=submit]');
  await page.waitForSelector('#slot-a .grade');
  assert.match(await page.textContent('#slot-a .food-meta'), /Your corrected label/);
  assert.match(await page.textContent('#slot-a'), /9 g/);
});

await step('unknown barcode shows a friendly error', async () => {
  await page.fill('#slot-b input[name=q]', '0000000000099');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .error:not([hidden])');
  assert.match(await page.textContent('#slot-b .error'), /isn't in either food database/);
});

await step('product with no nutrition facts asks for manual entry', async () => {
  await page.fill('#slot-b input[name=q]', '0000000000031');
  await page.click('#slot-b button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#slot-b .error')?.textContent.includes('by hand'));
});

await step('name search: built-in products show instantly, even offline', async () => {
  await page.fill('#slot-b input[name=q]', 'cola');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .result');
  const names = await page.locator('#slot-b .result strong').allTextContents();
  assert.deepEqual(names, ['Coca-Cola Can', 'Diet Coke Fridge Pack Cans']);
  assert.match(await page.textContent('#slot-b .results'), /Built-in/);
  await page.click('#slot-b .result >> text=Diet Coke');
  await page.waitForSelector('#slot-b .grade');
  assert.equal(await page.textContent('#slot-b .grade'), 'C');
  await page.click('#slot-b >> text=Change food');
});

await step('name search: USDA results are merged, then graded from the label', async () => {
  await page.fill('#slot-b input[name=q]', 'cheese crackers');
  await page.click('#slot-b button[type=submit]');
  await page.waitForFunction(() => document.querySelectorAll('#slot-b .result').length === 2);
  const names = await page.locator('#slot-b .result strong').allTextContents();
  assert.deepEqual(names, ['Cheese Crackers', 'Cheese Crackers Reduced Fat']); // 2 submissions merged
  assert.match(await page.textContent('#slot-b .result'), /Testco · 27 crackers · USDA/);
  await page.click('#slot-b .result >> nth=0');
  await page.waitForSelector('#slot-b .grade');
  assert.equal(await page.textContent('#slot-b .food-name'), 'Cheese Crackers');
  assert.equal(await page.textContent('#slot-b .grade'), 'F');
  assert.ok(usdaRequests.some((u) => u.pathname === '/fdc/v1/food/62'), 'newest submission (62) is used');
  await page.click('#slot-b >> text=Change food');
});

await step('name search: limit reached explains the fix; nothing found says so', async () => {
  await page.fill('#slot-b input[name=q]', 'limit test');
  await page.click('#slot-b button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#slot-b .search-status')?.textContent.includes('Settings'));
  await page.fill('#slot-b input[name=q]', 'zzqx nothing');
  await page.click('#slot-b button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#slot-b .search-status')?.textContent.includes('No foods found'));
  await page.fill('#slot-b input[name=q]', '');
});

await step('US product missing from Open Food Facts is found in USDA', async () => {
  usdaRequests.length = 0;
  await page.fill('#slot-b input[name=q]', '0000000000062');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .grade');
  assert.equal(await page.textContent('#slot-b .food-name'), 'Cheese Crackers');
  assert.match(await page.textContent('#slot-b .food-meta'), /USDA FoodData Central/);
  assert.equal(usdaRequests[0].searchParams.get('api_key'), 'DEMO_KEY');
  // 2092 kJ -> 6, sugar 3 -> 0, sat fat 6 -> 6, salt 2.25 g -> 11 = 23 => F
  assert.equal(await page.textContent('#slot-b .grade'), 'F');
});

await step('USDA limit reached: tells the user how to fix it', async () => {
  await page.click('#slot-b >> text=Change food');
  await page.fill('#slot-b input[name=q]', '0000000000079');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .error:not([hidden])');
  assert.match(await page.textContent('#slot-b .error'), /limit.*Settings/);
});

await step('a saved USDA key is used for lookups and stays on the device', async () => {
  await page.click('#settings-open');
  assert.match(await page.textContent('#usda-status'), /demo key/);
  await page.fill('#settings-form [name=usdaKey]', 'my-test-key-1234');
  await page.click('#settings-form button[value=save]');
  usdaRequests.length = 0;
  await page.fill('#slot-b input[name=q]', '0000000000062');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .grade');
  assert.equal(usdaRequests[0].searchParams.get('api_key'), 'my-test-key-1234');
  await page.click('#settings-open');
  assert.match(await page.textContent('#usda-status'), /your own key \(…1234\)/);
  await page.click('#clear-key');
  assert.match(await page.textContent('#usda-status'), /demo key/);
  await page.click('#settings-form button[value=cancel]');
  await page.click('#slot-b >> text=Change food');
});

await step('product names are shown as text, never run as code', async () => {
  await page.fill('#slot-b input[name=q]', '0000000000024');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .grade');
  assert.match(await page.textContent('#slot-b .food-name'), /<img src=x/);
  assert.equal(await page.locator('#slot-b img').count(), 0);
});

await step('vandalized entry: no grade, rude name hidden, ways to fix offered', async () => {
  await page.click('#slot-b >> text=Change food');
  await page.fill('#slot-b input[name=q]', '0000000000048');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .grade');
  assert.equal(await page.textContent('#slot-b .grade'), '?');
  const text = await page.textContent('#slot-b');
  assert.doesNotMatch(text, /RUDE NAME/);
  assert.match(text, /This database entry looks wrong/);
  assert.match(text, /Barcode 0000000000048/);
  assert.equal(await page.getAttribute('#slot-b a.btn', 'href'), 'https://world.openfoodfacts.org/product/0000000000048');
  assert.match(await page.textContent('#verdict'), /Can't compare yet/);
});

await step('believable-but-wrong entry (salty Coke) is caught too', async () => {
  await page.click('#slot-b >> text=Change food');
  await page.fill('#slot-b input[name=q]', '0000000000055');
  await page.click('#slot-b button[type=submit]');
  await page.waitForSelector('#slot-b .grade');
  assert.equal(await page.textContent('#slot-b .grade'), '?');
  assert.match(await page.textContent('#slot-b'), /saltier than seawater/);
  await page.click('#slot-b >> text=Enter the label by hand');
  assert.equal(await page.locator('#manual[open]').count(), 1);
  await page.click('#manual-form button[value=cancel]');
});

await step('typo in manual entry: no grade, form re-opens with the values', async () => {
  await page.click('#slot-b >> text=Change food');
  await page.click('#slot-b .manual-btn');
  const f = '#manual-form';
  await page.fill(`${f} [name=name]`, 'Typo bar');
  await page.fill(`${f} [name=servingGrams]`, '40');
  await page.fill(`${f} [name=calories]`, '190');
  await page.fill(`${f} [name=fat]`, '7');
  await page.fill(`${f} [name=saturatedFat]`, '30'); // meant 3
  await page.fill(`${f} [name=sodiumMg]`, '100');
  await page.fill(`${f} [name=sugars]`, '12');
  await page.click(`${f} button[value=ok]`);
  await page.waitForSelector('#slot-b .grade');
  assert.equal(await page.textContent('#slot-b .grade'), '?');
  assert.match(await page.textContent('#slot-b'), /higher than total fat/);
  await page.click('#slot-b >> text=Fix what I typed');
  assert.equal(await page.inputValue(`${f} [name=saturatedFat]`), '30');
  await page.fill(`${f} [name=saturatedFat]`, '3');
  await page.click(`${f} button[value=ok]`);
  await page.waitForFunction(() => document.querySelector('#slot-b .grade')?.textContent !== '?');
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

await step('hand-entered food is saved to My foods and survives a reload', async () => {
  await page.reload();
  await page.waitForSelector('#slot-a .my-foods:not([hidden])');
  const options = await page.locator('#slot-a .my-foods option').allTextContents();
  assert.ok(options.includes('Protein bar'), options.join(', '));
  assert.ok(options.includes('Typo bar'), 'fixed typo version saved');
  await page.selectOption('#slot-a .my-foods select', { label: 'Protein bar' });
  await page.waitForSelector('#slot-a .grade');
  assert.equal(await page.textContent('#slot-a .grade'), 'C');
  await page.click('#settings-open');
  await page.click('#clear-my-foods');
  assert.match(await page.textContent('#my-foods-status'), /No saved foods/);
  await page.click('#settings-form button[value=cancel]');
  await page.click('#slot-a >> text=Change food');
  assert.equal(await page.locator('#slot-a .my-foods:not([hidden])').count(), 0);
});

await step('manual form will not submit with required fields empty', async () => {
  await page.click('#slot-b .manual-btn');
  await page.click('#manual-form button[value=ok]');
  assert.equal(await page.locator('#manual[open]').count(), 1);
  await page.click('#manual-form button[value=cancel]');
  assert.equal(await page.locator('#manual[open]').count(), 0);
});

// ------------------------------------------------------- Today and List ----
const go = async (view) => { await page.click(`#tab-${view}`); await page.waitForSelector(`#view-${view}:not([hidden])`); };
const text = (sel) => page.textContent(sel);

await step('Today: "+ Today" on a compared food logs it, with a tab badge and undo', async () => {
  await page.evaluate(() => { localStorage.removeItem('foodgrader-log'); localStorage.removeItem('foodgrader-list'); localStorage.removeItem('foodgrader-calorie-target'); });
  await page.goto(base);
  await page.click('.chip[data-goal="general"]');
  await page.click('text=Coke vs Diet Coke');
  await page.waitForSelector('#verdict:not([hidden])');
  await page.click('#slot-a .add-today');
  assert.match(await text('#toast'), /Added Coca-Cola Can to today/);
  assert.equal(await page.getAttribute('#tab-today', 'data-count'), '1');
  await page.click('#toast >> text=Undo');
  assert.equal(await page.isVisible('#toast'), false, 'the message is gone after Undo');
  assert.equal(await page.getAttribute('#tab-today', 'data-count'), '');
  await page.click('#slot-a .add-today');
  await go('today');
  assert.match(await text('.day-title'), /Today/);
  assert.equal(await page.locator('.entry').count(), 1);
  assert.match(await text('.cal-line'), /^138 of 2,000 cal$/); // the Coke can label: 138 cal
  assert.equal(await text('.gpa-box .grade'), 'F');
  assert.match(await text('.dv'), /Sugar39 \/ 50 g/);
});

await step('Today: ⓘ shows one food’s details: what you ate against today’s targets, and why its grade', async () => {
  await page.click('[aria-label="Details for Coca-Cola Can"]');
  await page.waitForSelector('#entry-info[open]');
  const info = (await text('#entry-info-body')).replace(/\s+/g, ' ');
  assert.match(info, /You had 1 × 1 Can \(12 fl oz\) = 12 fl oz/);
  assert.match(info, /Calories138 cal7% of your 2,000 cal target/);
  assert.match(info, /Sugar39 g78% of your 50 g limit/);
  assert.match(info, /Sodium46 mg2% of your 2,300 mg limit/);
  assert.match(info, /Fibernot on the label/); // missing, not a misleading 0
  assert.match(info, /Why it’s an F for “General health”/);
  assert.match(info, /Sugar39 gcosts \d+ points/);
  await page.click('#entry-info >> text=Close');
  assert.equal(await page.locator('#entry-info[open]').count(), 0);
});

await step('messages disappear by themselves after a few seconds', async () => {
  await go('compare');
  await page.click('#slot-a .add-today'); // a second Coke, removed again below
  assert.equal(await page.isVisible('#toast'), true);
  await page.waitForTimeout(5600);
  assert.equal(await page.isVisible('#toast'), false);
  await go('today');
  await page.locator('[aria-label="Remove Coca-Cola Can"]').last().click();
  assert.equal(await page.locator('.entry').count(), 1);
});

await step('Today: servings, remove and undo update the totals', async () => {
  await page.click('[aria-label="More Coca-Cola Can"]');
  assert.match(await text('.entry .food-meta'), /^1\.5 × 1 Can \(12 fl oz\) · 207 cal$/);
  assert.match(await text('.cal-line'), /^207 of/);
  await page.click('[aria-label="More Coca-Cola Can"]');
  assert.match(await text('.cal-line'), /^276 of/);
  await page.click('[aria-label="Remove Coca-Cola Can"]');
  assert.equal(await page.locator('.entry').count(), 0);
  assert.match(await text('#view-today'), /Log what you eat/);
  await page.click('#toast >> text=Undo');
  assert.equal(await page.locator('.entry').count(), 1);
  assert.match(await text('.cal-line'), /^276 of/);
});

await step('Today: "+ Add food" searches, asks how much, and the food GPA is calorie-weighted', async () => {
  await page.click('text=+ Add food');
  assert.match(await text('#picker'), /Recent/); // the Coke is a quick pick
  await page.fill('#picker input[name=pq]', 'quaker');
  await page.click('#picker button[type=submit]');
  await page.click('#picker .result >> text=Quaker Oats');
  await page.waitForSelector('#picker .amount');
  assert.match(await text('#picker .picked'), /1 serving = 1\/2 cup dry \(40 g\) · 150 cal/);
  await page.click('#picker .wide-btn');
  assert.equal(await page.locator('.entry').count(), 2);
  assert.match(await text('.cal-line'), /^426 of/);
  // Oats: A (4) × (150 + 20); Coke: F (0) × (276 + 20) -> 680 / 466 = 1.46 -> 1.5 -> C
  assert.equal(await text('.gpa-num'), '1.5');
  assert.equal(await text('.gpa-box .grade'), 'C');
  // Week chart: today is the current day with grade C
  assert.match(await page.getAttribute('.week-day.current', 'aria-label'), /426 calories, grade C/);
});

await step('Today: the picker takes a hand-typed label too', async () => {
  await page.click('text=+ Add food');
  await page.click('#picker >> text=Type in a label');
  const f = '#manual-form';
  await page.fill(`${f} [name=name]`, 'Apple');
  await page.fill(`${f} [name=servingGrams]`, '180');
  await page.fill(`${f} [name=calories]`, '95');
  await page.fill(`${f} [name=saturatedFat]`, '0');
  await page.fill(`${f} [name=sodiumMg]`, '2');
  await page.fill(`${f} [name=sugars]`, '19');
  await page.fill(`${f} [name=fiber]`, '4');
  await page.click(`${f} button[value=ok]`);
  await page.waitForSelector('#picker .amount');
  await page.click('#picker [aria-label=Less]'); // 0.5 apple
  await page.click('#picker .wide-btn');
  assert.match(await text('#view-today'), /Apple0\.5 × 180 g · 48 cal/);
  assert.match(await text('.cal-line'), /^474 of/);
});

await step('Today: other days, the calorie target, and saving across a reload', async () => {
  await page.click('[aria-label="Previous day"]');
  assert.match(await text('.day-title'), /^Yesterday/);
  assert.match(await text('#view-today'), /Nothing was logged on this day/);
  assert.equal(await page.isDisabled('[aria-label="Next day"]'), false);
  await page.click('[aria-label="Next day"]');
  assert.equal(await page.isDisabled('[aria-label="Next day"]'), true); // no logging the future
  await page.click('#settings-open');
  await page.fill('#settings-form [name=calorieTarget]', '1500');
  await page.click('#settings-form button[value=save]');
  await page.waitForFunction(() => document.querySelector('.cal-line')?.textContent.endsWith('of 1,500 cal'), null, { timeout: 5000 });
  await page.reload();
  assert.equal(await page.isVisible('#view-today'), true); // the tab is in the address (#today)
  assert.equal(await page.locator('.entry').count(), 3);
  assert.match(await text('.cal-line'), /^474 of 1,500 cal$/);
});

await step('Gain weight: the calorie target is a goal to reach, never a warning', async () => {
  // 474 cal eaten, target 1,500 (from the step above).
  assert.match(await text('.cal-box .food-meta'), /^1,026 cal left$/);
  await page.click('.chip[data-goal="gain-weight"]');
  assert.match(await text('#goal-note'), /calorie target is a goal to reach/);
  assert.equal(await text('.cal-box .food-meta'), '1,026 cal to go');
  // Lower the target below what was eaten: dieting mode warns, gaining mode celebrates.
  await page.click('#settings-open');
  await page.fill('#settings-form [name=calorieTarget]', '500');
  await page.click('#settings-form button[value=save]');
  await page.click('[aria-label="More Apple"]'); // 474 -> 521 cal, past the 500 target
  await page.waitForFunction(() => document.querySelector('.cal-box .food-meta')?.textContent === 'Calorie goal reached ✓');
  assert.equal(await page.locator('.meter.over').count(), 0);
  assert.equal(await page.locator('.meter.reached').count(), 1);
  assert.equal(await page.locator('.week-track i.over').count(), 0);
  await page.click('.chip[data-goal="general"]');
  assert.equal(await text('.cal-line'), '521 of 500 cal');
  assert.equal(await text('.cal-box .food-meta'), '21 cal over your target'); // the two numbers agree
  assert.equal(await page.locator('.meter.over').count(), 1);
  // Put things back for the next steps.
  await page.click('[aria-label="Less Apple"]');
  await page.click('#settings-open');
  await page.fill('#settings-form [name=calorieTarget]', '1500');
  await page.click('#settings-form button[value=save]');
  await page.waitForFunction(() => document.querySelector('.cal-line')?.textContent.endsWith('of 1,500 cal'));
});

await step('List: add the verdict\'s winner, a plain item, check off, clear, and share', async () => {
  await go('compare');
  await page.click('text=Two cereals');
  await page.waitForFunction(() => document.querySelector('#verdict h2')?.textContent.includes('Quaker'));
  await page.click('#verdict .verdict-add');
  assert.match(await text('#toast'), /Added Quaker Oats Old Fashioned to your shopping list/);
  await page.click('#verdict .verdict-add'); // twice: same food, quantity 2
  await page.click('#slot-b .add-list');
  await go('list');
  assert.equal(await page.locator('.shop-item').count(), 2);
  assert.equal(await text('.shop-item output'), '2');
  // Oats A × 2, Froot Loops D × 1: (8 + 1) / 3 = 3.0 -> B
  assert.equal(await text('.list-summary .gpa-num'), '3.0');
  await page.click('text=+ Add item');
  await page.fill('#picker input[name=pq]', 'paper towels');
  await page.click('#picker .plain-add'); // no search needed for a plain item
  assert.equal(await page.locator('.shop-item').count(), 3);
  assert.match(await text('#view-list'), /paper towelsPlain item, no grade/);
  await page.locator('.shop-check input').first().click();
  assert.match(await text('.list-summary'), /3 items · 1 in the cart/);
  assert.match(await page.locator('.shop-item').last().getAttribute('class'), /done/); // checked items sink
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    navigator.clipboard.writeText = async (t) => { window.__copied = t; };
  });
  await page.click('text=Share list');
  assert.equal(await page.evaluate(() => window.__copied),
    "Shopping list (FoodGrader)\n☐ Kellogg's Froot Loops Cereal (D)\n☐ paper towels\n☑ 2 × Quaker Oats Old Fashioned (A)");
  await page.click('text=Clear checked');
  assert.equal(await page.locator('.shop-item').count(), 2);
  await page.click('#toast >> text=Undo');
  assert.equal(await page.locator('.shop-item').count(), 3);
});

await step('List and Today follow the goal: "Cut sugar" regrades them', async () => {
  assert.equal(await text('.list-summary .gpa-num'), '3.0');
  await page.click('.chip[data-goal="low-sugar"]');
  // Froot Loops: D -> F when sugar counts double. Oats A × 2, Froot Loops F × 1: 8 / 3 = 2.7
  assert.equal(await text('.list-summary .gpa-num'), '2.7');
  assert.match(await page.locator('.shop-item').first().textContent(), /^F/);
  await page.click('.chip[data-goal="general"]');
});

// ---------------------------------------------------------------- goals ----
await step('Goals: create “Gym days” with the editor, previewing how foods would grade', async () => {
  await page.click('text=＋ New goal');
  await page.waitForSelector('#goal-editor[open]');
  await page.fill('#goal-editor input[name=goal-name]', 'Gym days');
  await page.locator('input[name=w-proteins]').fill('4'); // 3×
  await page.locator('input[name=w-salt]').fill('3'); // 2×
  await page.check('input[name=always-protein]');
  await page.fill('input[name=t-proteins]', '120');
  assert.equal(await text('#goal-editor .goal-summary'), 'Sodium counts 2×, protein 3×. Protein always counts. Daily targets: protein 120 g.');
  // Nature Valley: protein ×3 lifts it from D to C (flagged as changed). Lay's: sodium ×2 keeps it an F.
  const bar = page.locator('#goal-editor .goal-preview li', { hasText: 'Nature Valley' });
  assert.match(await bar.textContent(), /D→C$/);
  assert.equal(await bar.locator('.changed').count(), 1);
  assert.match(await page.locator('#goal-editor .goal-preview li', { hasText: 'Lay' }).textContent(), /F→F$/);
  await page.click('#goal-editor button[type=submit]');
  await page.waitForSelector('#goal-editor', { state: 'hidden' });
  assert.equal(await page.getAttribute('.chip[aria-checked="true"]', 'class'), 'chip custom');
  assert.equal(await text('.chip[aria-checked="true"]'), '⭐ Gym days');
  assert.match(await text('#goal-note'), /^Sodium counts 2×, protein 3×/);
  assert.equal(await text('#goal-edit'), '✏️ Edit');
});

await step('Goals: grades, the bars and Today’s targets follow the custom goal', async () => {
  await go('compare');
  await page.click('text=Two cereals');
  await page.waitForFunction(() => document.querySelector('#verdict h2')?.textContent.includes('Quaker'));
  assert.match(await text('#slot-a .bars'), /Sodium 2×/);
  assert.match(await text('#slot-a .bars'), /Protein 3×/);
  await go('today');
  assert.match(await text('.dv'), /Protein[\d.]+ \/ 120 g/);
  assert.match(await text('#view-today .fine-print'), /Targets from your goal “Gym days”/);
});

await step('Goals: “Customize” copies a built-in goal into the editor', async () => {
  await page.click('.chip[data-goal="low-sugar"]');
  assert.equal(await text('#goal-edit'), '✏️ Customize');
  await page.click('#goal-edit');
  assert.equal(await page.inputValue('#goal-editor input[name=goal-name]'), 'My “Cut sugar”');
  assert.equal(await page.inputValue('input[name=w-sugars]'), '3'); // 2×
  await page.click('#goal-editor >> text=Cancel');
  assert.equal(await page.locator('.chip.custom').count(), 1, 'cancel saves nothing');
});

await step('Goals: edit, survive a reload, delete with undo', async () => {
  await page.click('.chip.custom');
  await page.click('#goal-edit');
  await page.fill('#goal-editor input[name=goal-name]', 'Lifting');
  await page.click('#goal-editor button[type=submit]');
  assert.equal(await text('.chip.custom'), '⭐ Lifting');
  await page.reload();
  assert.equal(await text('.chip[aria-checked="true"]'), '⭐ Lifting');
  await page.click('#goal-edit');
  expectConfirm = /^Delete the goal “Lifting”\?$/;
  await page.click('#goal-editor >> text=Delete');
  assert.equal(await page.locator('.chip.custom').count(), 0);
  assert.equal(await page.getAttribute('.chip[data-goal="general"]', 'aria-checked'), 'true');
  await page.click('#toast >> text=Undo');
  assert.equal(await text('.chip[aria-checked="true"]'), '⭐ Lifting');
});

await step('Goals: tampered saved goals are cleaned up, never trusted', async () => {
  await page.evaluate(() => localStorage.setItem('foodgrader-goals', JSON.stringify([
    { id: 'custom-evil', name: '<img src=x onerror=alert(1)>', weights: { sugars: 999, proteins: -5 }, targets: { calories: -1 } },
    { id: 'not-a-goal-id', name: 'skip me' },
  ])));
  await page.reload();
  assert.equal(await page.locator('.chip.custom').count(), 1);
  assert.equal(await text('.chip.custom'), '⭐ <img src=x onerror=alert(1)>'); // shown as text
  await page.click('.chip.custom');
  assert.equal(await text('#goal-note'), 'Sugar counts 3×, protein ½×.');
  await page.click('.chip[data-goal="general"]');
});

await step('no JavaScript errors on the page', async () => {
  assert.deepEqual(errors, []);
});

await page.screenshot({ path: join(root, 'test-e2e', 'last-run.png'), fullPage: true });
await browser.close();
server.close();
console.log(`\n${passed} e2e checks passed${process.exitCode ? ', some FAILED' : ''}`);
