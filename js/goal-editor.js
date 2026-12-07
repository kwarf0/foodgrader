// The "Custom goal" editor: name, how much each nutrient counts, daily targets, with a live preview.

import { $, el } from './dom.js';
import { gradeFood } from './grader.js';
import { productFromUsda } from './usda.js';
import { SAMPLE_PRODUCTS } from './samples.js';
import { WEIGHT_STEPS, WEIGHT_FIELDS, TARGET_FIELDS, weightLabel, sanitizeGoal, describeGoal, dailyTargets } from './goals.js';

let draft = null;
let options = null; // { isNew, onSave(goal), onDelete(id), calorieTarget }

const PREVIEW = Object.values(SAMPLE_PRODUCTS).map((s) => productFromUsda(s.product));
const WEIGHT_HELP = { 0.5: 'counts less', 1: 'normal', 1.5: 'counts more', 2: 'counts double', 3: 'counts triple' };

export function setupGoalEditor() {
  const dialog = $('#goal-editor');
  $('#goal-editor-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { draft = null; options = null; });
}

/** opts: { goal, isNew, onSave(goal), onDelete(id), calorieTarget } */
export function openGoalEditor(opts) {
  options = opts;
  draft = structuredClone(opts.goal);
  $('#goal-editor-title').textContent = opts.isNew ? 'New goal' : 'Edit goal';
  draw();
  $('#goal-editor').showModal();
  $('#goal-editor input[name=goal-name]')?.select();
}

function drawPreview(box) {
  const goal = sanitizeGoal(draft);
  box.replaceChildren(
    el('p', { class: 'goal-summary' }, describeGoal(goal)),
    el('ul', { class: 'goal-preview', 'aria-label': 'How foods grade with this goal' }, PREVIEW.map((food) => {
      const before = gradeFood(food).grade;
      const after = gradeFood(food, goal).grade;
      return el('li', {},
        el('span', { class: 'preview-name' }, food.name),
        el('span', { class: `mini-grade ${before}`, 'aria-label': `General health: ${before}` }, before),
        el('span', { class: 'arrow', 'aria-hidden': 'true' }, '→'),
        el('span', { class: `mini-grade ${after} ${after !== before ? 'changed' : ''}`, 'aria-label': `This goal: ${after}` }, after));
    })),
  );
}

function draw() {
  const body = $('#goal-editor-body');
  const preview = el('div', { class: 'goal-preview-box' });
  const update = () => drawPreview(preview);

  const name = el('input', { name: 'goal-name', maxlength: '40', required: true, placeholder: 'e.g. Gym days', autocomplete: 'off' });
  name.value = draft.name;
  name.oninput = () => { draft.name = name.value; update(); };

  const weights = el('div', { class: 'weights' }, WEIGHT_FIELDS.map((f) => {
    const current = draft.weights?.[f.id] ?? 1;
    const out = el('output', { class: 'weight-out' }, weightLabel(current));
    const help = el('span', { class: 'weight-help' }, WEIGHT_HELP[current]);
    const range = el('input', {
      type: 'range', min: '0', max: String(WEIGHT_STEPS.length - 1), step: '1', name: `w-${f.id}`,
      value: String(WEIGHT_STEPS.indexOf(current)), 'aria-label': `How much ${f.label.toLowerCase()} counts`,
      'aria-valuetext': `${weightLabel(current)}, ${WEIGHT_HELP[current]}`,
    });
    range.oninput = () => {
      const w = WEIGHT_STEPS[Number(range.value)];
      draft.weights = { ...draft.weights, [f.id]: w };
      out.textContent = weightLabel(w);
      help.textContent = WEIGHT_HELP[w];
      range.setAttribute('aria-valuetext', `${weightLabel(w)}, ${WEIGHT_HELP[w]}`);
      update();
    };
    return el('label', { class: `weight-row ${f.kind}` },
      el('span', { class: 'weight-name' }, f.label, el('small', {}, f.kind === 'bad' ? 'costs points' : 'earns points')),
      range, out, help);
  }));

  const always = el('input', { type: 'checkbox', name: 'always-protein', checked: draft.alwaysCountProtein });
  always.onchange = () => { draft.alwaysCountProtein = always.checked; update(); };
  const gain = el('input', { type: 'checkbox', name: 'gain', checked: draft.gain });
  gain.onchange = () => { draft.gain = gain.checked; update(); };

  const defaults = dailyTargets({ targets: {} }, options.calorieTarget);
  const targets = el('div', { class: 'targets' }, TARGET_FIELDS.map((f) => {
    const input = el('input', {
      type: 'number', name: `t-${f.id}`, min: String(f.min), max: String(f.max), step: String(f.step), inputmode: 'numeric',
      placeholder: defaults[f.id].toLocaleString('en-US'),
    });
    input.value = draft.targets?.[f.id] ?? '';
    input.oninput = () => {
      const targetsNow = { ...draft.targets };
      if (input.value === '') delete targetsNow[f.id];
      else targetsNow[f.id] = Number(input.value);
      draft.targets = targetsNow;
      update();
    };
    return el('label', {}, `${f.label} (${f.unit})${f.kind === 'limit' ? ' limit' : f.kind === 'goal' ? ' goal' : ''}`, input);
  }));

  const form = el('form', {
    class: 'goal-form',
    onsubmit: (e) => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const goal = sanitizeGoal({ ...draft, name: draft.name.trim() });
      const { onSave } = options;
      $('#goal-editor').close();
      onSave(goal);
    },
  },
  el('label', { class: 'wide' }, 'Name', name),
  el('h3', {}, 'How much each one counts'),
  el('p', { class: 'hint' }, 'Slide right to make a nutrient matter more in the grade, left to make it matter less.'),
  weights,
  el('label', { class: 'check' }, always, 'Protein always counts, even in foods high in sugar, fat or sodium'),
  el('label', { class: 'check' }, gain, 'I’m gaining weight: my calorie target is a goal to reach, not a limit'),
  el('h3', {}, 'Preview'),
  preview,
  el('h3', {}, 'My daily targets'),
  el('p', { class: 'hint' }, 'Used on the Today tab while this goal is on. Leave a box empty for the standard value shown.'),
  targets,
  el('div', { class: 'actions' },
    options.isNew ? null : el('button', {
      class: 'btn danger-btn', type: 'button',
      onclick: () => {
        if (!window.confirm(`Delete the goal “${draft.name}”?`)) return;
        const { onDelete } = options;
        const { id } = draft;
        $('#goal-editor').close();
        onDelete(id);
      },
    }, 'Delete'),
    el('span', { class: 'spacer' }),
    el('button', { class: 'btn', type: 'button', onclick: () => $('#goal-editor').close() }, 'Cancel'),
    el('button', { class: 'btn primary', type: 'submit' }, 'Save goal')));

  body.replaceChildren(form);
  update();
}
