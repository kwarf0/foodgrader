// USDA FoodData Central (https://fdc.nal.usda.gov) — the US government's database
// of ~450,000 branded US foods, searchable by UPC barcode. Public domain (CC0).
// Used as a backup when Open Food Facts doesn't know a product.
//
// It needs an api.data.gov key. "DEMO_KEY" works for anyone but is limited to a
// few lookups per hour per network, so users can save their own free key.

import { KJ_PER_KCAL, SALT_PER_SODIUM } from './grader.js';

export const DEMO_KEY = 'DEMO_KEY';
export const KEY_SIGNUP_URL = 'https://api.data.gov/signup/';

// USDA nutrient numbers (stable across their API versions).
const NUTRIENTS = {
  energyKcal: '208',
  energyKj: '268',
  sugars: '269',
  fat: '204',
  saturatedFat: '606',
  sodiumMg: '307',
  proteins: '203',
  fiber: '291',
};
const WANTED = new Set(Object.values(NUTRIENTS));

const SWEETENER_WORDS = /aspartame|sucralose|acesulfame|saccharin|cyclamate|neotame|advantame|stevia|steviol|rebaudioside|reb m|monk fruit extract|luo han guo/i;
const DRINK_WORDS = /beverage|drink|soda|water|juice|tea\b|coffee|lemonade|smoothie|kombucha|milk substitute/i;

/** All the ways a UPC/EAN might be stored: USDA keeps whatever the brand sent. */
export function gtinVariants(code) {
  const bare = String(code).replace(/\D/g, '').replace(/^0+/, '');
  if (!bare) return [];
  return [...new Set([14, 13, 12, 11].filter((n) => n >= bare.length).map((n) => bare.padStart(n, '0')))];
}

/**
 * Read nutrients from a USDA food (search-result or detail shape).
 * USDA sometimes lists a nutrient several times (as sold, then prepared
 * variants); the first listing is the "as sold" label value.
 */
function nutrientMap(food) {
  const map = {};
  for (const n of food.foodNutrients || []) {
    const number = String(n.nutrientNumber ?? n.nutrient?.number ?? '');
    const value = n.value ?? n.amount;
    if (!WANTED.has(number) || value == null || number in map) continue;
    map[number] = Number(value);
  }
  return map;
}

export function categoryFromUsda(food, energyKcal, sugars) {
  const cat = `${food.foodCategory || ''} ${food.brandedFoodCategory || ''}`;
  const unit = String(food.servingSizeUnit || '').toUpperCase();
  // Soups, sauces and creamers are measured in ml too, but they are not drinks.
  const notDrink = /soup|sauce|cream|dressing|condiment|oil|syrup|dip|spread|gravy/i.test(cat);
  const isDrink = !notDrink && (DRINK_WORDS.test(cat) || unit === 'MLT' || unit === 'ML');
  if (!isDrink) return 'food';
  const plainWater = /water/i.test(cat) && !SWEETENER_WORDS.test(food.ingredients || '')
    && !(energyKcal > 0) && !(sugars > 0);
  return plainWater ? 'water' : 'beverage';
}

/** Turn a USDA branded food into the per-100 g record gradeFood() wants. */
export function productFromUsda(food) {
  const n = nutrientMap(food);
  let energyKj = n[NUTRIENTS.energyKj] ?? null;
  if (energyKj == null && n[NUTRIENTS.energyKcal] != null) energyKj = n[NUTRIENTS.energyKcal] * KJ_PER_KCAL;
  const sodium = n[NUTRIENTS.sodiumMg];
  const title = (s) => String(s || '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim();
  return {
    name: title(food.description) || `Product ${food.gtinUpc || ''}`.trim(),
    brand: title(food.brandName || food.brandOwner) || null,
    code: food.gtinUpc || null,
    source: 'usda',
    category: categoryFromUsda(food, n[NUTRIENTS.energyKcal], n[NUTRIENTS.sugars]),
    energyKj,
    sugars: n[NUTRIENTS.sugars] ?? null,
    fat: n[NUTRIENTS.fat] ?? null,
    saturatedFat: n[NUTRIENTS.saturatedFat] ?? null,
    salt: sodium == null ? null : (sodium * SALT_PER_SODIUM) / 1000,
    proteins: n[NUTRIENTS.proteins] ?? null,
    fiber: n[NUTRIENTS.fiber] ?? null,
    fruitVegPercent: null, // not in USDA data; counts as 0 (never flatters a food)
    sweeteners: SWEETENER_WORDS.test(food.ingredients || ''),
    preparation: 'as_sold',
  };
}

export class UsdaLimitError extends Error {}

/**
 * Look a barcode up in USDA FoodData Central.
 * Resolves to the best-matching food, or null if USDA doesn't have it.
 */
export async function fetchUsda(code, apiKey = DEMO_KEY, fetchImpl = globalThis.fetch) {
  const variants = gtinVariants(code);
  if (!variants.length) return null;
  // Plain words matching ANY variant. (A `gtinUpc:"..." OR ...` field query is
  // rejected intermittently with HTTP 400 by USDA's servers; this form is reliable.)
  const query = variants.join(' ');
  const url = 'https://api.nal.usda.gov/fdc/v1/foods/search'
    + `?api_key=${encodeURIComponent(apiKey || DEMO_KEY)}`
    + `&dataType=Branded&pageSize=10&requireAllWords=false&query=${encodeURIComponent(query)}`;
  let res;
  try {
    res = await fetchImpl(url);
  } catch {
    throw new Error('Could not reach the USDA food database. Check your internet connection.');
  }
  if (res.status === 429) {
    throw new UsdaLimitError('The USDA lookup limit is used up for now. Add your own free key in ⚙️ Settings, or enter the label by hand.');
  }
  if (res.status === 401 || res.status === 403) {
    throw new UsdaLimitError('The USDA key in ⚙️ Settings was rejected. Check it, or clear it to use the demo key.');
  }
  if (!res.ok) throw new Error(`USDA database error (${res.status}).`);
  const data = await res.json();
  const bare = variants[0].replace(/^0+/, '');
  const matches = (data.foods || []).filter((f) => String(f.gtinUpc || '').replace(/^0+/, '') === bare);
  if (!matches.length) return null;
  // Several submissions of one product: prefer the newest.
  matches.sort((a, b) => String(b.publishedDate || b.modifiedDate || '').localeCompare(String(a.publishedDate || a.modifiedDate || '')));
  return matches[0];
}
