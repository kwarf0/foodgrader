// FoodGrader scoring engine.
//
// Pure functions only (no DOM, no network) so they can be unit-tested in Node
// and reused in the browser.
//
// The base algorithm is the 2023 Nutri-Score (the label used across Europe),
// computed from nutrition per 100 g (or per 100 ml for drinks). Nutri-Score
// grades A–E; FoodGrader shows A, B, C, D, F like a school report card, so
// Nutri-Score "E" becomes "F". With the "general" goal FoodGrader's grade is
// exactly the Nutri-Score grade — that is what lets us verify it against the
// official grades published by Open Food Facts.
//
// Personal goals (low sugar, high protein, ...) then re-weight one component
// so the grade reflects what "healthy" means for that user.

import { standardBasis, usAmount, fmtNumber } from './units.js';

// ---------------------------------------------------------------------------
// Threshold tables. A nutrient earns one point for every threshold its value
// is strictly greater than ("> 3.4 g sugar" = 1 point, "> 6.8 g" = 2, ...).
// ---------------------------------------------------------------------------

const FOOD = {
  energy: [335, 670, 1005, 1340, 1675, 2010, 2345, 2680, 3015, 3350], // kJ
  sugars: [3.4, 6.8, 10, 14, 17, 20, 24, 27, 31, 34, 37, 41, 44, 48, 51], // g
  saturated_fat: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // g
  salt: [0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.6, 1.8, 2, 2.2, 2.4, 2.6, 2.8, 3, 3.2, 3.4, 3.6, 3.8, 4], // g
  proteins: [2.4, 4.8, 7.2, 9.6, 12, 14, 17], // g
  fiber: [3, 4.1, 5.2, 6.3, 7.4], // g
};

// Fats, oils, nuts and seeds: energy counts only the energy from saturated fat,
// and saturated fat is scored as a share of total fat.
const FAT = {
  energy_from_saturated_fat: [120, 240, 360, 480, 600, 720, 840, 960, 1080, 1200], // kJ
  saturated_fat_ratio: [10, 16, 22, 28, 34, 40, 46, 52, 58, 64], // % of total fat
};

const BEVERAGE = {
  energy: [30, 90, 150, 210, 240, 270, 300, 330, 360, 390], // kJ per 100 ml
  sugars: [0.5, 2, 3.5, 5, 6, 7, 8, 9, 10, 11], // g per 100 ml
  proteins: [1.2, 1.5, 1.8, 2.1, 2.4, 2.7, 3.0], // g per 100 ml
};

// Grade bands: highest score allowed for each grade (else the next grade).
const GRADE_BANDS = {
  food: [[0, 'A'], [2, 'B'], [10, 'C'], [18, 'D']],
  fat: [[-6, 'A'], [2, 'B'], [10, 'C'], [18, 'D']],
  beverage: [[2, 'B'], [6, 'C'], [9, 'D']], // only plain water gets an A
};

export const CATEGORIES = ['food', 'beverage', 'water', 'fat', 'cheese', 'red_meat'];

export const GOALS = {
  general: { label: 'General health', weights: {}, note: 'The standard grading formula.' },
  // Most diet apps assume you want to eat less. Gaining weight healthily means calorie-dense
  // foods are fine (nuts, whole milk, peanut butter) and protein matters more.
  'gain-weight': {
    label: 'Gain weight',
    weights: { energy: 0.5, proteins: 1.5 },
    alwaysCountProtein: true,
    gain: true,
    note: 'Calories count half as much, protein counts 1.5× and always counts. Your calorie target is a goal to reach.',
  },
  'low-sugar': { label: 'Cut sugar', weights: { sugars: 2 }, note: 'Sugar points count double.' },
  'low-sodium': { label: 'Cut sodium', weights: { salt: 2 }, note: 'Sodium points count double.' },
  'high-protein': {
    label: 'More protein',
    weights: { proteins: 2 },
    alwaysCountProtein: true,
    note: 'Protein points count double and always count.',
  },
  'high-fiber': { label: 'More fiber', weights: { fiber: 2 }, note: 'Fiber points count double.' },
};

export const NUTRIENT_LABELS = {
  energy: 'Calories',
  energy_from_saturated_fat: 'Calories from saturated fat',
  sugars: 'Sugar',
  saturated_fat: 'Saturated fat',
  saturated_fat_ratio: 'Saturated fat share',
  salt: 'Sodium',
  non_nutritive_sweeteners: 'Artificial sweeteners',
  proteins: 'Protein',
  fiber: 'Fiber',
  fruits_vegetables_legumes: 'Fruits & veggies',
};

/** Points = number of thresholds the value is strictly greater than. */
export function pointsFor(value, thresholds) {
  if (value == null || Number.isNaN(value)) return 0;
  let points = 0;
  for (const t of thresholds) if (value > t) points++;
  return points;
}

function fruitVegPoints(percent, isBeverage) {
  if (percent == null || Number.isNaN(percent)) return 0;
  if (percent > 80) return isBeverage ? 6 : 5;
  if (percent > 60) return isBeverage ? 4 : 2;
  if (percent > 40) return isBeverage ? 2 : 1;
  return 0;
}

const FIELD_LABELS = {
  energyKj: 'Calories', sugars: 'Sugar', fat: 'Total fat', saturatedFat: 'Saturated fat',
  salt: 'Sodium', proteins: 'Protein', fiber: 'Fiber', fruitVegPercent: 'Fruit/veg %',
};

/**
 * Validate and normalize a nutrition record (all values per 100 g / 100 ml).
 * Returns { food, warnings, missing, problems }.
 *   missing  – key nutrients not given (no grade: a 0 would flatter the food)
 *   problems – physically impossible values (no grade: the data is wrong,
 *              e.g. a typo or a vandalized database entry)
 */
export function normalize(input) {
  const warnings = [];
  const problems = [];
  const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
  const food = {
    name: input.name || 'Unnamed food',
    brand: input.brand || null,
    code: input.code || null,
    preparation: input.preparation || 'as_sold',
    category: CATEGORIES.includes(input.category) ? input.category : 'food',
    energyKj: num(input.energyKj),
    energyKcal: num(input.energyKcal), // display only; grading uses kJ
    sugars: num(input.sugars),
    fat: num(input.fat),
    saturatedFat: num(input.saturatedFat),
    salt: num(input.salt),
    proteins: num(input.proteins),
    fiber: num(input.fiber),
    fruitVegPercent: num(input.fruitVegPercent),
    sweeteners: Boolean(input.sweeteners),
    servingGrams: num(input.servingGrams),
    servingText: input.servingText || null,
  };
  // US labels leave saturated fat off when there is none ("not a significant source").
  // It can't be more than total fat, so assume the worst case: all of the fat.
  if (food.saturatedFat == null && food.fat != null) {
    food.saturatedFat = food.fat;
    if (food.fat > 0) warnings.push('Saturated fat not listed, so all the fat is counted as saturated.');
  }
  // Safety rule: missing data may only make a grade WORSE, never better.
  // A missing "bad" nutrient would count as 0 and flatter the food, so we
  // refuse to grade. A missing "good" nutrient just earns no bonus points.
  const missing = [];
  const required = [['sugars', 'sugar'], ['saturatedFat', 'saturated fat'], ['salt', 'sodium/salt']];
  // Fats/nuts are scored on calories from saturated fat and on total fat instead of total calories.
  required.push(food.category === 'fat' ? ['fat', 'total fat'] : ['energyKj', 'calories']);
  for (const [key, label] of required) {
    if (food[key] == null && food.category !== 'water') missing.push(label); // plain water is always A
  }
  for (const [key, label] of [['proteins', 'Protein'], ['fiber', 'Fiber']]) {
    if (food[key] == null) warnings.push(`${label} not listed, so it earns no bonus points.`);
  }

  // Impossibility checks. Anything here means the numbers cannot be real.
  const v = (k) => food[k] ?? 0;
  for (const key of Object.keys(FIELD_LABELS)) {
    if (food[key] != null && food[key] < 0) problems.push(`${FIELD_LABELS[key]} is negative.`);
  }
  for (const key of ['sugars', 'fat', 'saturatedFat', 'salt', 'proteins', 'fiber']) {
    if (food[key] != null && food[key] > 100) {
      problems.push(`${FIELD_LABELS[key]}: ${fmtNumber(food[key])} g in every 100 g (3.5 oz) — more than the food itself weighs.`);
    }
  }
  const totalGrams = v('sugars') + v('fat') + v('proteins') + v('fiber') + v('salt');
  if (totalGrams > 105 && !problems.length) {
    problems.push(`Sugar, fat, protein, fiber and sodium add up to ${fmtNumber(totalGrams)} g in every 100 g (3.5 oz) of food.`);
  }
  if (food.energyKj != null && food.energyKj > 3800) {
    problems.push(`${fmtNumber((food.energyKj / 4.184) * 0.2835)} calories per ounce is more than pure fat (255 per ounce).`);
  }
  if (food.fat != null && food.saturatedFat != null && food.saturatedFat > food.fat + 0.1) {
    problems.push('Saturated fat is higher than total fat.');
  }
  if ((food.category === 'beverage' || food.category === 'water') && v('salt') > 3.5) {
    problems.push(`${fmtNumber(v('salt') * 400 * 3.55)} mg of sodium per 12 fl oz is saltier than seawater.`);
  }
  // Fat (37 kJ/g), protein and sugar (17 kJ/g) carry energy; the label total can't be far below that.
  const minEnergy = 37 * v('fat') + 17 * (v('proteins') + v('sugars'));
  if (food.energyKj != null && !problems.length && minEnergy > food.energyKj * 1.25 + 80) {
    problems.push(`The fat, protein and sugar alone have ${fmtNumber(minEnergy / 4.184)} calories per 100 g, but the label says ${fmtNumber(food.energyKj / 4.184)}.`);
  }
  return { food, warnings, missing, problems };
}

function component(id, value, points, max, unit) {
  return { id, label: NUTRIENT_LABELS[id], value, points, max, unit };
}

/**
 * Compute the Nutri-Score 2023 components for a normalized food.
 * Returns { negative: [...], positive: [...], countProteins, reason }.
 */
export function components(food) {
  const cat = food.category;
  const isBev = cat === 'beverage' || cat === 'water';
  const negative = [];
  const positive = [];

  if (cat === 'fat') {
    const energyFromSat = food.saturatedFat == null ? null : food.saturatedFat * 37;
    negative.push(component('energy_from_saturated_fat', energyFromSat,
      pointsFor(energyFromSat, FAT.energy_from_saturated_fat), 10, 'kJ'));
  } else {
    const table = isBev ? BEVERAGE.energy : FOOD.energy;
    const energy = component('energy', food.energyKj, pointsFor(food.energyKj, table), 10, 'kJ');
    if (food.energyKcal != null) energy.kcal = food.energyKcal;
    negative.push(energy);
  }

  const sugarTable = isBev ? BEVERAGE.sugars : FOOD.sugars;
  negative.push(component('sugars', food.sugars, pointsFor(food.sugars, sugarTable), sugarTable.length, 'g'));

  if (cat === 'fat') {
    const ratio = food.fat ? (100 * (food.saturatedFat || 0)) / food.fat : 0;
    negative.push(component('saturated_fat_ratio', ratio, pointsFor(ratio, FAT.saturated_fat_ratio), 10, '%'));
  } else {
    negative.push(component('saturated_fat', food.saturatedFat, pointsFor(food.saturatedFat, FOOD.saturated_fat), 10, 'g'));
  }

  negative.push(component('salt', food.salt, pointsFor(food.salt, FOOD.salt), 20, 'g'));

  if (isBev) {
    negative.push(component('non_nutritive_sweeteners', food.sweeteners ? 1 : 0, food.sweeteners ? 4 : 0, 4, ''));
  }

  const proteinTable = isBev ? BEVERAGE.proteins : FOOD.proteins;
  let proteinPoints = pointsFor(food.proteins, proteinTable);
  if (cat === 'red_meat') proteinPoints = Math.min(proteinPoints, 2);
  positive.push(component('proteins', food.proteins, proteinPoints, cat === 'red_meat' ? 2 : 7, 'g'));
  positive.push(component('fiber', food.fiber, pointsFor(food.fiber, FOOD.fiber), 5, 'g'));
  positive.push(component('fruits_vegetables_legumes', food.fruitVegPercent,
    fruitVegPoints(food.fruitVegPercent, isBev), isBev ? 6 : 5, '%'));

  // Protein rule: foods that already score badly cannot buy their way back
  // with protein (stops e.g. salami from looking healthy).
  const neg = negative.reduce((s, c) => s + c.points, 0);
  let countProteins = true;
  let reason = 'counted';
  if (isBev) reason = 'beverage';
  else if (cat === 'cheese') reason = 'cheese';
  else if (cat === 'fat' ? neg >= 7 : neg >= 11) {
    countProteins = false;
    reason = 'too many negative points';
  }
  return { negative, positive, countProteins, reason };
}

export function gradeFromScore(score, category) {
  if (category === 'water') return 'A';
  const bands = GRADE_BANDS[category === 'beverage' ? 'beverage' : category === 'fat' ? 'fat' : 'food'];
  for (const [max, letter] of bands) if (score <= max) return letter;
  return 'F';
}

// The fats/nuts table scores these instead of calories and saturated fat:
// a goal's weight for calories or saturated fat applies to them too.
const WEIGHT_ALIASES = { energy_from_saturated_fat: 'energy', saturated_fat_ratio: 'saturated_fat' };

/** A goal: a key of GOALS, or a goal object { id, label, weights, alwaysCountProtein } (custom goals). */
function goalOf(goal) {
  if (goal && typeof goal === 'object') return { weights: {}, ...goal };
  return GOALS[goal] || GOALS.general;
}

/**
 * Grade one food.
 * @param input  nutrition per 100 g/ml (see normalize)
 * @param goal   key of GOALS, or a custom goal object (see js/goals.js)
 * @returns {{grade, score, nutriScore, nutriScoreGrade, components, warnings, missing, goal, food}}
 *   grade is null when a key nutrient is missing (see `missing`) or the
 *   numbers are impossible (see `problems`).
 */
export function gradeFood(input, goal = 'general') {
  const { food, warnings, missing, problems } = normalize(input);
  const g = goalOf(goal);
  const weightOf = (id) => g.weights[id] ?? g.weights[WEIGHT_ALIASES[id]] ?? 1;
  const comp = components(food);

  // Official Nutri-Score (goal-independent).
  const neg = comp.negative.reduce((s, c) => s + c.points, 0);
  const pos = comp.positive.reduce((s, c) => s + (c.id === 'proteins' && !comp.countProteins ? 0 : c.points), 0);
  const nutriScore = neg - pos;
  const officialLetter = gradeFromScore(nutriScore, food.category);

  // Goal-weighted score.
  const countProteins = comp.countProteins || Boolean(g.alwaysCountProtein);
  const weighted = (c) => c.points * weightOf(c.id);
  const wNeg = comp.negative.reduce((s, c) => s + weighted(c), 0);
  const wPos = comp.positive.reduce((s, c) => s + (c.id === 'proteins' && !countProteins ? 0 : weighted(c)), 0);
  const score = wNeg - wPos;

  const describe = (c, sign) => ({
    ...c,
    weight: weightOf(c.id),
    counted: !(c.id === 'proteins' && !countProteins),
    effect: sign * (c.id === 'proteins' && !countProteins ? 0 : weighted(c)),
  });

  const complete = missing.length === 0 && problems.length === 0;
  return {
    food,
    goal: typeof goal === 'object' && goal ? goal.id || 'custom' : goal in GOALS ? goal : 'general',
    grade: complete ? gradeFromScore(score, food.category) : null,
    score,
    nutriScore,
    nutriScoreGrade: !complete ? null : officialLetter === 'F' ? 'E' : officialLetter,
    components: [
      ...comp.negative.map((c) => describe(c, +1)),
      ...comp.positive.map((c) => describe(c, -1)),
    ],
    proteinRule: countProteins ? 'counted' : comp.reason,
    warnings,
    missing,
    problems,
  };
}

const GRADE_ORDER = { A: 0, B: 1, C: 2, D: 3, F: 4 };

/**
 * Compare two foods for a goal. Returns the graded results, the winner
 * ('a', 'b' or 'tie') and plain-English reasons ranked by impact.
 */
export function compareFoods(inputA, inputB, goal = 'general') {
  const a = gradeFood(inputA, goal);
  const b = gradeFood(inputB, goal);

  if (!a.grade || !b.grade) {
    const which = [!a.grade && a.food.name, !b.grade && b.food.name].filter(Boolean).join(' and ');
    return { a, b, winner: null, reasons: [], notes: [`Can't compare yet: the nutrition facts for ${which} are missing or wrong.`] };
  }

  let winner = 'tie';
  if (GRADE_ORDER[a.grade] !== GRADE_ORDER[b.grade]) {
    winner = GRADE_ORDER[a.grade] < GRADE_ORDER[b.grade] ? 'a' : 'b';
  } else if (a.score !== b.score) {
    winner = a.score < b.score ? 'a' : 'b';
  }

  // Reasons: components where the two foods differ most (in weighted points).
  const reasons = [];
  for (const ca of a.components) {
    const cb = b.components.find((c) => c.id === ca.id);
    if (!cb) continue;
    const diff = ca.effect - cb.effect; // > 0 means A is worse on this component
    if (diff === 0) continue;
    const better = diff < 0 ? a : b;
    const worse = diff < 0 ? b : a;
    const cBetter = diff < 0 ? ca : cb;
    const cWorse = diff < 0 ? cb : ca;
    const isNegative = ['energy', 'energy_from_saturated_fat', 'sugars', 'saturated_fat',
      'saturated_fat_ratio', 'salt', 'non_nutritive_sweeteners'].includes(ca.id);
    let text;
    if (ca.id === 'non_nutritive_sweeteners') {
      text = `${worse.food.name} contains artificial sweeteners`;
    } else if (ca.id === 'proteins' && cBetter.counted !== cWorse.counted && cBetter.value <= cWorse.value) {
      text = `${worse.food.name}'s protein doesn't count because it is high in sugar, fat or sodium`;
    } else {
      // Same fair amount for both: per oz of food, per 12 fl oz of a drink.
      const basis = standardBasis(better.food);
      const vb = usAmount(cBetter, basis.amount).text;
      const vw = usAmount(cWorse, basis.amount).text;
      const label = (NUTRIENT_LABELS[ca.id] || ca.id).toLowerCase();
      const less = ca.id === 'energy' ? 'fewer' : 'less';
      text = isNegative
        ? `${better.food.name} has ${less} ${label} (${vb} vs ${vw} ${basis.label})`
        : `${better.food.name} has more ${label} (${vb} vs ${vw} ${basis.label})`;
    }
    reasons.push({ id: ca.id, favors: diff < 0 ? 'a' : 'b', impact: Math.abs(diff), text });
  }
  reasons.sort((x, y) => y.impact - x.impact);

  const notes = [];
  const kind = (r) => (r.food.category === 'beverage' || r.food.category === 'water' ? 'drink' : 'food');
  if (kind(a) !== kind(b)) notes.push('You are comparing a drink with a food; grades use different scales.');

  return { a, b, winner, reasons, notes };
}

// ---------------------------------------------------------------------------
// Label helpers: US-style labels list values per serving, in kcal and mg of
// sodium. Nutri-Score needs per 100 g, in kJ and g of salt.
// ---------------------------------------------------------------------------

export const KJ_PER_KCAL = 4.184;
export const SALT_PER_SODIUM = 2.5;

/**
 * Convert a per-serving US label to the per-100 g record gradeFood expects.
 * label: { name, servingGrams, calories, fat, saturatedFat, sodiumMg, sugars,
 *          fiber, protein, fruitVegPercent, category, sweeteners }
 */
export function fromServingLabel(label) {
  const serving = Number(label.servingGrams);
  if (!(serving > 0)) throw new Error('Serving size (g or ml) must be a positive number.');
  const per100 = (v) => (v === '' || v == null ? null : (Number(v) * 100) / serving);
  const sodium100 = per100(label.sodiumMg);
  const kcal100 = per100(label.calories);
  return {
    name: label.name,
    code: label.code || null,
    category: label.category || 'food',
    energyKj: kcal100 == null ? null : kcal100 * KJ_PER_KCAL,
    fat: per100(label.fat),
    saturatedFat: per100(label.saturatedFat),
    salt: sodium100 == null ? null : (sodium100 * SALT_PER_SODIUM) / 1000,
    sugars: per100(label.sugars),
    fiber: per100(label.fiber),
    proteins: per100(label.protein),
    fruitVegPercent: label.fruitVegPercent === '' ? null : label.fruitVegPercent,
    sweeteners: label.sweeteners,
    servingGrams: serving,
    servingText: label.servingText || null,
  };
}
