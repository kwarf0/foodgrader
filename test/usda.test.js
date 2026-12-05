import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { productFromUsda, fetchUsda, gtinVariants, categoryFromUsda, UsdaLimitError } from '../js/usda.js';
import { gradeFood, fromServingLabel } from '../js/grader.js';

const { foods } = JSON.parse(readFileSync(new URL('./fixtures/usda-sample.json', import.meta.url), 'utf8'));

test('barcode variants cover how brands submit UPCs', () => {
  assert.deepEqual(gtinVariants('016000275287'), ['00016000275287', '0016000275287', '016000275287', '16000275287']);
  assert.deepEqual(gtinVariants('5449000000996'), ['05449000000996', '5449000000996']);
  assert.deepEqual(gtinVariants(''), []);
});

test('reads the first ("as sold") listing when USDA repeats nutrients', () => {
  const cheerios = {
    description: 'CHEERIOS CEREAL', brandName: 'Cheerios', gtinUpc: '00016000275287', servingSizeUnit: 'GRM',
    foodNutrients: [
      { nutrientNumber: '208', value: 359 }, { nutrientNumber: '269', value: 5.13 },
      { nutrientNumber: '606', value: 1.28 }, { nutrientNumber: '307', value: 487 },
      { nutrientNumber: '203', value: 12.8 }, { nutrientNumber: '291', value: 10.3 },
      // second listing: prepared with milk
      { nutrientNumber: '208', value: 117 }, { nutrientNumber: '269', value: 4.94 },
    ],
  };
  const f = productFromUsda(cheerios);
  assert.equal(f.name, 'Cheerios Cereal');
  assert.ok(Math.abs(f.energyKj - 359 * 4.184) < 0.01);
  assert.equal(f.sugars, 5.13);
  assert.ok(Math.abs(f.salt - 1.2175) < 1e-9); // 487 mg sodium -> 1.22 g salt
  // By hand: energy 1502 kJ -> 4, sugar 5.1 -> 1, sat fat 1.3 -> 1, salt 1.22 g -> 6 = 12
  // (>= 11, so protein doesn't count); fiber 10.3 -> 5; score 7 -> C. Salt costs Cheerios.
  const r = gradeFood(f);
  assert.equal(r.nutriScore, 7);
  assert.equal(r.grade, 'C');
});

test('drinks, water and ml-measured foods are told apart', () => {
  const drink = { foodCategory: 'Non Alcoholic Beverages - Ready to Drink', servingSizeUnit: 'MLT' };
  assert.equal(categoryFromUsda(drink, 45, 10), 'beverage');
  assert.equal(categoryFromUsda({ foodCategory: 'Water', servingSizeUnit: 'MLT', ingredients: 'CARBONATED WATER' }, 0, 0), 'water');
  assert.equal(categoryFromUsda({ foodCategory: 'Water', ingredients: 'WATER, SUCRALOSE' }, 0, 0), 'beverage');
  assert.equal(categoryFromUsda({ foodCategory: 'Prepared Soups', servingSizeUnit: 'MLT' }, 30, 1), 'food');
  assert.equal(categoryFromUsda({ foodCategory: 'Cream/Cream Substitutes', servingSizeUnit: 'MLT' }, 300, 1), 'food');
  assert.equal(categoryFromUsda({ foodCategory: 'Snacks', servingSizeUnit: 'GRM' }, 500, 3), 'food');
});

test('artificial sweeteners are spotted in the ingredient list', () => {
  assert.equal(productFromUsda({ ingredients: 'CARBONATED WATER, ASPARTAME, CITRIC ACID' }).sweeteners, true);
  assert.equal(productFromUsda({ ingredients: 'WATER, SUGAR' }).sweeteners, false);
});

test('real US sample: the label matches hand entry, and mostly matches USDA per-100 g data', () => {
  // The app reads the per-serving label. Check it against (1) typing the same label into
  // the hand-entry form and (2) USDA's separate per-100 g listing of the same product.
  let agree = 0;
  let total = 0;
  for (const food of foods) {
    const p = productFromUsda(food);
    const app = gradeFood(p);
    const v = (k) => food.label.nutrients[k]?.value;
    const typed = gradeFood(fromServingLabel({
      name: food.description, servingGrams: food.label.servingSize, calories: v('calories'), fat: v('fat'),
      saturatedFat: v('saturatedFat'), sodiumMg: v('sodium'), sugars: v('sugars'), fiber: v('fiber'),
      protein: v('protein'), category: p.category, sweeteners: p.sweeteners, fruitVegPercent: '',
    }));
    assert.equal(app.score, typed.score, `${food.description}: label vs hand entry`);
    const label = gradeFood(productFromUsda(food, { useLabel: false }));
    if (!app.grade || !label.grade) continue;
    total++;
    if (app.grade === label.grade) agree++;
  }
  assert.ok(total >= 130, `only ${total} gradable US foods`);
  assert.ok(agree / total >= 0.97, `${agree}/${total} agree`);
});

test('every real US food gets a grade (no false "bad data" alarms)', () => {
  for (const food of foods) {
    const r = gradeFood(productFromUsda(food));
    assert.ok(r.grade, `${food.description}: ${[...r.missing, ...r.problems]}`);
  }
});

const reply = (status, body, detail) => async (url) => {
  (reply.urls ??= []).push(url);
  if (url.includes('/fdc/v1/food/') && detail) return { status: 200, ok: true, json: async () => detail };
  return { status, ok: status < 400, json: async () => body };
};

test('fetchUsda finds the exact barcode, newest submission, then reads its label', async () => {
  reply.urls = [];
  const hit = { fdcId: 2, gtinUpc: '00016000275287', description: 'CHEERIOS', publishedDate: '2024-01-01' };
  const old = { ...hit, fdcId: 1, publishedDate: '2020-01-01' };
  const other = { fdcId: 3, gtinUpc: '00016000999999', description: 'OTHER' };
  const detail = { fdcId: 2, servingSize: 39, servingSizeUnit: 'GRM', labelNutrients: { calories: { value: 140 } } };
  const food = await fetchUsda('016000275287', 'abc', reply(200, { foods: [other, old, hit] }, detail));
  assert.equal(food.description, 'CHEERIOS');
  assert.equal(food.labelNutrients.calories.value, 140);
  const search = new URL(reply.urls[0]);
  assert.equal(search.searchParams.get('query'), '00016000275287 0016000275287 016000275287 16000275287');
  assert.equal(search.searchParams.get('requireAllWords'), 'false');
  assert.equal(search.searchParams.get('api_key'), 'abc');
  assert.match(reply.urls[1], /\/fdc\/v1\/food\/2\?api_key=abc$/);
});

test('label numbers win over conflicting per-100 g listings (real Froot Loops case)', () => {
  const frootLoops = {
    description: "KELLOGG'S FROOT LOOPS CEREAL", servingSize: 39, servingSizeUnit: 'GRM', householdServingFullText: '1 1/3 Cup',
    // USDA's search result listed a wrong set first: 538 cal, 56 g sugar, 20 g protein per 100 g.
    foodNutrients: [
      { nutrientNumber: '208', value: 538 }, { nutrientNumber: '269', value: 56.4 }, { nutrientNumber: '203', value: 20.5 },
      { nutrientNumber: '606', value: 2.56 }, { nutrientNumber: '307', value: 718 }, { nutrientNumber: '291', value: 5.1 },
      { nutrientNumber: '208', value: 374 }, { nutrientNumber: '269', value: 31.3 }, { nutrientNumber: '203', value: 5.7 },
    ],
    labelNutrients: {
      calories: { value: 146 }, fat: { value: 1.48 }, saturatedFat: { value: 0.741 }, sodium: { value: 206 },
      sugars: { value: 12.2 }, fiber: { value: 2.22 }, protein: { value: 2.22 },
    },
  };
  const f = productFromUsda(frootLoops);
  assert.equal(f.name, "Kellogg's Froot Loops Cereal");
  assert.ok(Math.abs(f.sugars - 31.28) < 0.01); // 12.2 g per 39 g serving
  assert.equal(f.servingGrams, 39);
  assert.equal(f.servingText, '1 1/3 Cup');
  assert.equal(gradeFood(f).grade, 'D');
  assert.equal(gradeFood(productFromUsda(frootLoops, { useLabel: false })).grade, 'F'); // the bad listing
});

test('fetchUsda: not found, rate limit and bad key', async () => {
  assert.equal(await fetchUsda('012345678905', 'k', reply(200, { foods: [] })), null);
  await assert.rejects(fetchUsda('012345678905', 'k', reply(429, {})), UsdaLimitError);
  await assert.rejects(fetchUsda('012345678905', 'k', reply(403, {})), /key/);
  await assert.rejects(fetchUsda('012345678905', 'k', async () => { throw new TypeError('offline'); }), /internet/);
});

test('product names are cleaned of sizes, pack counts and repeated flavors', async () => {
  const { cleanName, titleCase } = await import('../js/usda.js');
  const clean = (s) => cleanName(titleCase(s));
  assert.equal(clean('.75OZ DORITOS NACHO'), 'Doritos Nacho');
  assert.equal(clean('DORITOS, TORTILLA CHIPS, NACHO CHEESE, NACHO CHEES'), 'Doritos, Tortilla Chips, Nacho Cheese');
  assert.equal(clean('RED BULL ENERGY DRINK, 8.4 FL OZ, 6 COUNT'), 'Red Bull Energy Drink');
  assert.equal(clean("KELLOGG'S FROOT LOOPS CEREAL .75OZ"), "Kellogg's Froot Loops Cereal");
  assert.equal(clean('TORTILLA CHIPS1.125 OUNCE PLASTIC BAG'), 'Tortilla Chips');
  assert.equal(clean('V8 100% JUICE'), 'V8 100% Juice'); // numbers that aren't sizes stay
  assert.equal(clean('7 UP'), '7 Up');
  assert.equal(clean('DORITOS COOL RANCH 8Z'), 'Doritos Cool Ranch');
  assert.equal(productFromUsda({ description: 'X', householdServingFullText: 'None' }).servingText, null);
});

test('searchUsda merges multi-packs, keeps different sizes, puts US products first', async () => {
  const { searchUsda } = await import('../js/usda.js');
  const can = (fdcId, size, extra = {}) => ({
    fdcId, gtinUpc: String(fdcId), brandName: 'RED BULL', servingSize: size, servingSizeUnit: 'MLT',
    description: `RED BULL ENERGY DRINK, ${size === 250 ? '8.4' : '12'} FL OZ, 4 COUNT`, publishedDate: '2023-01-01', ...extra,
  });
  const foods = [
    can(1, 355, { marketCountry: 'Canada' }), can(2, 250), can(3, 250, { publishedDate: '2024-01-01', description: 'RED BULL ENERGY DRINK, 8.4 FL OZ, 24 COUNT' }),
    can(4, 355, { householdServingFullText: '1 Can (12 fl oz/355 mL)' }),
  ];
  let url;
  const results = await searchUsda('red bull', 'k', async (u) => { url = new URL(u); return { status: 200, ok: true, json: async () => ({ foods }) }; });
  assert.equal(url.searchParams.get('query'), 'red bull');
  assert.equal(url.searchParams.get('requireAllWords'), 'true');
  // 2+3 merge (newest kept); 1+4 are the same 12 oz can: the US one (4) is kept.
  assert.deepEqual(results.map((r) => r.fdcId), [4, 3]);
  assert.equal(results[1].name, 'Red Bull Energy Drink');
  assert.equal(results[1].serving, '8.5 fl oz');
  assert.equal(results[0].serving, '1 Can (12 fl oz/355 mL)');
  // A foreign product with no US version stays, after the US ones.
  const withImport = await searchUsda('red bull', 'k', async () => ({ status: 200, ok: true, json: async () => ({
    foods: [can(9, 330, { marketCountry: 'New Zealand' }), can(2, 250)] }) }));
  assert.deepEqual(withImport.map((r) => r.fdcId), [2, 9]);
  assert.deepEqual(await searchUsda('a', 'k', () => { throw new Error('should not be called'); }), []);
});

test('missing saturated fat counts as all of the fat (never flatters)', () => {
  // A US Red Bull label: "Not a significant source of saturated fat", total fat 0 g.
  const redBull = gradeFood({ category: 'beverage', energyKj: 184, sugars: 10.4, fat: 0, salt: 0.105, proteins: 0 });
  assert.equal(redBull.grade, 'F');
  assert.equal(redBull.food.saturatedFat, 0);
  const bar = gradeFood({ energyKj: 1800, sugars: 20, fat: 9, salt: 0.3, proteins: 5 });
  assert.equal(bar.food.saturatedFat, 9);
  assert.ok(bar.warnings.some((w) => w.includes('counted as saturated')));
  // Without total fat either, there's nothing to go on: no grade.
  assert.equal(gradeFood({ energyKj: 1800, sugars: 20, salt: 0.3 }).grade, null);
});

test('searchUsda ranks products named after the search above ingredient-only matches', async () => {
  const { searchUsda } = await import('../js/usda.js');
  const foods = [
    { fdcId: 1, description: 'ROASTED RED PEPPER PINWHEEL SNACK', brandName: 'FRESH MIX', servingSize: 100, servingSizeUnit: 'GRM' },
    { fdcId: 2, description: 'ENERGY DRINK', brandName: 'RED BULL', servingSize: 250, servingSizeUnit: 'MLT' },
  ];
  const results = await searchUsda('red bull', 'k', async () => ({ status: 200, ok: true, json: async () => ({ foods }) }));
  assert.deepEqual(results.map((r) => r.fdcId), [2, 1]);
});
