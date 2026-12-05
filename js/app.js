import { GOALS, gradeFood, compareFoods, fromServingLabel } from './grader.js';
import { fetchProduct, productFromOff, normalizeBarcode } from './off.js';
import { SAMPLE_PAIRS, SAMPLE_PRODUCTS } from './samples.js';

const state = {
  goal: localStorage.getItem('foodgrader-goal') in GOALS ? localStorage.getItem('foodgrader-goal') : 'general',
  slots: { a: null, b: null }, // each: { input, source } | { loading } | null
  errors: { a: '', b: '' },
};

const $ = (sel, root = document) => root.querySelector(sel);

/** Tiny element helper. Text always goes through textContent (never innerHTML). */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

// ---------------------------------------------------------------- goals ----
function renderGoals() {
  const box = $('#goals');
  box.replaceChildren(...Object.entries(GOALS).map(([key, g]) => el('button', {
    class: 'chip', type: 'button', role: 'radio', 'aria-checked': String(key === state.goal), 'data-goal': key,
    onclick: () => { state.goal = key; localStorage.setItem('foodgrader-goal', key); render(); },
  }, g.label)));
  $('#goal-note').textContent = GOALS[state.goal].note;
}

// ---------------------------------------------------------------- slots ----
const fmt = (n) => (n == null ? '—' : Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10);

function valueText(c) {
  if (c.id === 'non_nutritive_sweeteners') return c.value ? 'yes' : 'no';
  if (c.unit === 'kJ') return c.value == null ? '—' : `${Math.round(c.value / 4.184)} kcal`;
  if (c.unit === '%') return c.value == null ? '—' : `${fmt(c.value)}%`;
  return c.value == null ? '—' : `${fmt(c.value)} g`;
}

/** The food's data is missing or impossible: explain, and offer a way forward. */
function renderUngradable(slotEl, key, result) {
  const { food } = result;
  const fromDb = state.slots[key].source !== 'manual';
  const bad = result.problems.length > 0;
  // A database entry with impossible numbers may also have a vandalised name: don't show it.
  const title = bad && fromDb ? `Barcode ${food.code || ''}`.trim() : food.name;
  const heading = bad
    ? (fromDb ? 'This database entry looks wrong' : 'Some of these numbers can\'t be right')
    : 'Not enough information to grade';
  const details = bad ? result.problems : [`The label is missing: ${result.missing.join(', ')}.`];
  slotEl.replaceChildren(...[
    el('h2', { class: 'slot-title' }, key === 'a' ? 'Food 1' : 'Food 2'),
    el('div', { class: 'food-head' },
      el('div', { class: 'grade none', role: 'img', 'aria-label': 'No grade' }, '?'),
      el('div', {},
        el('p', { class: 'food-name' }, title),
        el('p', { class: 'food-meta' }, fromDb ? 'Open Food Facts' : 'Entered by hand'))),
    el('div', { class: 'warn problem' },
      el('strong', {}, heading),
      el('ul', {}, details.map((d) => el('li', {}, d)))),
    el('button', { class: 'btn primary', type: 'button', onclick: () => openManual(key) },
      fromDb ? '✏️ Enter the label by hand' : '✏️ Fix what I typed'),
    fromDb && food.code
      ? el('a', { class: 'btn link', href: `https://world.openfoodfacts.org/product/${encodeURIComponent(food.code)}`,
        target: '_blank', rel: 'noopener' }, 'Fix this entry on Open Food Facts ↗')
      : null,
    el('button', { class: 'btn link', type: 'button', onclick: () => { state.slots[key] = null; render(); } }, 'Change food'),
  ].filter(Boolean));
}

function renderGraded(slotEl, key, result) {
  if (!result.grade) return renderUngradable(slotEl, key, result);
  const { food } = result;
  const per = food.category === 'beverage' || food.category === 'water' ? 'per 100 ml' : 'per 100 g';
  const grade = result.grade || '?';
  const source = state.slots[key].source;

  const bars = el('ul', { class: 'bars', 'aria-label': `Score breakdown ${per}` },
    result.components.map((c) => {
      const good = c.effect < 0 || ['proteins', 'fiber', 'fruits_vegetables_legumes'].includes(c.id);
      const pct = Math.round((100 * c.points) / (c.max || 1));
      return el('li', { class: c.counted ? '' : 'off', title: c.counted ? '' : "Doesn't count: this food is high in sugar, fat or salt" },
        el('span', {}, c.label, c.weight > 1 ? ' ×2' : ''),
        el('span', { class: `bar ${good ? 'good' : 'bad'}` }, el('i', { style: `width:${pct}%` })),
        el('span', { class: 'val' }, valueText(c)));
    }));

  const warnings = [...result.warnings];
  if (food.preparation === 'prepared') warnings.push('Graded as prepared (e.g. powder mixed with milk or water).');

  slotEl.replaceChildren(...[
    el('h2', { class: 'slot-title' }, key === 'a' ? 'Food 1' : 'Food 2'),
    el('div', { class: 'food-head' },
      el('div', { class: `grade ${result.grade || 'none'}`, role: 'img', 'aria-label': `Grade ${grade}` }, grade),
      el('div', {},
        el('p', { class: 'food-name' }, food.name),
        el('p', { class: 'food-meta' },
          food.brand ? `${food.brand} · ` : '',
          source === 'manual' ? 'Entered by hand' : 'Open Food Facts',
          result.nutriScoreGrade ? ` · Nutri-Score ${result.nutriScoreGrade}` : ''))),
    bars,
    el('p', { class: 'food-meta' }, `Values ${per}. Red bars cost points, green bars earn them.`),
    warnings.length ? el('div', { class: 'warn' }, el('ul', {}, warnings.map((w) => el('li', {}, w)))) : null,
    el('button', { class: 'btn link', type: 'button', onclick: () => { state.slots[key] = null; render(); } }, 'Change food'),
  ].filter(Boolean));
}

function renderEmpty(slotEl, key) {
  const frag = $('#slot-empty').content.cloneNode(true);
  $('.slot-title', frag).textContent = key === 'a' ? 'Food 1' : 'Food 2';
  const scanBtn = $('.scan-btn', frag);
  if ('BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia) scanBtn.onclick = () => scan(key);
  else scanBtn.remove(); // e.g. iPhone Safari: type the number instead
  $('.barcode-form', frag).onsubmit = (e) => {
    e.preventDefault();
    lookup(key, new FormData(e.target).get('barcode'));
  };
  $('.manual-btn', frag).onclick = () => openManual(key);
  const err = $('.error', frag);
  if (state.errors[key]) { err.textContent = state.errors[key]; err.hidden = false; }
  slotEl.replaceChildren(frag);
}

function renderSlot(key, result, isWinner) {
  const slotEl = $(`#slot-${key}`);
  slotEl.classList.toggle('winner', Boolean(isWinner));
  const s = state.slots[key];
  if (!s) return renderEmpty(slotEl, key);
  if (s.loading) {
    slotEl.replaceChildren(el('h2', { class: 'slot-title' }, key === 'a' ? 'Food 1' : 'Food 2'),
      el('p', { class: 'loading' }, `Looking up ${s.loading}…`));
    return;
  }
  renderGraded(slotEl, key, result);
  if (isWinner) slotEl.append(el('span', { class: 'winner-badge' }, '✓ Better pick'));
}

// -------------------------------------------------------------- verdict ----
function renderVerdict(cmp) {
  const box = $('#verdict');
  if (!cmp) { box.hidden = true; return; }
  box.hidden = false;
  const name = (k) => cmp[k].food.name;
  let headline;
  if (cmp.winner === null) headline = 'Not enough information';
  else if (cmp.winner === 'tie') headline = "It's a tie — pick the one you like";
  else headline = `Buy ${name(cmp.winner)}`;
  const goal = GOALS[state.goal].label.toLowerCase();
  const decided = cmp.winner === 'a' || cmp.winner === 'b';
  const loser = cmp.winner === 'a' ? 'b' : 'a';
  const why = decided ? cmp.reasons.filter((r) => r.favors === cmp.winner) : cmp.reasons;
  const tradeOffs = decided ? cmp.reasons.filter((r) => r.favors === loser) : [];
  box.replaceChildren(...[
    el('h2', {}, headline),
    decided ? el('p', {}, `For your goal (${goal}) it gets ${cmp[cmp.winner].grade}, vs ${cmp[loser].grade}. Why:`) : null,
    why.length ? el('ul', { class: 'why' }, why.slice(0, 3).map((r) => el('li', {}, r.text))) : null,
    tradeOffs.length ? el('p', { class: 'note' }, 'Trade-offs:') : null,
    tradeOffs.length ? el('ul', { class: 'tradeoffs' }, tradeOffs.slice(0, 2).map((r) => el('li', {}, r.text))) : null,
    ...cmp.notes.map((n) => el('p', { class: 'note' }, n)),
  ].filter(Boolean));
}

// --------------------------------------------------------------- render ----
function render() {
  renderGoals();
  const results = {};
  for (const k of ['a', 'b']) {
    const s = state.slots[k];
    if (s && s.input) results[k] = gradeFood(s.input, state.goal);
  }
  let cmp = null;
  if (results.a && results.b) cmp = compareFoods(state.slots.a.input, state.slots.b.input, state.goal);
  for (const k of ['a', 'b']) renderSlot(k, results[k], cmp && cmp.winner === k);
  renderVerdict(cmp);
}

// -------------------------------------------------------------- actions ----
async function lookup(key, barcode) {
  const code = normalizeBarcode(barcode || '');
  state.errors[key] = '';
  if (SAMPLE_PRODUCTS[code]) { // bundled: works offline
    state.slots[key] = { input: productFromOff(SAMPLE_PRODUCTS[code]), source: 'off' };
    return render();
  }
  state.slots[key] = { loading: code };
  render();
  try {
    const product = await fetchProduct(code);
    state.slots[key] = { input: productFromOff(product), source: 'off' };
  } catch (err) {
    state.slots[key] = null;
    state.errors[key] = err.message;
  }
  render();
}

let manualKey = 'a';
function openManual(key) {
  manualKey = key;
  const form = $('#manual-form');
  form.reset();
  const last = state.slots[key]?.label; // re-open with what the user typed
  if (last) {
    for (const [k, v] of Object.entries(last)) {
      const field = form.elements[k];
      if (!field) continue;
      if (field.type === 'checkbox') field.checked = Boolean(v);
      else field.value = v ?? '';
    }
  }
  $('#manual').showModal();
}

function setupManual() {
  const dialog = $('#manual');
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'ok') return;
    const data = Object.fromEntries(new FormData($('#manual-form')));
    try {
      const input = fromServingLabel({
        ...data,
        category: data.isDrink ? 'beverage' : 'food',
        sweeteners: Boolean(data.sweeteners),
        fruitVegPercent: data.fruitVegPercent === '' ? null : Number(data.fruitVegPercent),
      });
      state.errors[manualKey] = '';
      state.slots[manualKey] = { input, source: 'manual', label: data };
    } catch (err) {
      state.errors[manualKey] = err.message;
    }
    render();
  });
}

async function scan(key) {
  const dialog = $('#scanner');
  const video = $('#scanner-video');
  let stream;
  let stopped = false;
  const stop = () => {
    stopped = true;
    stream?.getTracks().forEach((t) => t.stop());
    if (dialog.open) dialog.close();
  };
  $('#scanner-close').onclick = stop;
  dialog.onclose = stop;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  } catch {
    state.errors[key] = 'Camera not available. Type the barcode number instead.';
    return render();
  }
  dialog.showModal();
  video.srcObject = stream;
  await video.play();
  const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
  while (!stopped) {
    try {
      const codes = await detector.detect(video);
      if (codes.length) { stop(); return lookup(key, codes[0].rawValue); }
    } catch { /* frame not ready */ }
    await new Promise((r) => setTimeout(r, 200));
  }
}

function setupSamples() {
  $('#samples').replaceChildren(...SAMPLE_PAIRS.map((pair) => el('button', {
    class: 'btn', type: 'button',
    onclick: () => {
      pair.codes.forEach((code, i) => lookup(i === 0 ? 'a' : 'b', code));
      $('.slots').scrollIntoView({ behavior: 'smooth' });
    },
  }, pair.label)));
}

setupManual();
setupSamples();
render();
