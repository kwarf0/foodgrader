// Daily food log and shopping list: pure functions (no DOM, no storage), so they can be tested.

import { gradeFood } from './grader.js';
import { servingBasis } from './units.js';

/**
 * FDA Daily Values for a 2,000-calorie diet (21 CFR 101.9).
 * The sugar figure is the Daily Value for ADDED sugar. Labels in our data give total
 * sugar, so natural sugar (fruit, milk) counts toward it too: a stricter reading.
 */
export const DAILY_VALUES = {
  sugars: { label: 'Sugar', unit: 'g', amount: 50, kind: 'limit' },
  saturatedFat: { label: 'Saturated fat', unit: 'g', amount: 20, kind: 'limit' },
  sodiumMg: { label: 'Sodium', unit: 'mg', amount: 2300, kind: 'limit' },
  proteins: { label: 'Protein', unit: 'g', amount: 50, kind: 'goal' },
  fiber: { label: 'Fiber', unit: 'g', amount: 28, kind: 'goal' },
};

// ----------------------------------------------------------------- days ----

const pad = (n) => String(n).padStart(2, '0');

/** "2026-12-06" for a date, in the phone's own time zone (a day starts at local midnight). */
export function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dateFromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // noon: safe from daylight-saving shifts
}

export function shiftDay(key, days) {
  const date = dateFromKey(key);
  date.setDate(date.getDate() + days);
  return dayKey(date);
}

/** "Today", "Yesterday", else "Thu, Dec 4". */
export function dayLabel(key, today = dayKey()) {
  if (key === today) return 'Today';
  if (key === shiftDay(today, -1)) return 'Yesterday';
  return dateFromKey(key).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

// -------------------------------------------------------------- entries ----

let counter = 0;
const newId = (now) => `${now.getTime().toString(36)}-${(counter++).toString(36)}`;

/**
 * A log entry from a picked food. One "serving" is the product's own serving when
 * known, else 1 oz of food or 12 fl oz of a drink (as on the comparison screen).
 */
export function makeEntry(picked, servings = 1, now = new Date()) {
  const basis = servingBasis(picked.input);
  return {
    id: newId(now),
    time: now.toISOString(),
    name: picked.input.name,
    brand: picked.input.brand || null,
    source: picked.source,
    input: picked.input,
    label: picked.label || null,
    servingGrams: basis.amount,
    servingLabel: basis.label.replace(/^per serving: /, '').replace(/^per /, ''),
    servings: clampServings(servings),
  };
}

/** Quarter-serving steps from 0.25 to 20; anything that isn't a positive number means 1. */
export function clampServings(n) {
  const x = Number(n);
  if (!(x > 0)) return 1;
  return Math.min(20, Math.max(0.25, Math.round(x * 4) / 4));
}

/** Nutrients eaten for one entry: calories, sugars, saturatedFat and proteins/fiber in g, sodium in mg. */
export function entryNutrients(entry) {
  const f = entry.input;
  const grams = entry.servingGrams * entry.servings;
  const scale = (per100) => (per100 == null ? 0 : (per100 * grams) / 100);
  const kcal100 = f.energyKcal ?? (f.energyKj == null ? null : f.energyKj / 4.184);
  return {
    calories: scale(kcal100),
    fat: scale(f.fat),
    sugars: scale(f.sugars),
    saturatedFat: scale(f.saturatedFat ?? f.fat), // a missing value counts as all the fat (as the grader does)
    sodiumMg: scale(f.salt == null ? null : f.salt * 400),
    proteins: scale(f.proteins),
    fiber: scale(f.fiber),
  };
}

export function dayTotals(entries) {
  const totals = { calories: 0, sugars: 0, saturatedFat: 0, sodiumMg: 0, proteins: 0, fiber: 0 };
  for (const entry of entries) {
    const n = entryNutrients(entry);
    for (const key of Object.keys(totals)) totals[key] += n[key];
  }
  return totals;
}

// ------------------------------------------------------------------ GPA ----

export const GRADE_POINTS = { A: 4, B: 3, C: 2, D: 1, F: 0 };

/** 3.5+ = A, 2.5+ = B, 1.5+ = C, 0.5+ = D, else F (rounding the GPA to the nearest letter). */
export function letterFromGpa(gpa) {
  if (gpa == null) return null;
  if (gpa >= 3.5) return 'A';
  if (gpa >= 2.5) return 'B';
  if (gpa >= 1.5) return 'C';
  if (gpa >= 0.5) return 'D';
  return 'F';
}

// Zero-calorie items (water, diet soda) still count a little: 20 calories' worth.
const MIN_WEIGHT = 20;

/**
 * "Food GPA" for a set of entries: each food's grade (A=4 … F=0) averaged, weighted
 * by the calories eaten, so a big meal counts more than a stick of gum.
 * Foods that can't be graded are left out (and counted in `ungraded`).
 */
export function foodGpa(entries, goal = 'general') {
  let sum = 0;
  let weight = 0;
  let graded = 0;
  for (const entry of entries) {
    const { grade } = gradeFood(entry.input, goal);
    if (!grade) continue;
    const w = Math.max(entryNutrients(entry).calories, 0) + MIN_WEIGHT;
    sum += GRADE_POINTS[grade] * w;
    weight += w;
    graded++;
  }
  if (!graded) return { gpa: null, letter: null, graded: 0, ungraded: entries.length };
  const gpa = Math.round((sum / weight) * 10) / 10;
  return { gpa, letter: letterFromGpa(gpa), graded, ungraded: entries.length - graded };
}

/** The last `days` days ending at `endKey`, oldest first: calories, GPA and count per day. */
export function history(log, endKey, days = 7, goal = 'general') {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = shiftDay(endKey, -i);
    const entries = log[key] || [];
    const { gpa, letter } = foodGpa(entries, goal);
    out.push({ key, calories: dayTotals(entries).calories, gpa, letter, count: entries.length });
  }
  return out;
}

/** Keep the log small: drop days older than `keepDays` before `today`. */
export function pruneLog(log, today = dayKey(), keepDays = 90) {
  const oldest = shiftDay(today, -keepDays);
  return Object.fromEntries(Object.entries(log).filter(([key, entries]) => key >= oldest && entries.length));
}

// -------------------------------------------------------- shopping list ----

/** A list item: a picked food (graded) or plain text like "milk". */
export function makeListItem(pickedOrText, qty = 1, now = new Date()) {
  const base = { id: newId(now), qty: Math.max(1, Math.min(99, Math.round(qty) || 1)), done: false };
  if (typeof pickedOrText === 'string') return { ...base, name: pickedOrText.trim(), input: null };
  const basis = servingBasis(pickedOrText.input);
  return {
    ...base,
    name: pickedOrText.input.name,
    brand: pickedOrText.input.brand || null,
    source: pickedOrText.source,
    input: pickedOrText.input,
    label: pickedOrText.label || null,
    servingGrams: basis.amount,
    servingLabel: basis.label.replace(/^per serving: /, '').replace(/^per /, ''),
  };
}

/** Item counts and the list's GPA (graded items, weighted by quantity). */
export function listSummary(items, goal = 'general') {
  let sum = 0;
  let weight = 0;
  for (const item of items) {
    if (!item.input) continue;
    const { grade } = gradeFood(item.input, goal);
    if (!grade) continue;
    sum += GRADE_POINTS[grade] * item.qty;
    weight += item.qty;
  }
  const gpa = weight ? Math.round((sum / weight) * 10) / 10 : null;
  return {
    count: items.length,
    done: items.filter((i) => i.done).length,
    gpa,
    letter: letterFromGpa(gpa),
  };
}

/** Plain text for sharing: "☐ 2 × Quaker Oats (A)". */
export function listAsText(items, goal = 'general') {
  const ordered = [...items.filter((x) => !x.done), ...items.filter((x) => x.done)]; // as on screen
  const lines = ordered.map((item) => {
    const grade = item.input ? gradeFood(item.input, goal).grade : null;
    return `${item.done ? '☑' : '☐'} ${item.qty > 1 ? `${item.qty} × ` : ''}${item.name}${grade ? ` (${grade})` : ''}`;
  });
  return ['Shopping list (FoodGrader)', ...lines].join('\n');
}
