#!/usr/bin/env node
// Builds test/fixtures/off-sample.json: real products from Open Food Facts
// together with the official 2023 Nutri-Score that OFF computed for each one.
// The test suite uses this file to check FoodGrader against the official grades.
//
//   node scripts/fetch-sample.mjs                 # download (slow: OFF rate-limits search)
//   node scripts/fetch-sample.mjs --from DIR      # build from saved search-result JSON files

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFF_FIELDS } from '../js/off.js';

const CATEGORIES = ['snacks', 'breakfast-cereals', 'beverages', 'yogurts', 'cookies', 'sodas'];
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'off-sample.json');

async function download() {
  const pages = [];
  for (const cat of CATEGORIES) {
    const url = `https://world.openfoodfacts.org/api/v2/search?categories_tags_en=${cat}`
      + `&page_size=60&sort_by=unique_scans_n&fields=${OFF_FIELDS}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'FoodGrader class project' } });
    const text = await res.text();
    try {
      pages.push({ cat, products: JSON.parse(text).products });
      console.log(`${cat}: ok`);
    } catch {
      console.warn(`${cat}: skipped (rate-limited or error ${res.status})`);
    }
    await new Promise((r) => setTimeout(r, 8000)); // be polite: OFF allows ~10 searches/min
  }
  return pages;
}

function fromDir(dir) {
  return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({
    cat: f.replace(/\.json$/, ''),
    products: JSON.parse(readFileSync(join(dir, f), 'utf8')).products,
  }));
}

const i = process.argv.indexOf('--from');
const pages = i > 0 ? fromDir(process.argv[i + 1]) : await download();

const seen = new Set();
const products = [];
for (const { cat, products: list } of pages) {
  for (const p of list || []) {
    if (!p.code || seen.has(p.code)) continue;
    seen.add(p.code);
    // Keep only the fields the app and tests use, to keep the fixture small.
    const keep = [
      'energy-kj_100g', 'energy_100g', 'energy-kcal_100g', 'energy_unit', 'sugars_100g', 'fat_100g',
      'saturated-fat_100g', 'salt_100g', 'sodium_100g', 'proteins_100g', 'fiber_100g',
      'fruits-vegetables-legumes_100g', 'fruits-vegetables-legumes-estimate-from-ingredients_100g',
      'fruits-vegetables-nuts-estimate-from-ingredients_100g',
    ];
    for (const k of keep.slice()) if (!k.startsWith('fruits-') && k !== 'energy_unit') keep.push(k.replace('_100g', '_prepared_100g'));
    const nutriments = Object.fromEntries(keep.filter((k) => p.nutriments?.[k] != null).map((k) => [k, p.nutriments[k]]));
    products.push({
      code: p.code,
      sample_category: cat,
      product_name: p.product_name,
      brands: p.brands,
      categories_tags: p.categories_tags,
      additives_tags: p.additives_tags,
      nutriments,
      nutriscore: p.nutriscore?.['2023'] ? { 2023: p.nutriscore['2023'] } : undefined,
    });
  }
}

writeFileSync(out, JSON.stringify({
  source: 'Open Food Facts (https://world.openfoodfacts.org), Open Database License',
  retrieved: new Date().toISOString().slice(0, 10),
  products,
}, null, 1) + '\n');
console.log(`Wrote ${products.length} products to ${out}`);
