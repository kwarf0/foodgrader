#!/usr/bin/env node
// Builds test/fixtures/usda-sample.json: real US branded foods from USDA FoodData Central.
// Each entry keeps the search result (what the app reads, per 100 g) and the
// per-serving numbers printed on the label, so tests can cross-check the two.
//
//   USDA_API_KEY=... node scripts/fetch-usda-sample.mjs     # download
//   node scripts/fetch-usda-sample.mjs --from DIR           # from saved search_*.json + details.json

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const QUERIES = ['potato chips', 'breakfast cereal', 'soda', 'granola bar', 'yogurt', 'sparkling water'];
const KEEP_NUTRIENTS = new Set(['208', '268', '269', '204', '606', '307', '203', '291']);
const out = new URL('../test/fixtures/usda-sample.json', import.meta.url);

async function download() {
  const key = process.env.USDA_API_KEY || 'DEMO_KEY';
  const api = 'https://api.nal.usda.gov/fdc/v1';
  const searches = [];
  for (const q of QUERIES) {
    const res = await fetch(`${api}/foods/search?api_key=${key}&dataType=Branded&pageSize=25`
      + `&sortBy=publishedDate&sortOrder=desc&query=${encodeURIComponent(q)}`);
    searches.push(await res.json());
  }
  const ids = [...new Set(searches.flatMap((s) => (s.foods || []).map((f) => f.fdcId)))];
  const details = [];
  for (let i = 0; i < ids.length; i += 20) {
    const res = await fetch(`${api}/foods?api_key=${key}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fdcIds: ids.slice(i, i + 20) }),
    });
    details.push(...(await res.json()));
  }
  return { searches, details };
}

function fromDir(dir) {
  const searches = readdirSync(dir).filter((f) => f.startsWith('search_'))
    .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
  return { searches, details: JSON.parse(readFileSync(`${dir}/details.json`, 'utf8')) };
}

const i = process.argv.indexOf('--from');
const { searches, details } = i > 0 ? fromDir(process.argv[i + 1]) : await download();
const label = new Map(details.map((d) => [d.fdcId, d]));

const seen = new Set();
const foods = [];
for (const s of searches) {
  for (const f of s.foods || []) {
    if (seen.has(f.fdcId) || !label.get(f.fdcId)?.labelNutrients) continue;
    seen.add(f.fdcId);
    const d = label.get(f.fdcId);
    foods.push({
      fdcId: f.fdcId,
      gtinUpc: f.gtinUpc,
      description: f.description,
      brandName: f.brandName,
      brandOwner: f.brandOwner,
      foodCategory: f.foodCategory,
      servingSize: f.servingSize,
      servingSizeUnit: f.servingSizeUnit,
      ingredients: f.ingredients,
      publishedDate: f.publishedDate,
      // Keep every listing of the nutrients we use (duplicates included, as USDA sends them).
      foodNutrients: (f.foodNutrients || []).filter((n) => KEEP_NUTRIENTS.has(String(n.nutrientNumber)))
        .map((n) => ({ nutrientNumber: n.nutrientNumber, nutrientName: n.nutrientName, value: n.value, unitName: n.unitName })),
      label: { servingSize: d.servingSize, servingSizeUnit: d.servingSizeUnit, nutrients: d.labelNutrients },
    });
  }
}
writeFileSync(out, JSON.stringify({
  source: 'USDA FoodData Central (https://fdc.nal.usda.gov), public domain (CC0)',
  retrieved: new Date().toISOString().slice(0, 10),
  foods,
}, null, 1) + '\n');
console.log(`Wrote ${foods.length} US foods`);
