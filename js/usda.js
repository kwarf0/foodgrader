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
  let trimmed = String(name || '')
    .replace(/^\.?\d+(\.\d+)?\s*(oz|fl\s*oz|ct)\b\s*/i, '') // ".75oz Doritos Nacho"
    .replace(/(?:[,\s]+|(?<=[a-z]))\.?\d+(\.\d+)?\s*(fl\.?\s*oz|oz|z|ounces?|ct|count|pk|pack|lb|g|ml|l)\b.*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[,\s]+$/, '');
  // USDA often repeats the flavor at the end, sometimes cut off:
  // "Doritos, Tortilla Chips, Nacho Cheese, Nacho Chees" -> "Doritos, Tortilla Chips, Nacho Cheese"
  const parts = trimmed.split(/,\s*/);
  while (parts.length > 1) {
    const last = parts[parts.length - 1].toLowerCase();
    const before = parts.slice(0, -1).join(', ').toLowerCase();
    if (last && before.includes(last)) parts.pop();
    else if (last.length >= 4 && parts.slice(0, -1).some((p) => p.toLowerCase().startsWith(last))) parts.pop();
    else break;
  }
  trimmed = parts.join(', ');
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
    servingText: servingText(food) || null,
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
const API = 'https://api.nal.usda.gov/fdc/v1';
const LIMIT_MESSAGE = 'The USDA lookup limit is used up for now. Add your own free key in ⚙️ Settings, or enter the label by hand.';

/** GET a USDA API path with the key; friendly errors for the usual failures. */
async function usdaGet(path, params, apiKey, fetchImpl) {
  const query = new URLSearchParams({ api_key: apiKey || DEMO_KEY, ...params });
  let res;
  try {
    res = await fetchImpl(`${API}${path}?${query}`);
  } catch {
    throw new Error('Could not reach the USDA food database. Check your internet connection.');
  }
  if (res.status === 429) throw new UsdaLimitError(LIMIT_MESSAGE);
  if (res.status === 401 || res.status === 403) {
    throw new UsdaLimitError('The USDA key in ⚙️ Settings was rejected. Check it, or clear it to use the demo key.');
  }
  if (!res.ok) throw new Error(`USDA database error (${res.status}).`);
  return res.json();
}

/** The full record for one food: it has the per-serving label numbers. */
export function fetchUsdaFood(fdcId, apiKey = DEMO_KEY, fetchImpl = globalThis.fetch) {
  return usdaGet(`/food/${encodeURIComponent(fdcId)}`, {}, apiKey, fetchImpl);
}

/** "1 Can (8.4 fl oz/250 mL)" stays; "12 OZA" or a bare number becomes "355 ml" / "28 g". */
/** USDA sometimes stores the literal word "None" as serving text. */
const servingText = (food) => {
  const text = String(food.householdServingFullText || '').trim();
  return /^(none|null|n\/a)$/i.test(text) ? '' : text;
};

function servingSummary(food) {
  const text = servingText(food);
  if (text && !/^[\d.\s]*(oza|onz|grm|mlt)?$/i.test(text)) return text;
  const size = Number(food.servingSize);
  const unit = String(food.servingSizeUnit || '').toUpperCase();
  if (!(size > 0) || !METRIC_UNITS.has(unit)) return null;
  return unit === 'MLT' || unit === 'ML' ? `${(size / 29.5735).toFixed(1).replace(/\.0$/, '')} fl oz` : `${Math.round(size)} g`;
}

const foreign = (food) => (food.marketCountry && !/^(US|United States)$/i.test(food.marketCountry) ? 1 : 0);
const newest = (a, b) => String(a.publishedDate || a.modifiedDate || '') > String(b.publishedDate || b.modifiedDate || '');

/**
 * Search US branded foods by name. Merges the many near-duplicate submissions
 * (same product in different pack sizes) and returns at most `limit` results,
 * most relevant first: [{ fdcId, gtinUpc, name, brand }].
 */
export async function searchUsda(text, apiKey = DEMO_KEY, fetchImpl = globalThis.fetch, limit = 10) {
  const words = String(text || '').trim();
  if (words.length < 2) return [];
  const data = await usdaGet('/foods/search', {
    dataType: 'Branded', pageSize: '50', requireAllWords: 'true', query: words,
  }, apiKey, fetchImpl);
  const merged = new Map();
  for (const food of data.foods || []) {
    const name = cleanName(titleCase(food.description));
    const brand = titleCase(food.brandName || food.brandOwner) || null;
    // Same product in multi-packs merges; a different can or bag size stays separate.
    const key = `${brand}|${name}|${Math.round(Number(food.servingSize) || 0)}`.toLowerCase();
    const prev = merged.get(key);
    // Prefer a US submission, then the newest. (Map keeps the first position.)
    const better = !prev || foreign(prev.food) > foreign(food)
      || (foreign(prev.food) === foreign(food) && newest(food, prev.food));
    if (better) merged.set(key, { food, name, brand });
  }
  // USDA also matches words in ingredient lists ("red bull" finds a red pepper snack).
  // Rank products with every word in their name or brand first, then US before imports.
  const terms = words.toLowerCase().split(/\s+/).filter(Boolean);
  const offTopic = (x) => (terms.every((t) => `${x.brand || ''} ${x.name}`.toLowerCase().includes(t)) ? 0 : 1);
  const usFirst = [...merged.values()].sort((a, b) => offTopic(a) - offTopic(b) || foreign(a.food) - foreign(b.food));
  return usFirst.slice(0, limit).map(({ food, name, brand }) => ({
    fdcId: food.fdcId, gtinUpc: food.gtinUpc, name, brand, serving: servingSummary(food),
  }));
}

export async function fetchUsda(code, apiKey = DEMO_KEY, fetchImpl = globalThis.fetch) {
  const variants = gtinVariants(code);
  if (!variants.length) return null;
  // Plain words matching ANY variant. (A `gtinUpc:"..." OR ...` field query is
  // rejected intermittently with HTTP 400 by USDA's servers; this form is reliable.)
  const data = await usdaGet('/foods/search', {
    dataType: 'Branded', pageSize: '10', requireAllWords: 'false', query: variants.join(' '),
  }, apiKey, fetchImpl);
  const bare = variants[0].replace(/^0+/, '');
  const matches = (data.foods || []).filter((f) => String(f.gtinUpc || '').replace(/^0+/, '') === bare);
  if (!matches.length) return null;
  // Several submissions of one product: prefer the newest.
  matches.sort((a, b) => String(b.publishedDate || b.modifiedDate || '').localeCompare(String(a.publishedDate || a.modifiedDate || '')));
  const best = matches[0];
  // Second request: the full record has the per-serving label numbers.
  try {
    return { ...best, ...(await fetchUsdaFood(best.fdcId, apiKey, fetchImpl)) };
  } catch (err) {
    if (err instanceof UsdaLimitError) throw err;
    return best; // fall back to the search result's per-100 g listing
  }
}
