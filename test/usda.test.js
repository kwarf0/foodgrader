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

test('real US sample: per-100 g data agrees with the printed label', () => {
  // Grade each product twice: from USDA's per-100 g values (what the app uses) and
  // from the per-serving numbers on the package label (converted like manual entry).
  let agree = 0;
  let total = 0;
  for (const food of foods) {
    const app = gradeFood(productFromUsda(food));
    const p = productFromUsda(food);
    const v = (k) => food.label.nutrients[k]?.value;
    const label = gradeFood(fromServingLabel({
      name: food.description, servingGrams: food.label.servingSize, calories: v('calories'), fat: v('fat'),
      saturatedFat: v('saturatedFat'), sodiumMg: v('sodium'), sugars: v('sugars'), fiber: v('fiber'),
      protein: v('protein'), category: p.category, sweeteners: p.sweeteners, fruitVegPercent: '',
    }));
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

const reply = (status, body) => async (url) => { reply.url = url; return { status, ok: status < 400, json: async () => body }; };

test('fetchUsda searches every barcode variant and returns the exact match', async () => {
  const hit = { gtinUpc: '00016000275287', description: 'CHEERIOS', publishedDate: '2024-01-01' };
  const old = { ...hit, publishedDate: '2020-01-01' };
  const other = { gtinUpc: '00016000999999', description: 'OTHER' };
  const food = await fetchUsda('016000275287', 'abc', reply(200, { foods: [other, old, hit] }));
  assert.equal(food, hit); // exact barcode, newest submission
  const url = new URL(reply.url);
  assert.equal(url.searchParams.get('query'), '00016000275287 0016000275287 016000275287 16000275287');
  assert.equal(url.searchParams.get('requireAllWords'), 'false');
  assert.match(reply.url, /api_key=abc/);
});

test('fetchUsda: not found, rate limit and bad key', async () => {
  assert.equal(await fetchUsda('012345678905', 'k', reply(200, { foods: [] })), null);
  await assert.rejects(fetchUsda('012345678905', 'k', reply(429, {})), UsdaLimitError);
  await assert.rejects(fetchUsda('012345678905', 'k', reply(403, {})), /key/);
  await assert.rejects(fetchUsda('012345678905', 'k', async () => { throw new TypeError('offline'); }), /internet/);
});
