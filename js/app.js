import { GOALS, gradeFood, compareFoods, fromServingLabel } from './grader.js';
import { fetchProduct, productFromOff, normalizeBarcode } from './off.js';
import { SAMPLE_PAIRS, SAMPLE_PRODUCTS } from './samples.js';
import { fetchUsda, fetchUsdaFood, searchUsda, productFromUsda, UsdaLimitError, DEMO_KEY, KEY_SIGNUP_URL } from './usda.js';
import { servingBasis, usAmount } from './units.js';

// ------------------------------------------------- saved on this device ----
// Nothing here ever leaves the phone: no server, no account.
const store = {
  get usdaKey() { return localStorage.getItem('foodgrader-usda-key') || ''; },
  set usdaKey(v) { if (v) localStorage.setItem('foodgrader-usda-key', v); else localStorage.removeItem('foodgrader-usda-key'); },
  get myFoods() {
    try { return JSON.parse(localStorage.getItem('foodgrader-my-foods')) || []; } catch { return []; }
  },
  set myFoods(list) { localStorage.setItem('foodgrader-my-foods', JSON.stringify(list)); },
};

const bareCode = (c) => String(c || '').replace(/\D/g, '').replace(/^0+/, '');

function saveMyFood(label) {
  const name = String(label.name || '').trim();
  if (!name) return;
  const code = bareCode(label.code);
  // One saved label per barcode (a correction replaces the old one), else per name.
  const list = store.myFoods.filter((f) => (code
    ? bareCode(f.code) !== code
    : f.name.trim().toLowerCase() !== name.toLowerCase()));
  list.unshift({ ...label, name });
  store.myFoods = list.slice(0, 50);
}

function inputFromLabel(data) {
  return fromServingLabel({
    ...data,
    category: data.isDrink ? 'beverage' : 'food',
    sweeteners: Boolean(data.sweeteners),
    fruitVegPercent: data.fruitVegPercent === '' || data.fruitVegPercent == null ? null : Number(data.fruitVegPercent),
  });
}

const SOURCE_NAMES = { off: 'Open Food Facts', usda: 'USDA FoodData Central', manual: 'Entered by hand' };
const sourceName = (slot) => (slot.source === 'manual' && slot.label?.code ? 'Your corrected label' : SOURCE_NAMES[slot.source]);

/** A database product as a per-serving US label, to pre-fill the form for corrections. */
function labelFromFood(food) {
  const amount = servingBasis(food).amount;
  const per = (v, digits) => (v == null ? '' : Math.round(((v * amount) / 100) * 10 ** digits) / 10 ** digits);
  return {
    name: food.name,
    code: food.code || '',
    servingText: food.servingText || '',
    isDrink: food.category === 'beverage' || food.category === 'water',
    servingGrams: Math.round(amount * 10) / 10,
    calories: food.energyKj == null ? '' : Math.round(((food.energyKcal ?? food.energyKj / 4.184) * amount) / 100),
    fat: per(food.fat, 1),
    saturatedFat: per(food.saturatedFat, 1),
    sodiumMg: food.salt == null ? '' : Math.round(((food.salt * 400) * amount) / 100),
    sugars: per(food.sugars, 1),
    fiber: per(food.fiber, 1),
    protein: per(food.proteins, 1),
    fruitVegPercent: food.fruitVegPercent ?? '',
    sweeteners: food.sweeteners,
  };
}

const state = {
  goal: localStorage.getItem('foodgrader-goal') in GOALS ? localStorage.getItem('foodgrader-goal') : 'general',
  slots: { a: null, b: null }, // each: { input, source } | { loading } | null
  errors: { a: '', b: '' },
  // Name search per slot: { query, loading, results: [...], error }; drafts keep half-typed text.
  search: { a: null, b: null },
  drafts: { a: '', b: '' },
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
/** The food's data is missing or impossible: explain, and offer a way forward. */
function renderUngradable(slotEl, key, result) {
  const { food } = result;
  const fromDb = state.slots[key].source !== 'manual';
  const bad = result.problems.length > 0;
  // A database entry with impossible numbers may also have a vandalized name: don't show it.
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
        el('p', { class: 'food-meta' }, sourceName(state.slots[key])))),
    el('div', { class: 'warn problem' },
      el('strong', {}, heading),
      el('ul', {}, details.map((d) => el('li', {}, d)))),
    el('button', { class: 'btn primary', type: 'button', onclick: () => openManual(key) },
      fromDb ? '✏️ Enter the label by hand' : '✏️ Fix what I typed'),
    state.slots[key].source === 'off' && food.code
      ? el('a', { class: 'btn link', href: `https://world.openfoodfacts.org/product/${encodeURIComponent(food.code)}`,
        target: '_blank', rel: 'noopener' }, 'Fix this entry on Open Food Facts ↗')
      : null,
    el('button', { class: 'btn link', type: 'button', onclick: () => { state.slots[key] = null; render(); } }, 'Change food'),
  ].filter(Boolean));
}

function renderGraded(slotEl, key, result) {
  if (!result.grade) return renderUngradable(slotEl, key, result);
  const { food } = result;
  const basis = servingBasis(food); // US style: per serving, calories, sodium in mg
  const grade = result.grade || '?';
  const source = state.slots[key].source;

  const bars = el('ul', { class: 'bars', 'aria-label': `Score breakdown, ${basis.label}` },
    result.components.map((c) => {
      const good = c.effect < 0 || ['proteins', 'fiber', 'fruits_vegetables_legumes'].includes(c.id);
      const pct = Math.round((100 * c.points) / (c.max || 1));
      return el('li', { class: c.counted ? '' : 'off', title: c.counted ? '' : "Doesn't count: this food is high in sugar, fat or sodium" },
        el('span', {}, c.label, c.weight > 1 ? ' ×2' : ''),
        el('span', { class: `bar ${good ? 'good' : 'bad'}` }, el('i', { style: `width:${pct}%` })),
        el('span', { class: 'val' }, usAmount(c, basis.amount).text));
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
          food.brand && !food.name.toLowerCase().startsWith(food.brand.toLowerCase()) ? `${food.brand} · ` : '',
          sourceName(state.slots[key])))),
    bars,
    el('p', { class: 'food-meta' }, `Nutrition ${basis.label}. Red bars cost points, green bars earn them.`),
    warnings.length ? el('div', { class: 'warn' }, el('ul', {}, warnings.map((w) => el('li', {}, w)))) : null,
    el('button', {
      class: 'btn link fix-btn', type: 'button',
      onclick: () => openManual(key, source === 'manual' ? state.slots[key].label : labelFromFood(food)),
    }, source === 'manual' ? '✏️ Edit this label' : "✏️ Doesn't match your package? Fix it"),
    el('button', { class: 'btn link', type: 'button', onclick: () => { state.slots[key] = null; render(); } }, 'Change food'),
  ].filter(Boolean));
}

function renderEmpty(slotEl, key) {
  const frag = $('#slot-empty').content.cloneNode(true);
  $('.slot-title', frag).textContent = key === 'a' ? 'Food 1' : 'Food 2';
  const scanBtn = $('.scan-btn', frag);
  if ('BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia) scanBtn.onclick = () => scan(key);
  else scanBtn.remove(); // e.g. iPhone Safari: type the number instead
  const input = $('input[name=q]', frag);
  input.value = state.drafts[key];
  input.oninput = () => { state.drafts[key] = input.value; };
  $('.search-form', frag).onsubmit = (e) => {
    e.preventDefault();
    handleQuery(key, input.value);
  };
  renderSearch(frag, key);
  $('.manual-btn', frag).onclick = () => openManual(key);
  const picker = $('.my-foods', frag);
  const myFoods = store.myFoods;
  if (myFoods.length) {
    picker.hidden = false;
    const select = $('select', picker);
    select.append(...myFoods.map((f, i) => el('option', { value: String(i) }, f.name)));
    select.onchange = () => {
      const label = myFoods[Number(select.value)];
      if (!label) return;
      state.errors[key] = '';
      state.slots[key] = { input: inputFromLabel(label), source: 'manual', label };
      render();
    };
  }
  const err = $('.error', frag);
  if (state.errors[key]) { err.textContent = state.errors[key]; err.hidden = false; }
  slotEl.replaceChildren(frag);
}

// --------------------------------------------------------------- search ----
const SEARCH_TAGS = { mine: 'My foods', sample: 'Built-in', usda: 'USDA' };

function renderSearch(frag, key) {
  const search = state.search[key];
  if (!search) return;
  const status = $('.search-status', frag);
  const list = $('.results', frag);
  if (search.loading) {
    status.hidden = false;
    status.textContent = `Searching for "${search.query}"…`;
  } else if (!search.results.length) {
    status.hidden = false;
    status.textContent = search.error || `No foods found for "${search.query}". Try fewer words, or enter the label by hand.`;
  } else if (search.error) {
    status.hidden = false;
    status.textContent = search.error;
  }
  if (!search.results.length) return;
  list.hidden = false;
  list.append(...search.results.map((r) => el('li', {},
    el('button', { class: 'result', type: 'button', onclick: () => pickResult(key, r) },
      el('strong', {}, r.name),
      el('span', {}, [r.brand, r.serving].filter(Boolean).join(' · '), r.brand || r.serving ? ' · ' : '',
        el('span', { class: 'tag' }, SEARCH_TAGS[r.kind]))))));
}

const matchesWords = (text, query) => {
  const hay = String(text || '').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

let searchToken = 0;
async function handleQuery(key, raw) {
  const query = String(raw || '').trim();
  state.errors[key] = '';
  // Only digits (and spaces/dashes)? It's a barcode.
  if (/^[\d\s-]+$/.test(query) && query.replace(/\D/g, '').length >= 6) {
    state.search[key] = null;
    state.drafts[key] = '';
    return lookup(key, query);
  }
  if (query.length < 2) return;
  const token = ++searchToken;
  // Instant, offline matches first: your saved labels, then the built-in products.
  const local = [
    ...store.myFoods.filter((f) => matchesWords(f.name, query))
      .map((label) => ({ kind: 'mine', name: label.name, label })),
    ...Object.entries(SAMPLE_PRODUCTS).map(([code, s]) => ({ code, food: productFromUsda(s.product) }))
      .filter(({ food }) => matchesWords(`${food.brand} ${food.name}`, query))
      .map(({ code, food }) => ({ kind: 'sample', name: food.name, brand: food.brand, code })),
  ];
  state.search[key] = { query, loading: true, results: local, error: '' };
  render();
  let found = [];
  let error = '';
  try {
    found = (await searchUsda(query, store.usdaKey || DEMO_KEY)).map((r) => ({ kind: 'usda', ...r }));
  } catch (err) {
    error = err.message;
  }
  if (token !== searchToken || state.search[key]?.query !== query) return; // a newer search took over
  const seen = new Set(local.map((r) => `${r.name}|${r.brand || ''}`.toLowerCase()));
  state.search[key] = {
    query, loading: false, error,
    results: [...local, ...found.filter((r) => !seen.has(`${r.name}|${r.brand || ''}`.toLowerCase()))],
  };
  render();
}

async function pickResult(key, result) {
  state.search[key] = null;
  state.drafts[key] = '';
  state.errors[key] = '';
  if (result.kind === 'mine') {
    state.slots[key] = { input: inputFromLabel(result.label), source: 'manual', label: result.label };
    return render();
  }
  if (result.kind === 'sample') return lookup(key, result.code);
  const mine = result.gtinUpc && store.myFoods.find((f) => f.code && bareCode(f.code) === bareCode(result.gtinUpc));
  if (mine) { // you corrected this product before
    state.slots[key] = { input: inputFromLabel(mine), source: 'manual', label: mine };
    return render();
  }
  state.slots[key] = { loading: result.name };
  render();
  try {
    const food = await fetchUsdaFood(result.fdcId, store.usdaKey || DEMO_KEY);
    // The search result's name/brand/barcode fill any gaps in the full record.
    const base = { description: result.name, brandName: result.brand, gtinUpc: result.gtinUpc };
    state.slots[key] = { input: productFromUsda({ ...base, ...food }), source: 'usda' };
  } catch (err) {
    state.slots[key] = null;
    state.errors[key] = err.message;
  }
  render();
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
  // Your own saved label for this barcode wins over every database.
  const mine = store.myFoods.find((f) => f.code && bareCode(f.code) === bareCode(code));
  if (mine) {
    state.slots[key] = { input: inputFromLabel(mine), source: 'manual', label: mine };
    return render();
  }
  const sample = SAMPLE_PRODUCTS[code.replace(/^0+/, '')];
  if (sample) { // bundled: works offline
    state.slots[key] = sample.source === 'usda'
      ? { input: productFromUsda(sample.product), source: 'usda' }
      : { input: productFromOff(sample.product), source: 'off' };
    return render();
  }
  state.slots[key] = { loading: code };
  render();

  // 1. Open Food Facts (worldwide, crowd-edited).
  let offInput = null;
  let offError = null;
  try {
    offInput = productFromOff(await fetchProduct(code));
    if (gradeFood(offInput).grade) {
      state.slots[key] = { input: offInput, source: 'off' };
      return render();
    }
  } catch (err) {
    offError = err;
  }

  // 2. Not there, or its data is missing/broken: try USDA (US brands, from the manufacturers).
  let usdaError = null;
  try {
    const food = await fetchUsda(code, store.usdaKey || DEMO_KEY);
    if (food) {
      const input = productFromUsda(food);
      if (gradeFood(input).grade || !offInput) {
        state.slots[key] = { input, source: 'usda' };
        return render();
      }
    }
  } catch (err) {
    usdaError = err;
  }

  if (offInput) { // show what's wrong with the Open Food Facts entry
    state.slots[key] = { input: offInput, source: 'off' };
  } else {
    state.slots[key] = null;
    const offline = /internet/.test(offError?.message || '') && /internet/.test(usdaError?.message || '');
    if (offline) state.errors[key] = offError.message;
    else if (usdaError instanceof UsdaLimitError) state.errors[key] = `Not in Open Food Facts. ${usdaError.message}`;
    else state.errors[key] = `Barcode ${code} isn't in either food database. Enter the label by hand — it works for any food, and it's saved to My foods.`;
  }
  render();
}

let manualKey = 'a';
function openManual(key, prefill) {
  manualKey = key;
  const form = $('#manual-form');
  form.reset();
  for (const hidden of ['code', 'servingText']) form.elements[hidden].value = '';
  const last = prefill || state.slots[key]?.label; // correction, or re-open with what the user typed
  $('#manual-fix-hint').hidden = !(last && last.code);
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
      const input = inputFromLabel(data);
      state.errors[manualKey] = '';
      state.slots[manualKey] = { input, source: 'manual', label: data };
      if (gradeFood(input).grade) saveMyFood(data); // only keep labels that make sense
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

function renderSettings() {
  const key = store.usdaKey;
  $('#usda-status').textContent = key
    ? `Using your own key (…${key.slice(-4)}).`
    : 'Using the shared demo key: only a few US lookups per hour per network.';
  const n = store.myFoods.length;
  $('#my-foods-status').textContent = n ? `${n} saved food${n === 1 ? '' : 's'}: ${store.myFoods.map((f) => f.name).join(', ')}` : 'No saved foods yet.';
  $('#clear-my-foods').hidden = n === 0;
}

function setupSettings() {
  const dialog = $('#settings');
  const form = $('#settings-form');
  $('#settings-open').onclick = () => {
    form.elements.usdaKey.value = '';
    renderSettings();
    dialog.showModal();
  };
  $('#signup-link').href = KEY_SIGNUP_URL;
  $('#clear-key').onclick = () => { store.usdaKey = ''; renderSettings(); };
  $('#clear-my-foods').onclick = () => { store.myFoods = []; renderSettings(); render(); };
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'save') return;
    const key = form.elements.usdaKey.value.trim();
    if (key) store.usdaKey = key; // no re-render: it would wipe a barcode being typed
  });
}

setupManual();
setupSettings();
setupSamples();
render();
