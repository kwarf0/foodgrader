// "Add a food" dialog, shared by the Today and List screens:
// find a food (search, barcode, scan, My foods, recent, or a hand-typed label), then choose how much.

import { $, el } from './dom.js';
import { gradeFood } from './grader.js';
import { servingBasis } from './units.js';
import { store } from './storage.js';
import { isBarcode, foodFromBarcode, localMatches, searchOnline, foodFromResult, inputFromLabel, SEARCH_TAGS } from './foods.js';
import { clampServings } from './tracker.js';

let deps = {}; // { openManual(callback), scan(onCode, onError), goal() }
let opts = null; // { title, amount: 'servings' | 'qty', allowPlain, recent: [picked], onDone(pickedOrText, amount) }
let ps = null; // picker state
let token = 0;

export function initPicker(dependencies) {
  deps = dependencies;
  const dialog = $('#picker');
  $('#picker-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { opts = null; ps = null; token++; });
}

export function openPicker(options) {
  opts = options;
  ps = { step: 'find', query: '', results: [], status: '', error: '', picked: null, amount: 1 };
  $('#picker-title').textContent = options.title;
  $('#picker').showModal();
  draw();
  $('#picker input[name=pq]')?.focus();
}

const chip = (grade) => el('span', { class: `mini-grade ${grade || 'none'}`, 'aria-label': grade ? `Grade ${grade}` : 'No grade' }, grade || '?');

function resultButton(label, sub, tag, onclick, grade) {
  return el('li', {}, el('button', { class: 'result', type: 'button', onclick },
    grade !== undefined ? chip(grade) : null,
    el('span', { class: 'result-text' },
      el('strong', {}, label),
      el('span', {}, [sub, tag && el('span', { class: 'tag' }, tag)].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))))));
}

function draw() {
  if (!ps) return;
  const body = $('#picker-body');
  if (ps.step === 'loading') {
    body.replaceChildren(el('p', { class: 'loading' }, `Looking up ${ps.status}…`));
    return;
  }
  if (ps.step === 'amount') return drawAmount(body);

  const input = el('input', {
    name: 'pq', type: 'search', autocomplete: 'off', enterkeyhint: 'search', required: true,
    placeholder: 'e.g. Cheerios or 049000006346', 'aria-label': 'Search foods, or type a barcode',
  });
  input.value = ps.query;
  // "Add as a plain item" follows what you type, without redrawing (which would steal the focus).
  const plainText = (q) => `➕ Add “${q.trim()}” as a plain item`;
  const plain = el('button', { class: 'btn link plain-add', type: 'button', onclick: () => done(ps.query.trim()) }, plainText(ps.query));
  const showPlain = () => { plain.hidden = !(opts.allowPlain && ps.query.trim() && !isBarcode(ps.query)); plain.textContent = plainText(ps.query); };
  showPlain();
  input.oninput = () => { ps.query = input.value; showPlain(); };
  const form = el('form', { class: 'search-form', role: 'search', onsubmit: (e) => { e.preventDefault(); find(input.value); } },
    el('label', {}, 'Search foods, or type a barcode', input),
    el('button', { class: 'btn', type: 'submit' }, 'Search'));

  const parts = [form];
  const canScan = 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia;
  parts.push(el('div', { class: 'picker-actions' },
    canScan ? el('button', { class: 'btn', type: 'button', onclick: () => deps.scan((code) => findBarcode(code), (msg) => { ps.error = msg; draw(); }) }, '📷 Scan') : null,
    el('button', { class: 'btn', type: 'button', onclick: () => deps.openManual((picked) => choose(picked)) }, '✏️ Type in a label')));
  if (ps.error) parts.push(el('p', { class: 'error', role: 'alert' }, ps.error));
  if (ps.status) parts.push(el('p', { class: 'loading' }, ps.status));

  if (ps.results.length) {
    parts.push(el('ul', { class: 'results' }, ps.results.map((r) => resultButton(
      r.name, [r.brand, r.serving].filter(Boolean).join(' · '), SEARCH_TAGS[r.kind], () => pickResult(r)))));
  }
  if (opts.allowPlain) parts.push(plain);
  if (!ps.query.trim() && !ps.results.length) {
    // Quick picks: what you logged recently, then your saved labels.
    const recent = (opts.recent || []).slice(0, 6);
    if (recent.length) {
      parts.push(el('h3', { class: 'picker-sub' }, 'Recent'), el('ul', { class: 'results' }, recent.map((p) => resultButton(
        p.input.name, servingBasis(p.input).label.replace(/^per serving: /, ''), null, () => choose(p), gradeFood(p.input, deps.goal()).grade))));
    }
    const mine = store.myFoods.slice(0, 6);
    if (mine.length) {
      parts.push(el('h3', { class: 'picker-sub' }, 'My foods'), el('ul', { class: 'results' }, mine.map((label) => resultButton(
        label.name, null, 'My foods', () => choose({ input: inputFromLabel(label), source: 'manual', label })))));
    }
  }
  body.replaceChildren(...parts);
}

function drawAmount(body) {
  const { input } = ps.picked;
  const result = gradeFood(input, deps.goal());
  const basis = servingBasis(input);
  const unit = opts.amount === 'qty' ? 'How many?' : 'How many servings?';
  const step = opts.amount === 'qty' ? 1 : 0.5;
  const min = opts.amount === 'qty' ? 1 : 0.25;
  const set = (v) => { ps.amount = opts.amount === 'qty' ? Math.max(1, Math.min(99, Math.round(v))) : clampServings(Math.max(min, v)); draw(); };
  const calories = input.energyKj == null ? null
    : Math.round(((input.energyKcal ?? input.energyKj / 4.184) * basis.amount * (opts.amount === 'qty' ? 1 : ps.amount)) / 100);
  const parts = [
    el('div', { class: 'picked' }, chip(result.grade),
      el('div', {}, el('p', { class: 'food-name' }, result.problems.length && ps.picked.source !== 'manual' ? `Barcode ${input.code || ''}` : input.name),
        el('p', { class: 'food-meta' }, `1 serving = ${basis.label.replace(/^per serving: /, '').replace(/^per /, '')}`,
          calories != null ? ` · ${calories.toLocaleString('en-US')} cal${opts.amount === 'qty' ? ' per serving' : ''}` : ''))),
  ];
  if (result.problems.length) {
    parts.push(el('div', { class: 'warn problem' }, el('strong', {}, 'These numbers can’t be right'),
      el('ul', {}, result.problems.map((p) => el('li', {}, p)))),
    el('button', { class: 'btn primary', type: 'button', onclick: () => deps.openManual((picked) => choose(picked)) }, '✏️ Type in the label instead'));
  } else {
    if (!result.grade) parts.push(el('p', { class: 'warn' }, `No grade: the label is missing ${result.missing.join(', ')}. It still counts toward your totals.`));
    parts.push(el('div', { class: 'amount' },
      el('span', {}, unit),
      el('div', { class: 'stepper' },
        el('button', { class: 'btn', type: 'button', 'aria-label': 'Less', onclick: () => set(ps.amount - step) }, '−'),
        el('output', { 'aria-live': 'polite' }, String(ps.amount)),
        el('button', { class: 'btn', type: 'button', 'aria-label': 'More', onclick: () => set(ps.amount + step) }, '+'))),
    el('button', { class: 'btn primary wide-btn', type: 'button', onclick: () => done(ps.picked, ps.amount) }, opts.amount === 'qty' ? 'Add to list' : 'Add to today'));
  }
  parts.push(el('button', { class: 'btn link', type: 'button', onclick: () => { ps.step = 'find'; draw(); } }, '← Back to search'));
  body.replaceChildren(...parts);
}

function choose(picked) {
  if (!ps) return;
  ps.picked = picked;
  ps.amount = 1;
  ps.step = 'amount';
  draw();
}

function done(pickedOrText, amount = 1) {
  const callback = opts.onDone;
  $('#picker').close();
  callback(pickedOrText, amount);
}

async function findBarcode(code) {
  const mine = ++token;
  ps.step = 'loading';
  ps.status = code;
  draw();
  try {
    const picked = await foodFromBarcode(code);
    if (mine !== token) return;
    choose(picked);
  } catch (err) {
    if (mine !== token) return;
    Object.assign(ps, { step: 'find', status: '', error: err.message });
    draw();
  }
}

async function find(raw) {
  const query = String(raw || '').trim();
  ps.query = query;
  ps.error = '';
  if (isBarcode(query)) return findBarcode(query);
  if (query.length < 2) return;
  const mine = ++token;
  const local = localMatches(query);
  Object.assign(ps, { results: local, status: `Searching for “${query}”…` });
  draw();
  const { results, error } = await searchOnline(query, local);
  if (mine !== token || !ps) return;
  ps.results = [...local, ...results];
  ps.status = '';
  ps.error = error || (ps.results.length ? '' : `No foods found for “${query}”. Try fewer words${opts.allowPlain ? ', add it as a plain item' : ''}, or type in the label.`);
  draw();
}

async function pickResult(result) {
  const mine = ++token;
  ps.step = 'loading';
  ps.status = result.name;
  draw();
  try {
    const picked = await foodFromResult(result);
    if (mine !== token) return;
    choose(picked);
  } catch (err) {
    if (mine !== token) return;
    Object.assign(ps, { step: 'find', status: '', error: err.message });
    draw();
  }
}
