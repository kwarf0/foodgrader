// The ⓘ details for one food on the Today tab: what you ate, against today's targets,
// and why it got its grade.

import { $, el } from '../dom.js';
import { gradeFood } from '../grader.js';
import { usAmount, isDrink, ML_PER_FL_OZ } from '../units.js';
import { entryNutrients, DAILY_VALUES } from '../tracker.js';

const fmt = (n, digits = 0) => Number(n).toLocaleString('en-US', { maximumFractionDigits: digits });
const SOURCES = { off: 'Open Food Facts', usda: 'USDA FoodData Central', manual: 'Entered by hand' };

export function setupEntryInfo() {
  $('#entry-info-close').onclick = () => $('#entry-info').close();
}

/** ctx: { goal, targets } as on the Today tab. */
export function openEntryInfo(entry, ctx) {
  const food = entry.input;
  const result = gradeFood(food, ctx.goal);
  const eaten = entryNutrients(entry);
  const grams = entry.servingGrams * entry.servings;
  const amount = isDrink(food) ? `${fmt(grams / ML_PER_FL_OZ, 1)} fl oz` : `${fmt(grams)} g`;
  const when = entry.time ? new Date(entry.time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
  const source = entry.source === 'manual' && entry.label?.code ? 'Your corrected label' : SOURCES[entry.source] || 'Saved food';
  const gain = Boolean(ctx.goal.gain);

  // What you ate, against today's targets.
  const rows = [
    { label: 'Calories', value: eaten.calories, unit: 'cal', known: food.energyKj != null, target: ctx.targets.calories, kind: gain ? 'goal' : 'target' },
    { label: 'Total fat', value: eaten.fat, unit: 'g', known: food.fat != null },
    { label: 'Saturated fat', value: eaten.saturatedFat, unit: 'g', known: food.saturatedFat != null || food.fat != null, target: ctx.targets.saturatedFat, kind: DAILY_VALUES.saturatedFat.kind },
    { label: 'Sugar', value: eaten.sugars, unit: 'g', known: food.sugars != null, target: ctx.targets.sugars, kind: DAILY_VALUES.sugars.kind },
    { label: 'Sodium', value: eaten.sodiumMg, unit: 'mg', known: food.salt != null, target: ctx.targets.sodiumMg, kind: DAILY_VALUES.sodiumMg.kind },
    { label: 'Protein', value: eaten.proteins, unit: 'g', known: food.proteins != null, target: ctx.targets.proteins, kind: DAILY_VALUES.proteins.kind },
    { label: 'Fiber', value: eaten.fiber, unit: 'g', known: food.fiber != null, target: ctx.targets.fiber, kind: DAILY_VALUES.fiber.kind },
  ];
  const table = el('table', { class: 'info-table' },
    el('tr', {}, el('th', {}, 'Nutrient'), el('th', {}, 'You ate'), el('th', {}, 'Share of today')),
    rows.map((r) => el('tr', {},
      el('td', {}, r.label),
      el('td', { class: 'num' }, r.known ? `${fmt(r.value, r.unit === 'g' && r.value < 10 ? 1 : 0)} ${r.unit}` : 'not on the label'),
      el('td', { class: 'share' }, r.known && r.target ? `${fmt((100 * r.value) / r.target)}% of your ${fmt(r.target)} ${r.unit} ${r.kind}` : ''))));

  // Why it got its grade: points per component, shown for one serving.
  const why = result.grade
    ? el('ul', { class: 'info-points' }, result.components.filter((c) => c.max > 0).map((c) => {
      const good = ['proteins', 'fiber', 'fruits_vegetables_legumes'].includes(c.id);
      const effect = !c.counted ? 'doesn’t count (high in sugar, fat or sodium)'
        : c.points === 0 ? 'no points'
          : `${good ? 'earns' : 'costs'} ${fmt(Math.abs(c.effect), 1)} point${Math.abs(c.effect) === 1 ? '' : 's'}${c.weight !== 1 ? ` (×${c.weight})` : ''}`;
      return el('li', { class: `${good ? 'good' : 'bad'} ${c.points === 0 || !c.counted ? 'zero' : ''}` },
        el('span', {}, c.label), el('span', { class: 'num' }, usAmount(c, entry.servingGrams).text), el('span', { class: 'effect' }, effect));
    }))
    : el('p', { class: 'warn' }, result.problems.length
      ? `No grade: ${result.problems.join(' ')}`
      : `No grade: the label is missing ${result.missing.join(', ')}. It still counts toward your totals.`);

  $('#entry-info-title').textContent = 'Food details';
  $('#entry-info-body').replaceChildren(...[
    el('div', { class: 'picked' },
      el('span', { class: `mini-grade ${result.grade || 'none'}`, role: 'img', 'aria-label': result.grade ? `Grade ${result.grade}` : 'No grade' }, result.grade || '?'),
      el('div', {},
        el('p', { class: 'food-name' }, entry.name),
        el('p', { class: 'food-meta' }, [entry.brand, source, when && `logged ${when}`].filter(Boolean).join(' · ')))),
    el('p', { class: 'info-amount' }, `You had ${fmt(entry.servings, 2)} × ${entry.servingLabel} = ${amount}`),
    el('h3', { class: 'info-sub' }, 'What you ate'),
    table,
    el('h3', { class: 'info-sub' }, result.grade ? `Why it’s ${/^[AF]/.test(result.grade) ? 'an' : 'a'} ${result.grade} for “${ctx.goal.label}”` : 'Grade'),
    result.grade ? el('p', { class: 'hint' }, `Per serving: ${entry.servingLabel}. Red costs points, green earns them; fewer points is a better grade.`) : null,
    why,
    result.warnings.length ? el('div', { class: 'warn' }, el('ul', {}, result.warnings.map((w) => el('li', {}, w)))) : null,
    el('button', { class: 'btn primary', type: 'button', onclick: () => $('#entry-info').close() }, 'Close'),
  ].filter(Boolean));
  $('#entry-info').showModal();
}
