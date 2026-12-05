import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productFromOff, categoryFromOff, fetchProduct, preparationFromOff } from '../js/off.js';

test('reads per-100 g values and converts sodium to salt when salt is missing', () => {
  const food = productFromOff({
    product_name: 'Crackers', brands: 'Acme, Other',
    nutriments: { 'energy-kcal_100g': 450, sugars_100g: 5, 'saturated-fat_100g': 2, sodium_100g: 0.6, proteins_100g: 9 },
  });
  assert.equal(food.name, 'Crackers');
  assert.equal(food.brand, 'Acme');
  assert.ok(Math.abs(food.energyKj - 1882.8) < 0.01);
  assert.equal(food.salt, 1.5);
  assert.equal(food.fiber, null);
});

test('uses "as prepared" values for powders like cocoa mix', () => {
  const powder = {
    product_name: 'Cocoa powder',
    nutriscore: { 2023: { preparation: 'prepared', data: { is_beverage: 1 } } },
    nutriments: { 'energy-kj_prepared_100g': 304, sugars_prepared_100g: 9.5, sugars_100g: 75 },
  };
  assert.equal(preparationFromOff(powder), 'prepared');
  const food = productFromOff(powder);
  assert.equal(food.sugars, 9.5);
  assert.equal(food.energyKj, 304);
  assert.equal(food.category, 'beverage');
});

test('category falls back to category tags when OFF has no Nutri-Score data', () => {
  assert.equal(categoryFromOff({ categories_tags: ['en:beverages', 'en:sodas'] }), 'beverage');
  assert.equal(categoryFromOff({ categories_tags: ['en:natural-mineral-waters'] }), 'water');
  assert.equal(categoryFromOff({ categories_tags: ['en:dairies', 'en:cheeses'] }), 'cheese');
  assert.equal(categoryFromOff({ categories_tags: ['en:snacks', 'en:nuts'] }), 'fat');
  assert.equal(categoryFromOff({ categories_tags: ['en:snacks'] }), 'food');
});

test('detects artificial sweeteners from additives', () => {
  assert.equal(productFromOff({ additives_tags: ['en:e330', 'en:e951'] }).sweeteners, true);
  assert.equal(productFromOff({ additives_tags: ['en:e330'] }).sweeteners, false);
});

const fakeFetch = (status, body) => async () => ({ status, ok: status < 400, json: async () => body });

test('fetchProduct returns the product for a good barcode', async () => {
  const product = { product_name: 'Oats', nutriments: { sugars_100g: 1, 'energy-kj_100g': 1550 } };
  const p = await fetchProduct('0 12345 67890 5', fakeFetch(200, { status: 1, product }));
  assert.equal(p.product_name, 'Oats');
});

test('fetchProduct gives friendly errors', async () => {
  await assert.rejects(fetchProduct('123'), /too short/);
  await assert.rejects(fetchProduct('012345678905', fakeFetch(404, {})), /No product found/);
  await assert.rejects(fetchProduct('012345678905', fakeFetch(200, { status: 0 })), /No product found/);
  await assert.rejects(fetchProduct('012345678905', fakeFetch(503, {})), /error \(503\)/);
  await assert.rejects(fetchProduct('012345678905', async () => { throw new TypeError('offline'); }), /internet/);
  await assert.rejects(
    fetchProduct('012345678905', fakeFetch(200, { status: 1, product: { product_name: 'Empty', nutriments: {} } })),
    /no nutrition facts.*by hand/,
  );
});
