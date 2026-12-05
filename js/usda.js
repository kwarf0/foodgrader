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

/** "KELLOGG'S FROOT LOOPS" -> "Kellogg's Froot Loops" (no capital after an apostrophe). */
export function titleCase(text) {
  return String(text || '').toLowerCase().trim()
    .replace(/(^|[\s\-/(&,.+])([a-z])/g, (m, before, letter) => before + letter.toUpperCase())
    .replace(/(?<=\s)(And|Or|Of|With|In|The|A|An|For|To|On)(?=\s)/g, (w) => w.toLowerCase())
    .replace(/\bFl Oz\b/g, 'fl oz').replace(/(?<=\d\s?)Oz\b/g, 'oz');
}

/** Drop package sizes: "Lay's Classic Potato Chips 10 Ounce Plastic Bag" -> "Lay's Classic Potato Chips". */
export function cleanName(name) {
  const trimmed = String(name || '')
    .replace(/[,\s]+\d+(\.\d+)?\s*(fl\.?\s*oz|oz|ounces?|ct|count|pk|pack|lb|g|ml|l)\b.*$/i, '')
    .replace(/[,\s]+$/, '');
  return trimmed || String(name || '');
}

const METRIC_UNITS = new Set(['G', 'GRM', 'GM', 'ML', 'MLT']);

/**
 * Per-100 g values from the label (labelNutrients, per serving) — the numbers
 * printed on the package. Preferred over USDA's per-100 g listings, which are
 * sometimes duplicated with conflicting values (seen with Froot Loops).
 */
function fromLabel(food) {
  const label = food.labelNutrients || food.label?.nutrients;
  const size = Number(food.label?.servingSize ?? food.servingSize);
  const unit = String(food.label?.servingSizeUnit ?? food.servingSizeUnit ?? '').toUpperCase();
  if (!label || !(size > 0) || !METRIC_UNITS.has(unit)) return null;
  const per100 = (key) => {
    const v = label[key]?.value;
    return v == null || Number.isNaN(Number(v)) ? null : (Number(v) * 100) / size;
  };
  if (per100('calories') == null && per100('sugars') == null) return null;
  return {
    energyKcal: per100('calories'), sugars: per100('sugars'), fat: per100('fat'),
    saturatedFat: per100('saturatedFat'), sodiumMg: per100('sodium'), proteins: per100('protein'),
    fiber: per100('fiber'), servingGrams: size,
  };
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
export function productFromUsda(food, { useLabel = true } = {}) {
  const listed = nutrientMap(food);
  const label = useLabel ? fromLabel(food) : null;
  const pick = (labelValue, number) => (label ? labelValue : listed[number] ?? null);
  const kcal = pick(label?.energyKcal, NUTRIENTS.energyKcal);
  let energyKj = label ? null : listed[NUTRIENTS.energyKj] ?? null;
  if (energyKj == null && kcal != null) energyKj = kcal * KJ_PER_KCAL;
  const sodium = pick(label?.sodiumMg, NUTRIENTS.sodiumMg);
  const sugars = pick(label?.sugars, NUTRIENTS.sugars);
  const servingSize = Number(food.label?.servingSize ?? food.servingSize);
  const unit = String(food.label?.servingSizeUnit ?? food.servingSizeUnit ?? '').toUpperCase();
  return {
    name: cleanName(titleCase(food.description)) || `Product ${food.gtinUpc || ''}`.trim(),
    brand: titleCase(food.brandName || food.brandOwner) || null,
    code: food.gtinUpc || null,
    source: 'usda',
    category: categoryFromUsda(food, kcal, sugars),
    energyKj,
    sugars,
    fat: pick(label?.fat, NUTRIENTS.fat),
    saturatedFat: pick(label?.saturatedFat, NUTRIENTS.saturatedFat),
    salt: sodium == null ? null : (sodium * SALT_PER_SODIUM) / 1000,
    proteins: pick(label?.proteins, NUTRIENTS.proteins),
    fiber: pick(label?.fiber, NUTRIENTS.fiber),
    servingGrams: servingSize > 0 && METRIC_UNITS.has(unit) ? servingSize : null,
    servingText: food.householdServingFullText || null,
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
  const best = matches[0];
  // Second request: the full record has the per-serving label numbers.
  try {
    const detail = await fetchImpl(`https://api.nal.usda.gov/fdc/v1/food/${encodeURIComponent(best.fdcId)}`
      + `?api_key=${encodeURIComponent(apiKey || DEMO_KEY)}`);
    if (detail.status === 429) throw new UsdaLimitError('The USDA lookup limit is used up for now. Add your own free key in ⚙️ Settings, or enter the label by hand.');
    if (detail.ok) return { ...best, ...(await detail.json()) };
  } catch (err) {
    if (err instanceof UsdaLimitError) throw err;
  }
  return best; // fall back to the search result's per-100 g listing
}
