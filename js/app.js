import { GOALS, gradeFood, compareFoods } from './grader.js';
import { SAMPLE_PAIRS } from './samples.js';
import { KEY_SIGNUP_URL } from './usda.js';
import { servingBasis, usAmount } from './units.js';
import { $, el, toast } from './dom.js';
import { store, saveMyFood } from './storage.js';
import { isBarcode, foodFromBarcode, localMatches, searchOnline, foodFromResult, inputFromLabel, SEARCH_TAGS } from './foods.js';
import { makeEntry, makeListItem, dayKey, pruneLog } from './tracker.js';
import { initPicker, openPicker } from './picker.js';
import { renderToday, recentFoods, logEntry } from './views/today.js';
import { setupEntryInfo } from './views/entry-info.js';
import { renderList, addListItem } from './views/list.js';
import { setupAccount } from './account-ui.js';
import { resolveGoal, sanitizeGoals, newGoal, dailyTargets, weightLabel, MAX_CUSTOM_GOALS } from './goals.js';
import { setupGoalEditor, openGoalEditor } from './goal-editor.js';

const VIEWS = ['compare', 'today', 'list'];
const viewFromHash = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'compare');

const state = {
  view: viewFromHash(),
  goal: localStorage.getItem('foodgrader-goal') || 'general', // a built-in key or a custom goal's id
  slots: { a: null, b: null }, // each: { input, source, label? } | { loading } | null
  errors: { a: '', b: '' },
  // Name search per slot: { query, loading, results: [...], error }; drafts keep half-typed text.
  search: { a: null, b: null },
  drafts: { a: '', b: '' },
};

/** The goal in use, as an object (custom goals come from this device or the account). */
const customGoals = () => sanitizeGoals(store.goals);
const activeGoal = () => resolveGoal(state.goal, customGoals());
const setGoal = (id) => { state.goal = id; localStorage.setItem('foodgrader-goal', id); render(); };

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

// ------------------------------------------------- Today / List actions ----
function addToToday(picked, servings = 1, day = dayKey()) {
  const entry = makeEntry(picked, servings);
  logEntry(day, entry);
  render();
  const where = day === dayKey() ? 'today' : 'that day';
  toast(`Added ${picked.input.name} to ${where}`, {
    label: 'Undo',
    run: () => {
      const log = store.log;
      log[day] = (log[day] || []).filter((e) => e.id !== entry.id);
      if (!log[day].length) delete log[day];
      store.log = log;
      render();
    },
  });
}

function addToList(pickedOrText, qty = 1) {
  const before = store.list;
  addListItem(makeListItem(pickedOrText, qty));
  render();
  const name = typeof pickedOrText === 'string' ? pickedOrText : pickedOrText.input.name;
  toast(`Added ${name} to your shopping list`, { label: 'Undo', run: () => { store.list = before; render(); } });
}

const todayCtx = () => ({
  goal: activeGoal(),
  targets: dailyTargets(activeGoal(), store.calorieTarget),
  rerender: render,
  toast,
  addFood: (day) => openPicker({
    title: 'Add to your day', amount: 'servings', recent: recentFoods(),
    onDone: (picked, servings) => addToToday(picked, servings, day),
  }),
  restore: (day, entry) => { logEntry(day, entry); render(); },
});

const listCtx = () => ({
  goal: activeGoal(),
  rerender: render,
  toast,
  addItem: () => openPicker({
    title: 'Add to your list', amount: 'qty', allowPlain: true, recent: recentFoods(),
    onDone: (pickedOrText, qty) => addToList(pickedOrText, qty),
  }),
});

// ----------------------------------------------------------------- tabs ----
function renderTabs() {
  for (const view of VIEWS) {
    const tab = $(`#tab-${view}`);
    tab.setAttribute('aria-selected', String(view === state.view));
    tab.tabIndex = view === state.view ? 0 : -1;
    $(`#view-${view}`).hidden = view !== state.view;
  }
  const today = (store.log[dayKey()] || []).length;
  const open = store.list.filter((x) => !x.done).length;
  $('#tab-today').dataset.count = today ? String(today) : '';
  $('#tab-list').dataset.count = open ? String(open) : '';
}

function setupTabs() {
  for (const view of VIEWS) {
    $(`#tab-${view}`).onclick = () => { history.replaceState(null, '', `#${view}`); state.view = view; render(); };
  }
  $('.tabs').addEventListener('keydown', (e) => { // arrow keys move between tabs
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = VIEWS.indexOf(state.view) + (e.key === 'ArrowRight' ? 1 : -1);
    const next = VIEWS[(i + VIEWS.length) % VIEWS.length];
    $(`#tab-${next}`).click();
    $(`#tab-${next}`).focus();
  });
  window.addEventListener('hashchange', () => { state.view = viewFromHash(); render(); });
}

// ---------------------------------------------------------------- goals ----
function renderGoals() {
  const goal = activeGoal();
  const customs = customGoals();
  const chip = (id, label, extra = '') => el('button', {
    class: `chip ${extra}`, type: 'button', role: 'radio', 'aria-checked': String(id === goal.id), 'data-goal': id,
    onclick: () => setGoal(id),
  }, label);
  $('#goals').replaceChildren(
    ...Object.entries(GOALS).map(([key, g]) => chip(key, g.label)),
    ...customs.map((g) => chip(g.id, `⭐ ${g.name}`, 'custom')),
    customs.length < MAX_CUSTOM_GOALS
      ? el('button', { class: 'chip add-goal', type: 'button', onclick: () => editGoal(newGoal(goal.custom ? 'general' : goal.id), true) }, '＋ New goal')
      : null,
  );
  $('#goal-note').textContent = goal.note;
  const edit = $('#goal-edit');
  edit.textContent = goal.custom ? '✏️ Edit' : goal.id === 'general' ? '' : '✏️ Customize';
  edit.hidden = !edit.textContent;
  edit.onclick = () => (goal.custom ? editGoal(customs.find((g) => g.id === goal.id), false) : editGoal(newGoal(goal.id), true));
}

function editGoal(goal, isNew) {
  openGoalEditor({
    goal, isNew, calorieTarget: store.calorieTarget,
    onSave: (saved) => {
      const list = customGoals();
      const i = list.findIndex((g) => g.id === saved.id);
      if (i >= 0) list[i] = saved;
      else list.push(saved);
      store.goals = list;
      setGoal(saved.id);
      toast(isNew ? `Goal “${saved.name}” created and switched on` : `Goal “${saved.name}” saved`);
    },
    onDelete: (id) => {
      const before = store.goals;
      store.goals = customGoals().filter((g) => g.id !== id);
      setGoal('general');
      toast('Goal deleted', { label: 'Undo', run: () => { store.goals = before; setGoal(id); } });
    },
  });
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
  const slot = state.slots[key];
  const { source } = slot;

  const bars = el('ul', { class: 'bars', 'aria-label': `Score breakdown, ${basis.label}` },
    result.components.map((c) => {
      const good = c.effect < 0 || ['proteins', 'fiber', 'fruits_vegetables_legumes'].includes(c.id);
      const pct = Math.round((100 * c.points) / (c.max || 1));
      return el('li', { class: c.counted ? '' : 'off', title: c.counted ? '' : "Doesn't count: this food is high in sugar, fat or sodium" },
        el('span', {}, c.label, c.weight !== 1 ? ` ${weightLabel(c.weight)}` : ''),
        el('span', { class: `bar ${good ? 'good' : 'bad'}` }, el('i', { style: `width:${pct}%` })),
        el('span', { class: 'val' }, usAmount(c, basis.amount).text));
    }));

  const warnings = [...result.warnings];
  if (food.preparation === 'prepared') warnings.push('Graded as prepared (e.g. powder mixed with milk or water).');
  const picked = { input: slot.input, source, label: slot.label };

  slotEl.replaceChildren(...[
    el('h2', { class: 'slot-title' }, key === 'a' ? 'Food 1' : 'Food 2'),
    el('div', { class: 'food-head' },
      el('div', { class: `grade ${result.grade}`, role: 'img', 'aria-label': `Grade ${result.grade}` }, result.grade),
      el('div', {},
        el('p', { class: 'food-name' }, food.name),
        el('p', { class: 'food-meta' },
          food.brand && !food.name.toLowerCase().startsWith(food.brand.toLowerCase()) ? `${food.brand} · ` : '',
          sourceName(slot)))),
    bars,
    el('p', { class: 'food-meta' }, `Nutrition ${basis.label}. Red bars cost points, green bars earn them.`),
    warnings.length ? el('div', { class: 'warn' }, el('ul', {}, warnings.map((w) => el('li', {}, w)))) : null,
    el('div', { class: 'card-actions' },
      el('button', { class: 'btn small-btn add-today', type: 'button', onclick: () => addToToday(picked) }, '+ Today'),
      el('button', { class: 'btn small-btn add-list', type: 'button', onclick: () => addToList(picked) }, '+ List')),
    el('button', {
      class: 'btn link fix-btn', type: 'button',
      onclick: () => openManual(key, source === 'manual' ? slot.label : labelFromFood(food)),
    }, source === 'manual' ? '✏️ Edit this label' : "✏️ Doesn't match your package? Fix it"),
    el('button', { class: 'btn link', type: 'button', onclick: () => { state.slots[key] = null; render(); } }, 'Change food'),
  ].filter(Boolean));
}

function renderEmpty(slotEl, key) {
  const frag = $('#slot-empty').content.cloneNode(true);
  $('.slot-title', frag).textContent = key === 'a' ? 'Food 1' : 'Food 2';
  const scanBtn = $('.scan-btn', frag);
  if ('BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia) {
    scanBtn.onclick = () => scan((code) => lookup(key, code), (msg) => { state.errors[key] = msg; render(); });
  } else scanBtn.remove(); // e.g. iPhone Safari: type the number instead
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

let searchToken = 0;
async function handleQuery(key, raw) {
  const query = String(raw || '').trim();
  state.errors[key] = '';
  if (isBarcode(query)) {
    state.search[key] = null;
    state.drafts[key] = '';
    return lookup(key, query);
  }
  if (query.length < 2) return;
  const token = ++searchToken;
  // Instant, offline matches first: your saved labels, then the built-in products.
  const local = localMatches(query);
  state.search[key] = { query, loading: true, results: local, error: '' };
  render();
  const { results, error } = await searchOnline(query, local);
  if (token !== searchToken || state.search[key]?.query !== query) return; // a newer search took over
  state.search[key] = { query, loading: false, error, results: [...local, ...results] };
  render();
}

async function pickResult(key, result) {
  state.search[key] = null;
  state.drafts[key] = '';
  state.errors[key] = '';
  state.slots[key] = { loading: result.name };
  render();
  try {
    state.slots[key] = await foodFromResult(result);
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
  const goal = activeGoal().label.toLowerCase();
  const decided = cmp.winner === 'a' || cmp.winner === 'b';
  const loser = cmp.winner === 'a' ? 'b' : 'a';
  const why = decided ? cmp.reasons.filter((r) => r.favors === cmp.winner) : cmp.reasons;
  const tradeOffs = decided ? cmp.reasons.filter((r) => r.favors === loser) : [];
  const winnerSlot = decided ? state.slots[cmp.winner] : null;
  box.replaceChildren(...[
    el('h2', {}, headline),
    decided ? el('p', {}, `For your goal (${goal}) it gets ${cmp[cmp.winner].grade}, vs ${cmp[loser].grade}. Why:`) : null,
    why.length ? el('ul', { class: 'why' }, why.slice(0, 3).map((r) => el('li', {}, r.text))) : null,
    tradeOffs.length ? el('p', { class: 'note' }, 'Trade-offs:') : null,
    tradeOffs.length ? el('ul', { class: 'tradeoffs' }, tradeOffs.slice(0, 2).map((r) => el('li', {}, r.text))) : null,
    ...cmp.notes.map((n) => el('p', { class: 'note' }, n)),
    winnerSlot ? el('button', {
      class: 'btn primary verdict-add', type: 'button',
      onclick: () => addToList({ input: winnerSlot.input, source: winnerSlot.source, label: winnerSlot.label }),
    }, `🛒 Add ${name(cmp.winner)} to my shopping list`) : null,
  ].filter(Boolean));
}

// --------------------------------------------------------------- render ----
function render() {
  renderTabs();
  renderGoals();
  if (state.view === 'today') return renderToday($('#view-today'), todayCtx());
  if (state.view === 'list') return renderList($('#view-list'), listCtx());
  const results = {};
  for (const k of ['a', 'b']) {
    const s = state.slots[k];
    if (s && s.input) results[k] = gradeFood(s.input, activeGoal());
  }
  let cmp = null;
  if (results.a && results.b) cmp = compareFoods(state.slots.a.input, state.slots.b.input, activeGoal());
  for (const k of ['a', 'b']) renderSlot(k, results[k], cmp && cmp.winner === k);
  renderVerdict(cmp);
}

// -------------------------------------------------------------- actions ----
async function lookup(key, barcode) {
  state.errors[key] = '';
  state.slots[key] = { loading: String(barcode).replace(/\D/g, '') };
  render();
  try {
    state.slots[key] = await foodFromBarcode(barcode);
  } catch (err) {
    state.slots[key] = null;
    state.errors[key] = err.message;
  }
  render();
}

// The label form serves a Compare slot ('a' / 'b') or a callback (the Add-a-food picker).
let manualTarget = 'a';
function openManual(target, prefill) {
  manualTarget = target;
  const form = $('#manual-form');
  form.reset();
  for (const hidden of ['code', 'servingText']) form.elements[hidden].value = '';
  const last = prefill || (typeof target === 'string' ? state.slots[target]?.label : null);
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
    const target = manualTarget;
    try {
      const input = inputFromLabel(data);
      if (gradeFood(input).grade) saveMyFood(data); // only keep labels that make sense
      if (typeof target === 'function') return target({ input, source: 'manual', label: data });
      state.errors[target] = '';
      state.slots[target] = { input, source: 'manual', label: data };
    } catch (err) {
      if (typeof target === 'function') return toast(err.message);
      state.errors[target] = err.message;
    }
    render();
  });
}

async function scan(onCode, onError) {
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
    return onError('Camera not available. Type the barcode number instead.');
  }
  dialog.showModal();
  video.srcObject = stream;
  await video.play();
  const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
  while (!stopped) {
    try {
      const codes = await detector.detect(video);
      if (codes.length) { stop(); return onCode(codes[0].rawValue); }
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

// ------------------------------------------------------------- settings ----
function renderSettings() {
  const key = store.usdaKey;
  $('#usda-status').textContent = key
    ? `Using your own key (…${key.slice(-4)}).`
    : 'Using the shared demo key: only a few US lookups per hour per network.';
  const n = store.myFoods.length;
  $('#my-foods-status').textContent = n ? `${n} saved food${n === 1 ? '' : 's'}: ${store.myFoods.map((f) => f.name).join(', ')}` : 'No saved foods yet.';
  $('#clear-my-foods').hidden = n === 0;
  const days = Object.keys(store.log).length;
  $('#log-status').textContent = days ? `${days} day${days === 1 ? '' : 's'} logged, kept for 90 days.` : 'Nothing logged yet.';
  $('#clear-log').hidden = days === 0;
}

function setupSettings() {
  const dialog = $('#settings');
  const form = $('#settings-form');
  $('#settings-open').onclick = () => {
    form.elements.usdaKey.value = '';
    form.elements.calorieTarget.value = String(store.calorieTarget);
    renderSettings();
    dialog.showModal();
  };
  $('#signup-link').href = KEY_SIGNUP_URL;
  $('#clear-key').onclick = () => { store.usdaKey = ''; renderSettings(); };
  $('#clear-my-foods').onclick = () => { store.myFoods = []; renderSettings(); render(); };
  $('#clear-log').onclick = () => {
    if (!window.confirm('Delete every day in your food log? This can’t be undone.')) return;
    store.log = {};
    renderSettings();
    render();
  };
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'save') return;
    const key = form.elements.usdaKey.value.trim();
    if (key) store.usdaKey = key;
    const target = Number(form.elements.calorieTarget.value);
    if (target >= 500 && target <= 10000 && target !== store.calorieTarget) {
      store.calorieTarget = target;
      if (state.view === 'today') render(); // the Compare view keeps any half-typed search
    }
  });
}

store.log = pruneLog(store.log); // keep 90 days
initPicker({ openManual, scan, goal: () => activeGoal() });
setupGoalEditor();
setupEntryInfo();
setupTabs();
setupManual();
setupSettings();
setupSamples();
render();
setupAccount(() => render()); // turns on sign-in when js/firebase-config.js has a config
