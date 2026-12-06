// Finding foods: barcode lookups, name search and picked search results.
// Every function resolves to a "picked food": { input, source, label? }, where input is
// the per-100 g record gradeFood() reads and source is 'off', 'usda' or 'manual'.

import { gradeFood, fromServingLabel } from './grader.js';
import { fetchProduct, productFromOff, normalizeBarcode } from './off.js';
import { SAMPLE_PRODUCTS } from './samples.js';
import { fetchUsda, fetchUsdaFood, searchUsda, productFromUsda, UsdaLimitError, DEMO_KEY } from './usda.js';
import { store, bareCode } from './storage.js';

export function inputFromLabel(data) {
  return fromServingLabel({
    ...data,
    category: data.isDrink ? 'beverage' : 'food',
    sweeteners: Boolean(data.sweeteners),
    fruitVegPercent: data.fruitVegPercent === '' || data.fruitVegPercent == null ? null : Number(data.fruitVegPercent),
  });
}

const fromLabel = (label) => ({ input: inputFromLabel(label), source: 'manual', label });
const mineFor = (code) => code && store.myFoods.find((f) => f.code && bareCode(f.code) === bareCode(code));

/** Is this text a barcode (only digits, spaces and dashes; 6+ digits)? */
export const isBarcode = (text) => /^[\d\s-]+$/.test(String(text).trim()) && String(text).replace(/\D/g, '').length >= 6;

/**
 * Look a barcode up: your saved label, then the built-in products, then Open Food Facts,
 * then USDA. Resolves to a picked food (possibly ungradable, to show what's wrong);
 * rejects with a friendly message when nothing is found.
 */
export async function foodFromBarcode(barcode) {
  const code = normalizeBarcode(barcode || '');
  const mine = mineFor(code);
  if (mine) return fromLabel(mine); // your own label wins over every database
  const sample = SAMPLE_PRODUCTS[code.replace(/^0+/, '')];
  if (sample) {
    return sample.source === 'usda'
      ? { input: productFromUsda(sample.product), source: 'usda' }
      : { input: productFromOff(sample.product), source: 'off' };
  }
  let offInput = null;
  let offError = null;
  try {
    offInput = productFromOff(await fetchProduct(code));
    if (gradeFood(offInput).grade) return { input: offInput, source: 'off' };
  } catch (err) {
    offError = err;
  }
  let usdaError = null;
  try {
    const food = await fetchUsda(code, store.usdaKey || DEMO_KEY);
    if (food) {
      const input = productFromUsda(food);
      if (gradeFood(input).grade || !offInput) return { input, source: 'usda' };
    }
  } catch (err) {
    usdaError = err;
  }
  if (offInput) return { input: offInput, source: 'off' }; // show what's wrong with it
  const offline = /internet/.test(offError?.message || '') && /internet/.test(usdaError?.message || '');
  if (offline) throw new Error(offError.message);
  if (usdaError instanceof UsdaLimitError) throw new Error(`Not in Open Food Facts. ${usdaError.message}`);
  throw new Error(`Barcode ${code} isn't in either food database. Enter the label by hand — it works for any food, and it's saved to My foods.`);
}

const matchesWords = (text, query) => {
  const hay = String(text || '').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

/** Instant, offline matches: your saved labels, then the built-in products. */
export function localMatches(query) {
  return [
    ...store.myFoods.filter((f) => matchesWords(f.name, query))
      .map((label) => ({ kind: 'mine', name: label.name, label })),
    ...Object.entries(SAMPLE_PRODUCTS).map(([code, s]) => ({ code, food: productFromUsda(s.product) }))
      .filter(({ food }) => matchesWords(`${food.brand} ${food.name}`, query))
      .map(({ code, food }) => ({ kind: 'sample', name: food.name, brand: food.brand, code })),
  ];
}

/** USDA name search, minus anything already in the local matches. Resolves to { results, error }. */
export async function searchOnline(query, local = []) {
  try {
    const found = (await searchUsda(query, store.usdaKey || DEMO_KEY)).map((r) => ({ kind: 'usda', ...r }));
    const seen = new Set(local.map((r) => `${r.name}|${r.brand || ''}`.toLowerCase()));
    return { results: found.filter((r) => !seen.has(`${r.name}|${r.brand || ''}`.toLowerCase())), error: '' };
  } catch (err) {
    return { results: [], error: err.message };
  }
}

/** Turn a search result into a picked food (one more request for USDA results). */
export async function foodFromResult(result) {
  if (result.kind === 'mine') return fromLabel(result.label);
  if (result.kind === 'sample') return foodFromBarcode(result.code);
  const mine = mineFor(result.gtinUpc);
  if (mine) return fromLabel(mine); // you corrected this product before
  const food = await fetchUsdaFood(result.fdcId, store.usdaKey || DEMO_KEY);
  // The search result's name/brand/barcode fill any gaps in the full record.
  const base = { description: result.name, brandName: result.brand, gtinUpc: result.gtinUpc };
  return { input: productFromUsda({ ...base, ...food }), source: 'usda' };
}

export const SEARCH_TAGS = { mine: 'My foods', sample: 'Built-in', usda: 'USDA' };
