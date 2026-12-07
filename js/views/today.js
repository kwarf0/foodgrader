// Today: what you ate, calories against your target, daily values, and your food GPA.

import { el } from '../dom.js';
import { openEntryInfo } from './entry-info.js';
import { gradeFood } from '../grader.js';
import { store } from '../storage.js';
import {
  DAILY_VALUES, dayKey, shiftDay, dayLabel, dateFromKey, entryNutrients, dayTotals, foodGpa, history, clampServings,
} from '../tracker.js';

let viewDay = null; // the day on screen ("2026-12-06"); null = today

const fmt = (n, digits = 0) => Number(n).toLocaleString('en-US', { maximumFractionDigits: digits });
const chip = (grade, big) => el('span', { class: `${big ? 'grade' : 'mini-grade'} ${grade || 'none'}`, role: 'img', 'aria-label': grade ? `Grade ${grade}` : 'No grade' }, grade || '?');

/** Recently logged foods (newest first, one per name), for the picker's quick picks. */
export function recentFoods(log = store.log) {
  const seen = new Set();
  const out = [];
  for (const key of Object.keys(log).sort().reverse()) {
    for (const entry of [...log[key]].reverse()) {
      const id = entry.name.toLowerCase();
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ input: entry.input, source: entry.source, label: entry.label });
    }
    if (out.length >= 8) break;
  }
  return out;
}

export function currentDay() {
  return viewDay || dayKey();
}

function updateEntry(day, id, change) {
  const log = store.log;
  const entries = log[day] || [];
  const i = entries.findIndex((e) => e.id === id);
  if (i < 0) return null;
  const old = entries[i];
  if (change === null) entries.splice(i, 1);
  else entries[i] = { ...old, ...change };
  log[day] = entries;
  if (!entries.length) delete log[day];
  store.log = log;
  return old;
}

/**
 * ctx: { goal, rerender, addFood(), toast(message, action), restore(day, entry) }
 */
export function renderToday(root, ctx) {
  const today = dayKey();
  const day = currentDay();
  const log = store.log;
  const entries = log[day] || [];
  const totals = dayTotals(entries);
  const gpa = foodGpa(entries, ctx.goal);
  const targets = ctx.targets; // the goal's own daily targets, else Settings and FDA daily values
  const target = targets.calories;
  const go = (key) => { viewDay = key === today ? null : key; ctx.rerender(); };

  // Header with day navigation
  const nav = el('div', { class: 'day-nav' },
    el('button', { class: 'btn icon', type: 'button', 'aria-label': 'Previous day', onclick: () => go(shiftDay(day, -1)) }, '‹'),
    el('h2', { class: 'day-title' }, dayLabel(day, today),
      el('span', {}, dateFromKey(day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))),
    el('button', { class: 'btn icon', type: 'button', 'aria-label': 'Next day', disabled: day >= today, onclick: () => go(shiftDay(day, 1)) }, '›'));

  // Summary: GPA + calories + daily values
  const eaten = Math.round(totals.calories); // round once, so "474 of 1,500" and "1,026 left" add up
  const calPct = Math.min(100, (100 * eaten) / target);
  // Gaining weight: the calorie target is a goal to reach, never a limit to stay under.
  const gain = Boolean(ctx.goal.gain);
  const over = !gain && eaten > target;
  const reached = gain && eaten >= target;
  const summary = el('section', { class: 'card day-summary', 'aria-label': 'Day summary' },
    el('div', { class: 'gpa-box' },
      chip(gpa.letter, true),
      el('div', {},
        el('p', { class: 'gpa-title' }, 'Food GPA'),
        el('p', { class: 'gpa-num' }, gpa.gpa == null ? '—' : gpa.gpa.toFixed(1)),
        el('p', { class: 'food-meta' }, entries.length ? `${entries.length} food${entries.length === 1 ? '' : 's'}${gpa.ungraded ? ` (${gpa.ungraded} without a grade)` : ''}` : 'Nothing logged yet'))),
    el('div', { class: 'cal-box' },
      el('p', { class: 'cal-line' }, el('strong', {}, fmt(eaten)), ` of ${fmt(target)} cal`),
      el('div', { class: `meter ${over ? 'over' : ''} ${reached ? 'reached' : ''}`, role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(target), 'aria-valuenow': String(Math.round(totals.calories)), 'aria-label': gain ? 'Calories, a goal to reach' : 'Calories' },
        el('i', { style: `width:${calPct}%` })),
      el('p', { class: `food-meta ${reached ? 'reached-note' : ''}` }, gain
        ? (reached ? 'Calorie goal reached ✓' : `${fmt(target - eaten)} cal to go`)
        : over ? `${fmt(eaten - target)} cal over your target` : `${fmt(target - eaten)} cal left`)),
    el('ul', { class: 'dv' }, Object.entries(DAILY_VALUES).map(([key, base]) => {
      const dv = { ...base, amount: targets[key] };
      const amount = totals[key];
      const pct = dv.amount > 0 ? (100 * amount) / dv.amount : (amount > 0 ? 101 : 0);
      const status = dv.kind === 'limit'
        ? (pct > 100 ? 'over' : pct > 80 ? 'near' : 'ok')
        : (pct >= 100 ? 'met' : 'goal');
      const note = dv.kind === 'limit' ? (pct > 100 ? 'over the limit' : 'limit') : (pct >= 100 ? 'goal met' : 'goal');
      return el('li', { class: `dv-${status}` },
        el('span', {}, dv.label),
        el('span', { class: 'bar' }, el('i', { style: `width:${Math.min(100, pct)}%` })),
        el('span', { class: 'val' }, `${fmt(amount, amount < 10 && dv.unit === 'g' ? 1 : 0)} / ${fmt(dv.amount)} ${dv.unit}`),
        el('span', { class: 'dv-note' }, note));
    })));

  // Entries
  const list = entries.length
    ? el('ul', { class: 'entries' }, entries.map((entry) => {
      const n = entryNutrients(entry);
      const { grade } = gradeFood(entry.input, ctx.goal);
      const change = (servings) => { updateEntry(day, entry.id, { servings: clampServings(servings) }); ctx.rerender(); };
      return el('li', { class: 'entry' },
        chip(grade),
        el('div', { class: 'entry-text' },
          el('p', { class: 'entry-name' }, entry.name),
          el('p', { class: 'food-meta' }, `${fmt(entry.servings, 2)} × ${entry.servingLabel} · ${fmt(n.calories)} cal`)),
        el('div', { class: 'row-controls' },
        el('button', {
          class: 'btn icon info-btn', type: 'button', 'aria-label': `Details for ${entry.name}`,
          onclick: () => openEntryInfo(entry, ctx),
        }, 'ⓘ'),
        el('div', { class: 'stepper small' },
          el('button', { class: 'btn', type: 'button', 'aria-label': `Less ${entry.name}`, onclick: () => change(entry.servings - 0.5) }, '−'),
          el('button', { class: 'btn', type: 'button', 'aria-label': `More ${entry.name}`, onclick: () => change(entry.servings + 0.5) }, '+')),
        el('button', {
          class: 'btn icon remove', type: 'button', 'aria-label': `Remove ${entry.name}`,
          onclick: () => {
            const removed = updateEntry(day, entry.id, null);
            ctx.rerender();
            ctx.toast(`Removed ${entry.name}`, { label: 'Undo', run: () => ctx.restore(day, removed) });
          },
        }, '✕')));
    }))
    : el('p', { class: 'empty' }, day === today
      ? 'Log what you eat to see your calories, daily values and food GPA.'
      : 'Nothing was logged on this day.');

  // Last 7 days
  const week = history(log, day >= today ? today : day, 7, ctx.goal);
  const top = Math.max(target * 1.25, ...week.map((d) => d.calories)) || 1; // headroom so the target line shows
  const weekBox = el('section', { class: 'card week', 'aria-label': 'Last 7 days' },
    el('h3', {}, 'Last 7 days'),
    el('div', { class: 'week-bars' }, week.map((d) => el('button', {
      class: `week-day ${d.key === day ? 'current' : ''}`, type: 'button',
      'aria-label': `${dayLabel(d.key, today)}: ${fmt(d.calories)} calories, grade ${d.letter || 'none'}`,
      onclick: () => go(d.key),
    },
    el('span', { class: 'week-cal' }, d.count ? fmt(d.calories) : ''),
    el('span', { class: 'week-track' },
      el('i', { class: !gain && d.calories > target ? 'over' : '', style: `height:${(100 * d.calories) / top}%` }),
      el('b', { class: 'target', style: `bottom:${(100 * target) / top}%` })),
    d.letter ? chip(d.letter) : el('span', { class: 'mini-grade none' }, '·'),
    el('span', { class: 'week-label' }, dateFromKey(d.key).toLocaleDateString('en-US', { weekday: 'short' }))))),
    el('p', { class: 'food-meta' }, `Bars: calories (dashed line = your ${fmt(target)} ${gain ? 'calorie goal' : 'target'}). Letters: food GPA.`));

  root.replaceChildren(
    nav,
    summary,
    el('button', { class: 'btn primary wide-btn', type: 'button', onclick: () => ctx.addFood(day) }, '+ Add food'),
    list,
    weekBox,
    el('p', { class: 'fine-print' }, `${ctx.goal.custom && Object.keys(ctx.goal.targets).length ? `Targets from your goal “${ctx.goal.label}”; the rest are` : 'Daily values are'} the FDA’s for a 2,000-calorie diet. The sugar limit is for added sugar; labels in this app give total sugar, so fruit and milk sugar count too. Food GPA: each food’s grade (A = 4 … F = 0), weighted by its calories.`),
  );
}

export function logEntry(day, entry) {
  const log = store.log;
  log[day] = [...(log[day] || []), entry];
  store.log = log;
}
