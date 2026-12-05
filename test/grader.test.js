import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pointsFor, gradeFood, compareFoods, fromServingLabel, GOALS } from '../js/grader.js';

// A hazelnut-cocoa spread, worked out by hand from the published 2023 tables:
//   energy 2228 kJ -> 6, sugars 56.3 g -> 15, sat fat 10.6 g -> 10, salt 0.11 g -> 0
//   negative = 31 (>= 11, so protein is NOT counted); fiber/fruit = 0
//   score = 31 -> Nutri-Score E -> FoodGrader F
const spread = {
  name: 'Cocoa spread', energyKj: 2228, sugars: 56.3, fat: 30.9, saturatedFat: 10.6,
  salt: 0.1075, proteins: 6.3, fiber: null, fruitVegPercent: 0,
};

// Plain oats: 1550 kJ -> 4, sugar 1 g -> 0, sat fat 1.2 g -> 1, salt 0.01 -> 0 (neg 5)
// protein 13.5 g -> 5, fiber 10 g -> 5 (pos 10) -> score -5 -> A
const oats = {
  name: 'Rolled oats', energyKj: 1550, sugars: 1, fat: 7, saturatedFat: 1.2,
  salt: 0.01, proteins: 13.5, fiber: 10, fruitVegPercent: 0,
};

const cola = { name: 'Cola', category: 'beverage', energyKj: 180, sugars: 10.6, fat: 0, saturatedFat: 0, salt: 0, proteins: 0 };
const dietCola = { ...cola, name: 'Diet cola', energyKj: 1.7, sugars: 0, sweeteners: true };

test('a value earns a point only when strictly greater than a threshold', () => {
  const t = [1, 2, 3];
  assert.equal(pointsFor(0, t), 0);
  assert.equal(pointsFor(1, t), 0); // equal to threshold: no point
  assert.equal(pointsFor(1.01, t), 1);
  assert.equal(pointsFor(3, t), 2);
  assert.equal(pointsFor(99, t), 3); // capped at the number of thresholds
  assert.equal(pointsFor(null, t), 0);
});

test('hand-worked example: cocoa spread scores 31 and gets an F', () => {
  const r = gradeFood(spread);
  assert.equal(r.nutriScore, 31);
  assert.equal(r.nutriScoreGrade, 'E');
  assert.equal(r.grade, 'F');
  assert.equal(r.proteinRule, 'too many negative points');
  const pts = Object.fromEntries(r.components.map((c) => [c.id, c.points]));
  assert.deepEqual(pts, { energy: 6, sugars: 15, saturated_fat: 10, salt: 0, proteins: 2, fiber: 0, fruits_vegetables_legumes: 0 });
});

test('hand-worked example: plain oats score -5 and get an A', () => {
  const r = gradeFood(oats);
  assert.equal(r.nutriScore, -5);
  assert.equal(r.grade, 'A');
});

test('grade band edges for foods: 0=A, 1=B, 2=B, 3=C, 10=C, 11=D, 18=D, 19=F', () => {
  // Salt alone gives exact control of the score: each 0.2 g step adds 1 point.
  const scoreOf = (n) => ({ energyKj: 0, sugars: 0, saturatedFat: 0, proteins: 0, salt: n === 0 ? 0 : 0.2 * n + 0.1 });
  const cases = { 0: 'A', 1: 'B', 2: 'B', 3: 'C', 10: 'C', 11: 'D', 18: 'D', 19: 'F' };
  for (const [score, letter] of Object.entries(cases)) {
    const r = gradeFood(scoreOf(Number(score)));
    assert.equal(r.nutriScore, Number(score), `score ${score}`);
    assert.equal(r.grade, letter, `score ${score} should be ${letter}`);
  }
});

test('drinks: only plain water gets an A; sweeteners cost 4 points', () => {
  const water = gradeFood({ name: 'Water', category: 'water' });
  assert.equal(water.grade, 'A');
  assert.equal(gradeFood(cola).grade, 'F');
  const diet = gradeFood(dietCola);
  assert.equal(diet.nutriScore, 4);
  assert.equal(diet.grade, 'C');
});

test('protein still counts for cheese even when it is high in fat and salt', () => {
  const cheese = { energyKj: 1700, sugars: 0.5, saturatedFat: 19, salt: 1.7, proteins: 25, fiber: 0 };
  const asFood = gradeFood(cheese);
  const asCheese = gradeFood({ ...cheese, category: 'cheese' });
  assert.equal(asFood.proteinRule, 'too many negative points');
  assert.equal(asCheese.nutriScore, asFood.nutriScore - 7);
});

test('safety: missing bad nutrients means no grade, never a flattering one', () => {
  const r = gradeFood({ name: 'Mystery bar', energyKj: 1800, proteins: 10 });
  assert.equal(r.grade, null);
  assert.deepEqual(r.missing, ['sugar', 'saturated fat', 'sodium/salt']);
});

test('safety: missing good nutrients only make the grade worse', () => {
  const withFiber = gradeFood(oats);
  const noFiber = gradeFood({ ...oats, fiber: null });
  assert.ok(noFiber.score > withFiber.score);
  assert.ok(noFiber.warnings.some((w) => w.includes('Fiber')));
});

test('impossible values block the grade (typos, vandalized entries)', () => {
  // A real vandalized Coke entry: absurd numbers everywhere.
  const vandal = gradeFood({
    name: 'Vandalized cola', category: 'beverage', energyKj: 966426647, sugars: 1.8,
    fat: 44092, saturatedFat: 44092, salt: 219520781, proteins: 4154002, fiber: 19316,
  });
  assert.equal(vandal.grade, null);
  assert.equal(vandal.nutriScoreGrade, null);
  assert.ok(vandal.problems.some((p) => p.includes('more than the food itself weighs')));
  assert.ok(vandal.problems.some((p) => p.includes('more than pure fat')));

  const cases = [
    [{ ...oats, saturatedFat: 20, fat: 7 }, /higher than total fat/],
    [{ ...oats, sugars: 150 }, /more than the food itself weighs/],
    [{ ...oats, sugars: 60, fat: 30, proteins: 20 }, /add up to/],
    [{ ...oats, salt: -1 }, /negative/],
    // A real Coke can entry (049000006346) with 31.7 g salt per 100 ml (45,000 mg sodium per can).
    [{ ...cola, salt: 31.69 }, /saltier than seawater/],
    // kJ/kcal mix-up: a yogurt with 1 kcal per 100 g.
    [{ energyKj: 4, sugars: 9, fat: 5, saturatedFat: 4.2, salt: 0, proteins: 4.2 }, /label says 1\b/],
  ];
  for (const [input, message] of cases) {
    const r = gradeFood(input);
    assert.equal(r.grade, null, `should refuse: ${message}`);
    assert.ok(r.problems.some((p) => message.test(p)), `${message} not in ${r.problems}`);
  }
  assert.equal(compareFoods(oats, { ...cola, salt: 31.69 }).winner, null);
});

test('real, unusual-but-valid foods are not flagged', () => {
  const plausible = [
    { energyKj: 3700, sugars: 0, fat: 100, saturatedFat: 14, salt: 0, proteins: 0 }, // olive oil
    { energyKj: 1490, sugars: 0, fat: 0, saturatedFat: 0, salt: 99, proteins: 0 }, // table salt
    { category: 'beverage', energyKj: 1.7, sugars: 0, saturatedFat: 0, salt: 0.02, proteins: 0 }, // diet soda
    { energyKj: 2500, sugars: 4, fat: 50, saturatedFat: 8, salt: 0.01, proteins: 25, fiber: 9 }, // nuts
  ];
  for (const f of plausible) assert.deepEqual(gradeFood(f).problems, [], JSON.stringify(f));
});

test('goals re-weight the grade', () => {
  // A sweet but protein-rich yogurt.
  const yogurt = { name: 'Fruit yogurt', energyKj: 420, sugars: 11, saturatedFat: 1.5, salt: 0.1, proteins: 8, fiber: 0 };
  const general = gradeFood(yogurt, 'general');
  const lowSugar = gradeFood(yogurt, 'low-sugar');
  const protein = gradeFood(yogurt, 'high-protein');
  assert.ok(lowSugar.score > general.score, 'sugar matters more when cutting sugar');
  assert.ok(protein.score < general.score, 'protein matters more when building muscle');
  assert.equal(general.nutriScore, lowSugar.nutriScore, 'the official Nutri-Score never changes with goal');
  for (const goal of Object.keys(GOALS)) assert.ok(gradeFood(yogurt, goal).grade);
});

test('high-protein goal lets protein count even past 11 negative points', () => {
  const jerky = { energyKj: 1300, sugars: 9, saturatedFat: 1.5, salt: 4.5, proteins: 33, fiber: 1 };
  assert.equal(gradeFood(jerky, 'general').proteinRule, 'too many negative points');
  assert.equal(gradeFood(jerky, 'high-protein').proteinRule, 'counted');
});

test('compare picks the healthier food and explains why', () => {
  const c = compareFoods(spread, oats);
  assert.equal(c.winner, 'b');
  assert.ok(c.reasons.length > 0);
  // US units on an equal basis: 1 oz of each food.
  assert.match(c.reasons[0].text, /^Rolled oats has less sugar \(0.3 g vs 16 g per oz\)$/);
  assert.equal(c.reasons[0].favors, 'b');
});

test('compare: same food is a tie', () => {
  assert.equal(compareFoods(oats, { ...oats }).winner, 'tie');
});

test('compare refuses when a food is missing key facts', () => {
  const c = compareFoods(oats, { name: 'Mystery', energyKj: 100 });
  assert.equal(c.winner, null);
  assert.match(c.notes[0], /Mystery/);
});

test('compare warns when comparing a drink with a food', () => {
  assert.ok(compareFoods(cola, oats).notes.some((n) => n.includes('drink')));
});

test('US label conversion: per serving -> per 100 g, kcal -> kJ, sodium mg -> salt g', () => {
  // 40 g bar: 200 kcal, 12 g sugar, 3 g sat fat, 160 mg sodium, 4 g fiber, 10 g protein
  const food = fromServingLabel({
    name: 'Bar', servingGrams: 40, calories: 200, fat: 8, saturatedFat: 3,
    sodiumMg: 160, sugars: 12, fiber: 4, protein: 10,
  });
  assert.ok(Math.abs(food.energyKj - 2092) < 0.01); // 500 kcal * 4.184
  assert.equal(food.sugars, 30);
  assert.equal(food.saturatedFat, 7.5);
  assert.equal(food.salt, 1); // 400 mg sodium * 2.5 = 1 g salt
  assert.equal(food.proteins, 25);
  assert.throws(() => fromServingLabel({ servingGrams: 0 }), /Serving size/);
});
