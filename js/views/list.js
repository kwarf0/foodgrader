// Shopping list: graded foods and plain items, checked off in the store.

import { el } from '../dom.js';
import { gradeFood } from '../grader.js';
import { store } from '../storage.js';
import { listSummary, listAsText } from '../tracker.js';

const chip = (grade, big) => el('span', { class: `${big ? 'grade' : 'mini-grade'} ${grade || 'none'}`, role: 'img', 'aria-label': grade ? `Grade ${grade}` : 'No grade' }, grade || '?');

function update(id, change) {
  const items = store.list;
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const old = items[i];
  if (change === null) items.splice(i, 1);
  else items[i] = { ...old, ...change };
  store.list = items;
  return old;
}

/** Add a graded item, or bump the quantity if the same food is already on the list. */
export function addListItem(item) {
  const items = store.list;
  const same = items.find((x) => !x.done && x.name.toLowerCase() === item.name.toLowerCase());
  if (same) same.qty = Math.min(99, same.qty + item.qty);
  else items.push(item);
  store.list = items;
}

/**
 * ctx: { goal, rerender, addItem(), toast(message, action) }
 */
export function renderList(root, ctx) {
  const items = store.list;
  const summary = listSummary(items, ctx.goal);
  // Unchecked first (in the order added), checked items sink to the bottom.
  const ordered = [...items.filter((x) => !x.done), ...items.filter((x) => x.done)];

  const head = el('section', { class: 'card list-summary', 'aria-label': 'List summary' },
    chip(summary.letter, true),
    el('div', {},
      el('p', { class: 'gpa-title' }, 'List grade'),
      el('p', { class: 'gpa-num' }, summary.gpa == null ? '—' : summary.gpa.toFixed(1)),
      el('p', { class: 'food-meta' }, summary.count
        ? `${summary.count} item${summary.count === 1 ? '' : 's'} · ${summary.done} in the cart`
        : 'Your list is empty')));

  const list = ordered.length
    ? el('ul', { class: 'shop' }, ordered.map((item) => {
      const { grade } = item.input ? gradeFood(item.input, ctx.goal) : { grade: undefined };
      const check = el('input', {
        type: 'checkbox', checked: item.done, 'aria-label': `${item.name}${item.done ? ', in the cart' : ''}`,
        onchange: () => { update(item.id, { done: !item.done }); ctx.rerender(); },
      });
      const qty = (n) => { update(item.id, { qty: Math.max(1, Math.min(99, n)) }); ctx.rerender(); };
      return el('li', { class: `shop-item ${item.done ? 'done' : ''}` },
        el('label', { class: 'shop-check' }, check,
          item.input ? chip(grade) : el('span', { class: 'mini-grade plain', 'aria-hidden': 'true' }, '•'),
          el('span', { class: 'entry-text' },
            el('span', { class: 'entry-name' }, item.name),
            el('span', { class: 'food-meta' }, item.input
              ? [item.brand, item.servingLabel ? `serving: ${item.servingLabel}` : null].filter(Boolean).join(' · ')
              : 'Plain item, no grade'))),
        el('div', { class: 'row-controls' },
        el('div', { class: 'stepper small' },
          el('button', { class: 'btn', type: 'button', 'aria-label': `Fewer ${item.name}`, onclick: () => qty(item.qty - 1), disabled: item.qty <= 1 }, '−'),
          el('output', {}, String(item.qty)),
          el('button', { class: 'btn', type: 'button', 'aria-label': `More ${item.name}`, onclick: () => qty(item.qty + 1) }, '+')),
        el('button', {
          class: 'btn icon remove', type: 'button', 'aria-label': `Remove ${item.name}`,
          onclick: () => {
            const removed = update(item.id, null);
            ctx.rerender();
            ctx.toast(`Removed ${item.name}`, { label: 'Undo', run: () => { store.list = [...store.list, removed]; ctx.rerender(); } });
          },
        }, '✕')));
    }))
    : el('p', { class: 'empty' }, 'Add foods to see how healthy your shopping is. Tip: on Compare, tap “+ List” under the better pick.');

  const share = async () => {
    const text = listAsText(store.list, ctx.goal);
    try {
      if (navigator.share) await navigator.share({ title: 'Shopping list', text });
      else {
        await navigator.clipboard.writeText(text);
        ctx.toast('List copied — paste it anywhere.');
      }
    } catch (err) {
      if (err?.name !== 'AbortError') ctx.toast('Could not share the list on this device.');
    }
  };

  root.replaceChildren(
    el('h2', { class: 'view-title' }, 'Shopping list'),
    head,
    el('button', { class: 'btn primary wide-btn', type: 'button', onclick: () => ctx.addItem() }, '+ Add item'),
    list,
    items.length ? el('div', { class: 'list-actions' },
      summary.done ? el('button', {
        class: 'btn', type: 'button',
        onclick: () => {
          const before = store.list;
          store.list = before.filter((x) => !x.done);
          ctx.rerender();
          ctx.toast(`Cleared ${summary.done} item${summary.done === 1 ? '' : 's'}`, { label: 'Undo', run: () => { store.list = before; ctx.rerender(); } });
        },
      }, '🧹 Clear checked') : null,
      el('button', { class: 'btn', type: 'button', onclick: share }, '📤 Share list')) : null,
    el('p', { class: 'fine-print' }, 'List grade: each food’s grade (A = 4 … F = 0), averaged by how many you’re buying. Plain items aren’t graded.'),
  );
}
