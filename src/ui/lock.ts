import { unlockWith } from '../lib/vault.ts';
import { h, s } from './dom.ts';

/** The padlock for the header's Lock button. */
export const padlock = (): SVGElement =>
  s('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, s('rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }), s('path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' }));

/**
 * The screen shown instead of the app while it is locked. Everything the app shows is published encrypted, so there is
 * nothing to see until the username and password open it. They are checked on this device: nothing is sent anywhere.
 */
export function lockScreen(onDone: () => void): HTMLElement {
  const msg = h('p', { className: 'lock-msg', 'aria-live': 'polite' });
  const user = h('input', { type: 'text', className: 'search', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'Username', 'aria-label': 'Username' });
  const pass = h('input', { type: 'password', className: 'search', autocomplete: 'off', placeholder: 'Password', 'aria-label': 'Password' });
  const go = h('button', { type: 'button', className: 'pill lock-go', text: 'Unlock' });
  const submit = async () => {
    if (!user.value.trim() || !pass.value) {
      msg.textContent = 'Enter the username and the password.';
      return;
    }
    go.setAttribute('disabled', '');
    msg.className = 'lock-msg muted';
    msg.textContent = 'Unlocking… this takes a few seconds on purpose.';
    try {
      const r = await unlockWith(user.value, pass.value);
      if (r === 'ok') {
        pass.value = '';
        onDone();
        return;
      }
      msg.className = 'lock-msg lock-bad';
      msg.textContent = r === 'wrong' ? 'That username and password do not open the app. Check them and try again.' : 'The data could not be loaded. Check your connection and try again.';
    } catch (e) {
      msg.className = 'lock-msg lock-bad';
      msg.textContent = `Could not unlock: ${(e as Error).message}`;
    } finally {
      go.removeAttribute('disabled');
    }
  };
  go.addEventListener('click', submit);
  pass.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  return h(
    'main',
    { className: 'wrap lock' },
    h(
      'section',
      { className: 'card lock-card' },
      h('div', { className: 'lock-icon' }, padlock()),
      h('h1', { className: 'lock-title', text: 'FundMental' }),
      h('p', { className: 'card-note', text: 'This app is locked. Enter your username and password to open it. This device then remembers a key (not your password) until you lock it again.' }),
      h('div', { className: 'lock-form' }, user, pass, go),
      msg,
    ),
  );
}
