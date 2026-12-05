// Measures how often FoodGrader agrees with the official Nutri-Score grades
// that Open Food Facts computed. Shared by the test suite and the report script.
//
// Two levels:
//   1. "logic"    – feed OFF's own input values into our scoring tables.
//                   Any mismatch is a bug in OUR thresholds/rules.
//   2. "pipeline" – start from the raw nutrition facts, as the app does.
//                   Mismatches here come from data handling (missing fiber,
//                   fruit % estimates, category detection, ...).

import { gradeFood, gradeFromScore } from '../js/grader.js';
import { productFromOff, officialNutriScore, categoryFromOff } from '../js/off.js';

const toLetter = (g) => (g === 'F' ? 'E' : g);

/** Build our input record from the exact values OFF used for its score. */
export function inputFromOfficialComponents(product) {
  const d = product.nutriscore['2023'].data;
  const v = (id) => [...d.components.negative, ...d.components.positive].find((c) => c.id === id)?.value ?? null;
  const input = {
    name: product.product_name,
    category: categoryFromOff(product),
    energyKj: v('energy'),
    sugars: v('sugars'),
    saturatedFat: v('saturated_fat'),
    salt: v('salt'),
    proteins: v('proteins'),
    fiber: v('fiber'),
    fruitVegPercent: v('fruits_vegetables_legumes'),
    sweeteners: (v('non_nutritive_sweeteners') || 0) > 0,
  };
  if (input.category === 'fat') {
    // OFF reports these two for the fats table; rebuild sat fat and fat from them.
    input.saturatedFat = (v('energy_from_saturated_fat') ?? 0) / 37;
    const ratio = v('saturated_fat_ratio');
    input.fat = ratio ? (input.saturatedFat * 100) / ratio : input.saturatedFat;
  }
  return input;
}

export function agreement(products) {
  const graded = products.filter((p) => officialNutriScore(p));
  const logic = { total: 0, gradeMatch: 0, scoreMatch: 0, mismatches: [] };
  // flagged: products the app refuses to grade because their data is missing or impossible.
  const pipeline = { total: 0, gradeMatch: 0, withinOne: 0, mismatches: [], flagged: [] };
  const confusion = {}; // official -> ours (pipeline)

  for (const p of graded) {
    const official = officialNutriScore(p);

    // Pure math check: score and band, even if the input data itself is implausible.
    const l = gradeFood(inputFromOfficialComponents(p), 'general');
    logic.total++;
    if (toLetter(gradeFromScore(l.nutriScore, l.food.category)) === official.grade) logic.gradeMatch++;
    if (l.nutriScore === official.score) logic.scoreMatch++;
    else logic.mismatches.push({ code: p.code, name: p.product_name, official, ours: { grade: l.grade, score: l.nutriScore } });

    const r = gradeFood(productFromOff(p), 'general');
    if (!r.grade) {
      pipeline.flagged.push({ code: p.code, name: p.product_name, official, reasons: [...r.missing.map((m) => `missing ${m}`), ...r.problems] });
      continue;
    }
    pipeline.total++;
    const ours = toLetter(r.grade);
    if (ours === official.grade) pipeline.gradeMatch++;
    if (Math.abs(ours.charCodeAt(0) - official.grade.charCodeAt(0)) <= 1) pipeline.withinOne++;
    if (ours !== official.grade) {
      pipeline.mismatches.push({ code: p.code, name: p.product_name, official, ours: { grade: r.grade, score: r.nutriScore } });
    }
    confusion[official.grade] ??= {};
    confusion[official.grade][ours] = (confusion[official.grade][ours] || 0) + 1;
  }
  return { logic, pipeline, confusion, skipped: products.length - graded.length };
}
