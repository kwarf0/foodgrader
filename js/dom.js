// Tiny DOM helpers shared by every screen.

export const $ = (sel, root = document) => root.querySelector(sel);

/** Build an element. Text always goes through text nodes (never innerHTML), so data can't inject markup. */
export function el(tag, attrs = {}, ...children) {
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

/** A small message at the bottom of the screen, with an optional action (e.g. Undo). */
let toastTimer;
export function toast(message, action) {
  const box = $('#toast');
  const parts = [el('span', {}, message)];
  if (action) parts.push(el('button', { class: 'btn link', type: 'button', onclick: () => { box.hidden = true; action.run(); } }, action.label));
  box.replaceChildren(...parts); // (replaceChildren would print a null as the text "null")
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 5000);
}
