// Goals: the built-in ones (js/grader.js GOALS) and people's own custom goals.
// A goal says how much each nutrient counts when grading, and sets daily targets for Today.
// Pure functions (no DOM, no storage), so they can be tested.

import { GOALS } from './grader.js';
import { DAILY_VALUES } from './tracker.js';

/** How much a nutrient can count: "½×" (less than usual) up to "3×". */
export const WEIGHT_STEPS = [0.5, 1, 1.5, 2, 3];
export const weightLabel = (w) => (w === 0.5 ? '½×' : `${w}×`);

/** The nutrients a goal can re-weight, in the order shown in the editor. */
export const WEIGHT_FIELDS = [
  { id: 'sugars', label: 'Sugar', kind: 'bad' },
  { id: 'salt', label: 'Sodium', kind: 'bad' },
  { id: 'saturated_fat', label: 'Saturated fat', kind: 'bad' },
  { id: 'energy', label: 'Calories', kind: 'bad' },
  { id: 'proteins', label: 'Protein', kind: 'good' },
  { id: 'fiber', label: 'Fiber', kind: 'good' },
];

/** Daily targets a goal can set, with sensible ranges. */
export const TARGET_FIELDS = [
  { id: 'calories', label: 'Calories', unit: 'cal', min: 500, max: 10000, step: 50 },
  ...Object.entries(DAILY_VALUES).map(([id, dv]) => ({
    id, label: dv.label, unit: dv.unit, kind: dv.kind,
    min: 0, max: dv.unit === 'mg' ? 10000 : 500, step: dv.unit === 'mg' ? 50 : 1,
  })),
];

export const MAX_CUSTOM_GOALS = 20;
const ID = /^custom-[a-z0-9]{1,24}$/;

const snapWeight = (w) => {
  const n = Number(w);
  if (!Number.isFinite(n)) return 1;
  return WEIGHT_STEPS.reduce((best, step) => (Math.abs(step - n) < Math.abs(best - n) ? step : best), 1);
};

/**
 * Clean up a custom goal (from the editor, this device's storage or the account):
 * known fields only, weights snapped to the allowed steps, targets within range.
 * Returns null if it can't be a goal.
 */
export function sanitizeGoal(raw) {
  if (!raw || typeof raw !== 'object' || !ID.test(String(raw.id))) return null;
  const name = String(raw.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'My goal';
  const weights = {};
  for (const { id } of WEIGHT_FIELDS) {
    const w = snapWeight(raw.weights?.[id] ?? 1);
    if (w !== 1) weights[id] = w;
  }
  const targets = {};
  for (const f of TARGET_FIELDS) {
    const v = raw.targets?.[f.id];
    if (v === '' || v == null) continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= f.min && n <= f.max) targets[f.id] = Math.round(n);
  }
  return { id: raw.id, name, weights, alwaysCountProtein: Boolean(raw.alwaysCountProtein), gain: Boolean(raw.gain), targets };
}

export const sanitizeGoals = (list) => (Array.isArray(list) ? list.map(sanitizeGoal).filter(Boolean).slice(0, MAX_CUSTOM_GOALS) : []);

let counter = 0;
export function newGoalId(now = Date.now()) {
  return `custom-${now.toString(36)}${(counter++ % 1296).toString(36)}`;
}

/** A fresh custom goal, optionally starting from a built-in or another custom goal. */
export function newGoal(from = 'general', now = Date.now()) {
  const base = typeof from === 'object' && from ? from : GOALS[from] || GOALS.general;
  const builtinName = typeof from === 'string' && from !== 'general' ? `My “${GOALS[from]?.label}”` : 'My goal';
  return sanitizeGoal({
    id: newGoalId(now),
    name: typeof from === 'object' ? `${from.name || from.label} (copy)` : builtinName,
    weights: { ...base.weights },
    alwaysCountProtein: Boolean(base.alwaysCountProtein),
    gain: Boolean(base.gain),
    targets: { ...(base.targets || {}) },
  });
}

/** "Sugar counts 2×, protein 1.5×. Protein always counts. Daily protein target: 120 g." */
export function describeGoal(goal) {
  const parts = WEIGHT_FIELDS.filter((f) => (goal.weights?.[f.id] ?? 1) !== 1)
    .map((f, i) => `${i ? f.label.toLowerCase() : f.label} ${i ? '' : 'counts '}${weightLabel(goal.weights[f.id])}`);
  const sentences = [];
  sentences.push(parts.length ? `${parts.join(', ')}.` : 'The standard grading formula.');
  if (goal.alwaysCountProtein) sentences.push('Protein always counts.');
  if (goal.gain) sentences.push('Calories are a goal to reach.');
  const t = Object.entries(goal.targets || {});
  if (t.length) {
    sentences.push(`Daily targets: ${t.map(([id, v]) => {
      const f = TARGET_FIELDS.find((x) => x.id === id);
      return `${f.label.toLowerCase()} ${v.toLocaleString('en-US')} ${f.unit}`;
    }).join(', ')}.`);
  }
  return sentences.join(' ');
}

/**
 * The goal to grade with, as an object the grader and Today both understand:
 * { id, label, weights, alwaysCountProtein, targets, note, custom }.
 * Unknown ids fall back to General health.
 */
export function resolveGoal(id, customGoals = []) {
  const custom = customGoals.find((g) => g.id === id);
  if (custom) return { ...custom, label: custom.name, note: describeGoal(custom), custom: true };
  const key = id in GOALS ? id : 'general';
  return { id: key, ...GOALS[key], gain: Boolean(GOALS[key].gain), targets: {}, custom: false };
}

/** Today's targets: the goal's own, else the calorie target from Settings and the FDA daily values. */
export function dailyTargets(goal, calorieTarget = 2000) {
  const out = { calories: goal?.targets?.calories ?? calorieTarget };
  for (const [id, dv] of Object.entries(DAILY_VALUES)) out[id] = goal?.targets?.[id] ?? dv.amount;
  return out;
}
