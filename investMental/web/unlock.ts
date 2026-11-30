// The login for the fund's encrypted data. The username and password are used once to work out a key, and only the
// key is kept on this device: it opens the data, but it is not your password.
import { h } from '../../src/ui/dom.ts';
import { card } from '../../src/ui/parts.ts';
import { isUnlocked, lock, unlockWith } from '../../src/lib/vault.ts';

export { isUnlocked, lock };

const unlock = unlockWith;

/** The sign-in card. `onDone` runs after a successful unlock, to draw the page again. */
export function unlockCard(onDone: () => void): HTMLElement {
  const msg = h('p', { className: 'im-backup-msg', 'aria-live': 'polite' });
  const user = h('input', { type: 'text', className: 'search im-login', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'Username', 'aria-label': 'Username' });
  const pass = h('input', { type: 'password', className: 'search im-login', autocomplete: 'off', placeholder: 'Password', 'aria-label': 'Password' });
  const go = h('button', { type: 'button', className: 'pill', text: 'Unlock' });
  const submit = async () => {
    if (!user.value.trim() || !pass.value) {
      msg.textContent = 'Enter the username and the password.';
      return;
    }
    go.setAttribute('disabled', '');
    msg.className = 'im-backup-msg muted';
    msg.textContent = 'Unlocking… this takes a few seconds on purpose.';
    try {
      const r = await unlock(user.value, pass.value);
      if (r === 'ok') {
        pass.value = '';
        onDone();
        return;
      }
      msg.className = 'im-backup-msg im-neg';
      msg.textContent = r === 'wrong' ? 'That username and password do not open the fund’s data. Check them and try again.' : 'The fund’s data could not be loaded. Check your connection and try again.';
    } catch (e) {
      msg.className = 'im-backup-msg im-neg';
      msg.textContent = `Could not unlock: ${(e as Error).message}`;
    } finally {
      go.removeAttribute('disabled');
    }
  };
  go.addEventListener('click', submit);
  pass.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  return card(
    {
      id: 'invest-unlock',
      title: 'Unlock the fund’s data',
      note: 'The fund’s holdings, trades and learning are encrypted, because the code and the website are public. Enter the username and password once; this device then remembers the key (not the password) until you lock it again.',
    },
    h('div', { className: 'im-login-form' }, user, pass, go),
    msg,
  );
}
