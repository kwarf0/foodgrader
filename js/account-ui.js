// The account button in the header and the sign-in / account dialog.

import { $, el, toast } from './dom.js';
import { store, hasGuestData, guestData } from './storage.js';
import {
  accountsEnabled, initAccount, currentUser, syncStatus, hasUnsavedChanges,
  signInWithGoogle, signInWithEmail, createAccount, resetPassword, signOutUser, deleteAccount,
  refusedFields, retryRefused,
} from './account.js';
import { friendlyAuthError } from './sync-merge.js';

let rerender = () => {};
let busy = false;
let message = { text: '', kind: '' }; // shown in the dialog: kind '' | 'error' | 'ok'
const typed = { email: '', password: '' }; // what's in the form survives redraws (e.g. after an error)

const STATUS_TEXT = {
  idle: '',
  syncing: 'Saving…',
  saved: 'Saved to your account',
  offline: 'Offline: saved on this device, will sync',
  error: 'Not saved',
};

export async function setupAccount(onChange) {
  rerender = onChange;
  if (!accountsEnabled()) return; // no Firebase config: guest-only, as before
  const dialog = $('#account');
  $('#account-btn').hidden = false;
  $('#account-btn').onclick = () => { message = { text: '', kind: '' }; drawDialog(); dialog.showModal(); };
  $('#account-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { typed.password = ''; }); // never keep a password around
  drawButton();
  await initAccount({
    onUser: () => { drawButton(); if (dialog.open) drawDialog(); },
    onData: () => rerender(),
    onStatus: () => { drawButton(); if (dialog.open) drawDialog(); },
    onMoved: (text) => toast(text),
  });
}

function initial(user) {
  const name = user.displayName || user.email || '?';
  return name.trim()[0].toUpperCase();
}

function drawButton() {
  const btn = $('#account-btn');
  const user = currentUser();
  const status = syncStatus();
  if (!user) {
    btn.replaceChildren('Sign in');
    btn.className = 'account-btn';
    btn.setAttribute('aria-label', 'Sign in to save your data to an account');
    return;
  }
  const icon = { syncing: '⏳', offline: '📴', error: '⚠️', saved: '✓' }[status.state] || '';
  btn.className = `account-btn signed-in ${status.state}`;
  btn.replaceChildren(el('span', { class: 'avatar', 'aria-hidden': 'true' }, initial(user)), el('span', { class: 'sync-icon' }, icon));
  btn.setAttribute('aria-label', `Account: ${user.email || user.displayName}. ${STATUS_TEXT[status.state] || ''}`);
}

async function run(action, { ok } = {}) {
  if (busy) return;
  busy = true;
  message = { text: '', kind: '' };
  drawDialog();
  try {
    await action();
    if (ok) message = { text: ok, kind: 'ok' };
  } catch (err) {
    message = { text: friendlyAuthError(err), kind: 'error' };
  } finally {
    busy = false;
    drawDialog();
  }
}

function drawDialog() {
  const body = $('#account-body');
  const user = currentUser();
  const note = message.text ? el('p', { class: message.kind === 'error' ? 'error' : 'ok-note', role: message.kind === 'error' ? 'alert' : 'status' }, message.text) : null;
  if (user) return drawSignedIn(body, user, note);

  const guest = guestData();
  const email = el('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, placeholder: 'you@school.edu' });
  const password = el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true, minlength: '6' });
  email.value = typed.email;
  password.value = typed.password;
  email.oninput = () => { typed.email = email.value; };
  password.oninput = () => { typed.password = password.value; };
  const form = el('form', { class: 'account-form', onsubmit: (e) => { e.preventDefault(); run(() => signInWithEmail(email.value, password.value)); } },
    el('label', {}, 'Email', email),
    el('label', {}, 'Password', password),
    el('div', { class: 'account-actions' },
      el('button', { class: 'btn primary', type: 'submit', disabled: busy }, 'Sign in'),
      el('button', {
        class: 'btn', type: 'button', disabled: busy,
        onclick: () => {
          if (!form.reportValidity()) return;
          password.autocomplete = 'new-password';
          run(() => createAccount(email.value, password.value));
        },
      }, 'Create account')),
    el('button', {
      class: 'btn link', type: 'button', disabled: busy,
      onclick: () => {
        if (!email.reportValidity()) return;
        run(() => resetPassword(email.value), { ok: `If ${email.value.trim()} has an account, a reset link is on its way. Check your inbox.` });
      },
    }, 'Forgot password?'));

  body.replaceChildren(...[
    el('p', { class: 'hint' }, 'Sign in to keep your food log, shopping list and saved labels in your account, and use them on any device. Without an account, they stay on this device only.'),
    hasGuestData(guest) ? el('p', { class: 'hint move-note' }, 'What you’ve already saved on this device will move into your account.') : null,
    el('button', { class: 'btn google-btn', type: 'button', disabled: busy, onclick: () => run(() => signInWithGoogle()) },
      el('span', { class: 'g', 'aria-hidden': 'true' }, 'G'), 'Continue with Google'),
    el('p', { class: 'or' }, 'or use your email'),
    form,
    note,
    el('p', { class: 'fine-print' }, 'Your data is stored in Google Firebase and only you can read it. FoodGrader is a class project: don’t use it for medical records.'),
  ].filter(Boolean));
}

function drawSignedIn(body, user, note) {
  typed.password = '';
  const status = syncStatus();
  const days = Object.keys(store.log).length;
  const signOut = () => {
    if (hasUnsavedChanges() && !window.confirm('Some changes haven’t reached your account yet. Sign out anyway and lose them?')) return;
    run(() => signOutUser());
  };
  body.replaceChildren(...[
    el('div', { class: 'who' },
      el('span', { class: 'avatar big', 'aria-hidden': 'true' }, initial(user)),
      el('div', {},
        el('p', { class: 'food-name' }, user.displayName || user.email),
        user.displayName && user.email ? el('p', { class: 'food-meta' }, user.email) : null)),
    el('p', { class: `sync-line ${status.state}` }, status.state === 'error' ? `⚠️ ${status.message}` : STATUS_TEXT[status.state] || 'Connecting…'),
    refusedFields().length ? el('button', { class: 'btn retry-btn', type: 'button', onclick: () => retryRefused() }, '↻ Try again') : null,
    el('p', { class: 'hint' }, `In your account: ${days} day${days === 1 ? '' : 's'} of food log, ${store.list.length} list item${store.list.length === 1 ? '' : 's'}, ${store.myFoods.length} saved label${store.myFoods.length === 1 ? '' : 's'}.`),
    el('button', { class: 'btn primary', type: 'button', disabled: busy, onclick: signOut }, 'Sign out'),
    note,
    el('details', { class: 'danger' },
      el('summary', {}, 'Delete my account'),
      el('p', { class: 'hint' }, 'This permanently deletes your account and everything in it: food log, shopping list and saved labels.'),
      el('button', {
        class: 'btn danger-btn', type: 'button', disabled: busy,
        onclick: () => {
          if (!window.confirm('Delete your FoodGrader account and all its data? This can’t be undone.')) return;
          run(async () => { await deleteAccount(); toast('Your account and its data were deleted.'); $('#account').close(); });
        },
      }, 'Delete my account and data')),
    el('p', { class: 'fine-print' }, 'Signing out removes your data from this device; it stays in your account.'),
  ].filter(Boolean));
}
