import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeFood, compareFoods, GOALS } from '../js/grader.js';
import {
  sanitizeGoal, sanitizeGoals, newGoal, describeGoal, resolveGoal, dailyTargets, weightLabel, MAX_CUSTOM_GOALS,
} from '../js/goals.js';
import { foodGpa, makeEntry } from '../js/tracker.js';

// Kellogg's Froot Loops per 100 g (from its US label): D in general health.
const frootLoops = { name: 'Froot Loops', energyKj: 1566, sugars: 31.3, fat: 3.8, saturatedFat: 1.9, salt: 1.32, proteins: 5.7, fiber: 5.7 };
// Beef jerky: very salty but high in protein.
const jerky = { name: 'Jerky', energyKj: 1300, sugars: 9, saturatedFat: 1.5, salt: 4.5, proteins: 33, fiber: 1 };

const gym = sanitizeGoal({
  id: 'custom-gym', name: '  Gym   days ', weights: { proteins: 3, salt: 2, sugars: 1 }, alwaysCountProtein: true,
  targets: { proteins: 120, calories: 2800 },
});

test('a custom goal is cleaned up: known fields, allowed strengths, targets in range', () => {
  assert.deepEqual(gym, {
    id: 'custom-gym', name: 'Gym days', weights: { proteins: 3, salt: 2 }, alwaysCountProtein: true, gain: false,
    targets: { proteins: 120, calories: 2800 },
  });
  const messy = sanitizeGoal({
    id: 'custom-x', name: '', weights: { sugars: 2.2, fiber: 0.1, energy: 'lots', isAdmin: 5 },
    targets: { sodiumMg: 1500, fiber: -3, calories: 99999, protein: 10 }, extra: true,
  });
  assert.deepEqual(messy, { id: 'custom-x', name: 'My goal', weights: { sugars: 2, fiber: 0.5 }, alwaysCountProtein: false, gain: false, targets: { sodiumMg: 1500 } });
  assert.equal(sanitizeGoal({ id: 'admin', name: 'x' }), null); // ids are always custom-…
  assert.equal(sanitizeGoal(null), null);
  assert.equal(sanitizeGoals(Array.from({ length: 30 }, (_, i) => ({ id: `custom-${i}` }))).length, MAX_CUSTOM_GOALS);
  assert.deepEqual(sanitizeGoals('nope'), []);
});

test('custom weights change grades; the official Nutri-Score never changes', () => {
  assert.equal(gradeFood(frootLoops).grade, 'D');
  const sugarHater = sanitizeGoal({ id: 'custom-s', weights: { sugars: 3 } });
  const r = gradeFood(frootLoops, sugarHater);
  assert.equal(r.grade, 'F');
  assert.equal(r.nutriScoreGrade, gradeFood(frootLoops).nutriScoreGrade);
  assert.equal(r.goal, 'custom-s');
  assert.equal(r.components.find((c) => c.id === 'sugars').weight, 3);
  // Jerky: 26 points, F. A protein-only goal (3×, always counts): 26 - 7 × 3 = 5 -> C.
  assert.equal(gradeFood(jerky).grade, 'F');
  const proteinFan = sanitizeGoal({ id: 'custom-p', weights: { proteins: 3 }, alwaysCountProtein: true });
  assert.equal(gradeFood(jerky, proteinFan).score, 5);
  assert.equal(gradeFood(jerky, proteinFan).grade, 'C');
  // "Gym days" also doubles sodium: 6 + 20 × 2 - 21 = 25 -> still F. Goals trade off.
  assert.equal(gradeFood(jerky, gym).score, 25);
  assert.equal(gradeFood(jerky, gym).grade, 'F');
  // A ½× weight makes a nutrient matter less.
  const relaxed = sanitizeGoal({ id: 'custom-r', weights: { sugars: 0.5 } });
  assert.ok(gradeFood(frootLoops, relaxed).score < gradeFood(frootLoops).score);
});

test('built-in goals give the same grades as before, by key or resolved', () => {
  for (const key of Object.keys(GOALS)) {
    assert.equal(gradeFood(frootLoops, resolveGoal(key)).score, gradeFood(frootLoops, key).score, key);
  }
});

test('goals carry into comparisons and the food GPA', () => {
  const oats = { name: 'Oats', energyKj: 1550, sugars: 1, fat: 7, saturatedFat: 1.2, salt: 0.01, proteins: 13.5, fiber: 10 };
  assert.equal(compareFoods(frootLoops, oats, gym).winner, 'b');
  const entry = makeEntry({ input: { ...frootLoops, servingGrams: 39 }, source: 'usda' });
  assert.equal(foodGpa([entry], sanitizeGoal({ id: 'custom-s', weights: { sugars: 3 } })).letter, 'F');
});

test('goals are described in plain English', () => {
  assert.equal(describeGoal(gym), 'Sodium counts 2×, protein 3×. Protein always counts. Daily targets: calories 2,800 cal, protein 120 g.');
  assert.equal(describeGoal(sanitizeGoal({ id: 'custom-a', weights: { fiber: 0.5 } })), 'Fiber counts ½×.');
  assert.equal(describeGoal(sanitizeGoal({ id: 'custom-b' })), 'The standard grading formula.');
  assert.equal(weightLabel(1.5), '1.5×');
});

test('new goals can start from a built-in or another goal', () => {
  const fromSugar = newGoal('low-sugar', 1_800_000_000_000);
  assert.match(fromSugar.id, /^custom-[a-z0-9]+$/);
  assert.equal(fromSugar.name, 'My “Cut sugar”');
  assert.deepEqual(fromSugar.weights, { sugars: 2 });
  const copy = newGoal(gym);
  assert.equal(copy.name, 'Gym days (copy)');
  assert.deepEqual(copy.targets, gym.targets);
  assert.notEqual(copy.id, gym.id);
  assert.equal(newGoal().name, 'My goal');
});

test('resolving goals: custom by id, built-ins by key, unknown falls back to General health', () => {
  assert.equal(resolveGoal('custom-gym', [gym]).label, 'Gym days');
  assert.equal(resolveGoal('custom-gym', [gym]).custom, true);
  assert.equal(resolveGoal('low-sodium').label, 'Cut sodium');
  assert.equal(resolveGoal('custom-deleted', [gym]).id, 'general');
});

test('daily targets: the goal’s own, else Settings and FDA daily values', () => {
  assert.deepEqual(dailyTargets(resolveGoal('general'), 1800),
    { calories: 1800, sugars: 50, saturatedFat: 20, sodiumMg: 2300, proteins: 50, fiber: 28 });
  assert.deepEqual(dailyTargets(gym, 1800),
    { calories: 2800, sugars: 50, saturatedFat: 20, sodiumMg: 2300, proteins: 120, fiber: 28 });
});

// Peanut butter per 100 g (USDA): calorie-dense, high in protein: healthy for gaining weight.
const peanutButter = { name: 'Peanut butter', energyKj: 2460, sugars: 9.2, fat: 50, saturatedFat: 10.3, salt: 1.15, proteins: 25, fiber: 6 };

test('“Gain weight” goal: calorie-dense, protein-rich foods aren’t punished for their calories', () => {
  const gain = resolveGoal('gain-weight');
  assert.equal(gain.label, 'Gain weight');
  assert.equal(gain.gain, true);
  assert.equal(resolveGoal('general').gain, false);
  const general = gradeFood(peanutButter);
  const gaining = gradeFood(peanutButter, gain);
  assert.ok(gaining.score < general.score, `${gaining.score} vs ${general.score}`);
  assert.ok('ABCDF'.indexOf(gaining.grade) < 'ABCDF'.indexOf(general.grade), `${general.grade} -> ${gaining.grade}`);
  assert.equal(gaining.components.find((c) => c.id === 'energy').weight, 0.5);
  // Sugary drinks stay bad for anyone: Coke is still an F.
  const coke = { name: 'Coke', category: 'beverage', energyKj: 180, sugars: 10.6, saturatedFat: 0, salt: 0.03, proteins: 0 };
  assert.equal(gradeFood(coke, gain).grade, 'F');
});

test('custom goals can mark calories as a goal to reach', () => {
  const bulk = sanitizeGoal({ id: 'custom-bulk', name: 'Bulking', gain: true, targets: { calories: 3200 } });
  assert.equal(bulk.gain, true);
  assert.equal(describeGoal(bulk), 'The standard grading formula. Calories are a goal to reach. Daily targets: calories 3,200 cal.');
  assert.equal(newGoal('gain-weight').gain, true);
  assert.equal(sanitizeGoal({ id: 'custom-x', gain: 'yes please' }).gain, true);
  assert.equal(sanitizeGoal({ id: 'custom-x' }).gain, false);
});
