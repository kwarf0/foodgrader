// Open Food Facts (https://world.openfoodfacts.org) — a free, open database
// of 3M+ packaged foods. Data is available under the Open Database License.

export const OFF_FIELDS = [
  'code', 'product_name', 'brands', 'nutriments', 'nutriscore', 'nutriscore_grade',
  'categories_tags', 'additives_tags', 'image_front_small_url', 'serving_size',
].join(',');

const SWEETENERS = ['e950', 'e951', 'e952', 'e954', 'e955', 'e957', 'e959', 'e960', 'e961', 'e962', 'e969'];

const has = (tags, list) => (tags || []).some((t) => list.includes(t));

/** Decide which Nutri-Score table applies. Prefer OFF's own classification. */
export function categoryFromOff(product) {
  const d = product?.nutriscore?.['2023']?.data;
  if (d) {
    if (d.is_water) return 'water';
    if (d.is_beverage) return 'beverage';
    if (d.is_cheese) return 'cheese';
    if (d.is_fat_oil_nuts_seeds) return 'fat';
    if (d.is_red_meat_product) return 'red_meat';
    return 'food';
  }
  const tags = product?.categories_tags || [];
  if (has(tags, ['en:unflavoured-waters', 'en:natural-mineral-waters', 'en:spring-waters'])) return 'water';
  if (has(tags, ['en:beverages']) && !has(tags, ['en:yogurts', 'en:dairy-desserts'])) return 'beverage';
  if (has(tags, ['en:cheeses'])) return 'cheese';
  if (has(tags, ['en:fats', 'en:vegetable-oils', 'en:nuts', 'en:seeds', 'en:nut-butters'])) return 'fat';
  if (has(tags, ['en:beef', 'en:pork', 'en:lamb', 'en:red-meats'])) return 'red_meat';
  return 'food';
}

function n(v) {
  if (v === '' || v == null) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

/**
 * Decide whether to read the "as sold" or "as prepared" nutrition facts.
 * Powders (cocoa, soup, cake mix) are graded as prepared, like Nutri-Score does.
 */
export function preparationFromOff(product) {
  const nm = product?.nutriments || {};
  const official = product?.nutriscore?.['2023']?.preparation;
  if (official === 'prepared') return 'prepared';
  if (official === 'as_sold') return 'as_sold';
  const core = ['energy-kj', 'energy-kcal', 'sugars', 'saturated-fat', 'salt'];
  const asSold = core.filter((k) => nm[`${k}_100g`] != null).length;
  const prepared = core.filter((k) => nm[`${k}_prepared_100g`] != null).length;
  return prepared > asSold ? 'prepared' : 'as_sold';
}

/** Turn an Open Food Facts product into the per-100 g record gradeFood() wants. */
export function productFromOff(product) {
  const raw = product?.nutriments || {};
  const preparation = preparationFromOff(product);
  const suffix = preparation === 'prepared' ? '_prepared_100g' : '_100g';
  const nm = {};
  for (const [k, v] of Object.entries(raw)) if (k.endsWith(suffix)) nm[k.slice(0, -suffix.length) + '_100g'] = v;
  // Fruit/veg estimates and energy units are only stored on the as-sold keys.
  for (const k of Object.keys(raw)) if (k.startsWith('fruits-') && nm[k] == null) nm[k] = raw[k];
  nm.energy_unit = raw.energy_unit;

  let energyKj = n(nm['energy-kj_100g']);
  if (energyKj == null && nm.energy_unit !== 'kcal') energyKj = n(nm.energy_100g);
  if (energyKj == null && n(nm['energy-kcal_100g']) != null) energyKj = n(nm['energy-kcal_100g']) * 4.184;

  let salt = n(nm.salt_100g);
  if (salt == null && n(nm.sodium_100g) != null) salt = n(nm.sodium_100g) * 2.5;

  let fruitVeg = n(nm['fruits-vegetables-legumes_100g']);
  if (fruitVeg == null) fruitVeg = n(nm['fruits-vegetables-legumes-estimate-from-ingredients_100g']);
  if (fruitVeg == null) fruitVeg = n(nm['fruits-vegetables-nuts-estimate-from-ingredients_100g']);

  const sweetenerComponent = product?.nutriscore?.['2023']?.data?.components?.negative
    ?.find((c) => c.id === 'non_nutritive_sweeteners');
  const sweeteners = sweetenerComponent
    ? sweetenerComponent.value > 0
    : (product?.additives_tags || []).some((t) => SWEETENERS.includes(t.replace(/^en:/, '')));

  const name = (product?.product_name || '').trim();
  const brand = (product?.brands || '').split(',')[0].trim();

  return {
    name: name || (brand ? `${brand} product` : `Product ${product?.code || ''}`.trim()),
    brand: brand || null,
    code: product?.code || null,
    category: categoryFromOff(product),
    energyKj,
    sugars: n(nm.sugars_100g),
    fat: n(nm.fat_100g),
    saturatedFat: n(nm['saturated-fat_100g']),
    salt,
    proteins: n(nm.proteins_100g),
    fiber: n(nm.fiber_100g),
    fruitVegPercent: fruitVeg,
    sweeteners,
    preparation,
  };
}

/** The official 2023 Nutri-Score Open Food Facts computed, if any. */
export function officialNutriScore(product) {
  const ns = product?.nutriscore?.['2023'];
  if (!ns || !ns.nutriscore_computed || !/^[a-e]$/.test(ns.grade || '')) return null;
  return { grade: ns.grade.toUpperCase(), score: ns.score };
}

/** Look a barcode up. Throws a friendly Error if it can't be found. */
export async function fetchProduct(barcode, fetchImpl = globalThis.fetch) {
  const code = String(barcode).replace(/\D/g, '');
  if (code.length < 6) throw new Error('That barcode looks too short — check the digits.');
  const url = `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${OFF_FIELDS}`;
  let res;
  try {
    res = await fetchImpl(url);
  } catch {
    throw new Error('Could not reach the food database. Check your internet connection.');
  }
  if (res.status === 404) throw new Error(`No product found for barcode ${code}.`);
  if (!res.ok) throw new Error(`Food database error (${res.status}). Try again in a moment.`);
  const data = await res.json();
  if (data.status === 0 || !data.product) throw new Error(`No product found for barcode ${code}.`);
  const p = { code, ...data.product };
  const food = productFromOff(p);
  if (food.energyKj == null && food.sugars == null) {
    throw new Error(`"${p.product_name || code}" has no nutrition facts in the database yet. Enter the label by hand.`);
  }
  return p;
}
