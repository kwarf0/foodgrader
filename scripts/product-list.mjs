#!/usr/bin/env node
// Writes docs/product-list.md: the products bundled in the app and in the test sample,
// with barcodes and FoodGrader's grade. Run with: npm run list
import { readFileSync, writeFileSync } from 'node:fs';
import { gradeFood } from '../js/grader.js';
import { productFromOff } from '../js/off.js';
import { productFromUsda } from '../js/usda.js';
import { SAMPLE_PAIRS, SAMPLE_PRODUCTS } from '../js/samples.js';

const root = new URL('..', import.meta.url);
const { products, retrieved } = JSON.parse(readFileSync(new URL('test/fixtures/off-sample.json', root), 'utf8'));
const clean = (s) => String(s || '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const row = (p) => {
  const f = p.source === 'usda' ? productFromUsda(p.product) : productFromOff(p.product || p);
  const r = gradeFood(f);
  return `| ${p.code || f.code} | ${clean(f.name) || '(no name)'} | ${clean(f.brand)} | ${r.grade ?? '? (bad data)'} |`;
};
const head = '| Barcode | Product | Brand | Grade |\n|---|---|---|---|';
const usda = JSON.parse(readFileSync(new URL('test/fixtures/usda-sample.json', root), 'utf8'));

const sections = {
  snacks: 'Snacks', 'breakfast-cereals': 'Breakfast cereals', beverages: 'Drinks', yogurts: 'Yogurts',
};
let md = `# Products FoodGrader knows about

**The app is not limited to this list.** Every barcode is looked up live in
[Open Food Facts](https://world.openfoodfacts.org) (about 3 million products worldwide) and,
if it isn't there, in [USDA FoodData Central](https://fdc.nal.usda.gov) (about 450,000 US brands).
This page lists only the products bundled with the app and the sample used for testing.

If your food isn't found, use **✏️ Enter the label by hand**: it works for any food and is
saved to **📋 My foods** on your phone.

## Built into the app (US products, work offline)

${SAMPLE_PAIRS.map((pair) => `**${pair.label}**\n\n${head}\n${pair.codes.map((c) => row(SAMPLE_PRODUCTS[c])).join('\n')}`).join('\n\n')}

## Test sample: US products (${usda.foods.length}, downloaded ${usda.retrieved})

${head}
${usda.foods.slice().sort((a, b) => clean(a.description).localeCompare(clean(b.description)))
  .map((f) => row({ source: 'usda', product: f })).join('\n')}

## Test sample: European products (${products.length}, downloaded ${retrieved})

Type any of these barcodes into the app to look it up live.
`;
for (const [key, title] of Object.entries(sections)) {
  const list = products.filter((p) => p.sample_category === key)
    .sort((a, b) => clean(a.product_name).localeCompare(clean(b.product_name)));
  md += `\n### ${title} (${list.length})\n\n${head}\n${list.map(row).join('\n')}\n`;
}
writeFileSync(new URL('docs/product-list.md', root), md);
console.log(`Wrote docs/product-list.md (${Object.keys(SAMPLE_PRODUCTS).length} demo + ${usda.foods.length} US + ${products.length} European products)`);
