// Verification against the real world: FoodGrader's "general" grade must match
// the official 2023 Nutri-Score that Open Food Facts published for real products.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agreement } from '../scripts/agreement.mjs';

const { products } = JSON.parse(readFileSync(new URL('./fixtures/off-sample.json', import.meta.url), 'utf8'));
const result = agreement(products);

test('fixture has a real, varied sample', () => {
  assert.ok(result.logic.total >= 200, `only ${result.logic.total} graded products`);
  const grades = Object.keys(result.confusion).sort().join('');
  assert.equal(grades, 'ABCDE', 'sample should cover every grade');
});

test('scoring logic matches official scores on 100% of products', () => {
  assert.deepEqual(result.logic.mismatches, []);
  assert.equal(result.logic.scoreMatch, result.logic.total);
});

test('full pipeline from raw nutrition facts matches >= 98% of official grades', () => {
  const rate = result.pipeline.gradeMatch / result.pipeline.total;
  assert.ok(rate >= 0.98, `agreement ${(rate * 100).toFixed(1)}%: ${JSON.stringify(result.pipeline.mismatches)}`);
});

test('pipeline is never off by more than one grade', () => {
  assert.equal(result.pipeline.withinOne, result.pipeline.total);
});

test('app refuses only a few products, and only for impossible data', () => {
  const { flagged } = result.pipeline;
  assert.ok(flagged.length <= 0.03 * products.length, `${flagged.length} flagged`);
  for (const f of flagged) assert.ok(f.reasons.length > 0);
  // Known-bad entries in the sample: chicory with 420 g sugar per 100 g.
  assert.ok(flagged.some((f) => f.code === '3067140013120'));
});

test('pipeline never grades a food better than the official grade', () => {
  // Our safety rule: missing data can only make a grade worse.
  for (const m of result.pipeline.mismatches) {
    if (!m.ours.grade) continue;
    const ours = m.ours.grade === 'F' ? 'E' : m.ours.grade;
    assert.ok(ours > m.official.grade, `${m.name}: ours ${ours} is better than official ${m.official.grade}`);
  }
});
