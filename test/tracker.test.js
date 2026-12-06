import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dayKey, shiftDay, dayLabel, makeEntry, entryNutrients, dayTotals, foodGpa, letterFromGpa,
  history, pruneLog, makeListItem, listSummary, listAsText, clampServings, DAILY_VALUES,
} from '../js/tracker.js';

// Real foods (per 100 g / 100 ml), as the app stores them.
const redBull = {
  name: 'Red Bull Energy Drink', category: 'beverage', energyKj: 184, energyKcal: 44, sugars: 11, fat: 0,
  saturatedFat: 0, salt: 0.1025, proteins: 0, servingGrams: 250, servingText: '1 can',
};
const oats = { // A
  name: 'Rolled oats', energyKj: 1550, sugars: 1, fat: 7, saturatedFat: 1.2, salt: 0.01, proteins: 13.5, fiber: 10,
  servingGrams: 40,
};
const spread = { // F
  name: 'Cocoa spread', energyKj: 2228, sugars: 56.3, fat: 30.9, saturatedFat: 10.6, salt: 0.1075, proteins: 6.3,
  servingGrams: 37,
};
const picked = (input) => ({ input, source: 'usda' });
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('day keys use the local calendar and cross months and years', () => {
  assert.equal(dayKey(new Date(2026, 11, 6, 23, 59)), '2026-12-06');
  assert.equal(dayKey(new Date(2026, 11, 7, 0, 1)), '2026-12-07');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDay('2024-03-01', -1), '2024-02-29'); // leap year
  assert.equal(dayLabel('2026-12-06', '2026-12-06'), 'Today');
  assert.equal(dayLabel('2026-12-05', '2026-12-06'), 'Yesterday');
  assert.equal(dayLabel('2026-12-04', '2026-12-06'), 'Fri, Dec 4');
});

test('an entry scales the label to the servings eaten', () => {
  const entry = makeEntry(picked(redBull), 2);
  assert.equal(entry.servingGrams, 250);
  assert.equal(entry.servingLabel, '1 can (8.4 fl oz)');
  const n = entryNutrients(entry);
  near(n.calories, 220); // 2 cans × 110 cal
  near(n.sugars, 55);
  near(n.sodiumMg, 205); // 0.1025 g salt per 100 ml = 41 mg sodium; × 500 ml
  assert.equal(n.proteins, 0);
});

test('without a serving size, one serving is 1 oz of food or 12 fl oz of a drink', () => {
  const chips = makeEntry(picked({ ...oats, servingGrams: null }));
  near(chips.servingGrams, 28.35);
  assert.equal(chips.servingLabel, 'oz');
  const soda = makeEntry(picked({ ...redBull, servingGrams: null }));
  near(soda.servingGrams, 354.88);
});

test('servings are kept to sensible quarter steps', () => {
  assert.equal(clampServings(1.3), 1.25);
  assert.equal(clampServings(0), 1); // nonsense falls back to 1
  assert.equal(clampServings(0.1), 0.25);
  assert.equal(clampServings(100), 20);
});

test('day totals add up every entry', () => {
  const t = dayTotals([makeEntry(picked(oats)), makeEntry(picked(redBull))]);
  near(t.calories, (1550 / 4.184) * 0.4 + 110, 0.05); // 148.2 + 110
  near(t.sugars, 0.4 + 27.5);
  near(t.fiber, 4);
  assert.deepEqual(Object.keys(DAILY_VALUES), ['sugars', 'saturatedFat', 'sodiumMg', 'proteins', 'fiber']);
});

test('food GPA averages grades weighted by calories', () => {
  // Oats (A = 4): 148.2 cal + 20 = 168.2. Spread (F = 0): 197.0 cal + 20 = 217.0.
  // GPA = 4 × 168.2 / 385.2 = 1.75 -> 1.7 -> C
  const day = foodGpa([makeEntry(picked(oats)), makeEntry(picked(spread))]);
  assert.equal(day.gpa, 1.7);
  assert.equal(day.letter, 'C');
  assert.equal(day.graded, 2);
  // Twice the spread drags it down: 4 × 168.2 / (168.2 + 414.0) = 1.16 -> 1.2 -> D
  assert.equal(foodGpa([makeEntry(picked(oats)), makeEntry(picked(spread), 2)]).letter, 'D');
});

test('food GPA: empty days, ungradable foods and letter cut-offs', () => {
  assert.deepEqual(foodGpa([]), { gpa: null, letter: null, graded: 0, ungraded: 0 });
  const mystery = makeEntry(picked({ name: 'Mystery', energyKj: 800, servingGrams: 30 })); // no sugar etc.: no grade
  const day = foodGpa([makeEntry(picked(oats)), mystery]);
  assert.equal(day.letter, 'A');
  assert.equal(day.ungraded, 1);
  assert.deepEqual([3.5, 3.4, 2.5, 1.5, 0.5, 0.4].map(letterFromGpa), ['A', 'B', 'B', 'C', 'D', 'F']);
});

test('history lists the last 7 days, oldest first, including empty ones', () => {
  const log = { '2026-12-06': [makeEntry(picked(oats))], '2026-12-04': [makeEntry(picked(spread))] };
  const week = history(log, '2026-12-06');
  assert.equal(week.length, 7);
  assert.equal(week[0].key, '2026-11-30');
  assert.equal(week[6].key, '2026-12-06');
  assert.equal(week[6].letter, 'A');
  assert.equal(week[4].letter, 'F');
  assert.equal(week[5].count, 0);
  assert.equal(week[5].letter, null);
});

test('old days are pruned from the log', () => {
  const log = { '2026-12-06': [1], '2026-09-01': [1], '2026-12-01': [] };
  assert.deepEqual(Object.keys(pruneLog(log, '2026-12-06')), ['2026-12-06']);
});

test('shopping list: graded and plain items, GPA weighted by quantity, shareable text', () => {
  const items = [makeListItem(picked(oats), 2), makeListItem(picked(spread)), makeListItem('  milk ')];
  items[2].done = true;
  const s = listSummary(items);
  assert.equal(s.count, 3);
  assert.equal(s.done, 1);
  assert.equal(s.gpa, 2.7); // (4 × 2 + 0 × 1) / 3
  assert.equal(s.letter, 'B');
  assert.equal(items[2].name, 'milk');
  assert.equal(listAsText(items), 'Shopping list (FoodGrader)\n☐ 2 × Rolled oats (A)\n☐ Cocoa spread (F)\n☑ milk');
  assert.equal(listSummary([makeListItem('eggs')]).letter, null);
});
