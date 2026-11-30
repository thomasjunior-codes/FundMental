// Export and import of everything the app holds, in one file, so a reinstall or a failed update can't lose it.
// The format and checks are in ../src/backup.ts; this is the page's side: gathering, saving, reading and restoring.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { h } from '../../src/ui/dom.ts';
import { card } from '../../src/ui/parts.ts';
import { backupFileName, IMPORTED_KEY, makeBackup, parseBackup, SKIP_KEYS, summarise, type Backup } from '../src/backup.ts';
import { loadInvest, loadState } from './load.ts';

/** The app's own native "save a file" (see android/…/BackupPlugin.java): a WebView can't download a file by itself. */
const NativeFile = registerPlugin<{ save(o: { name: string; text: string }): Promise<{ uri: string }> }>('Backup');

/** Your portfolio and the page's settings: every browser-storage key that begins "fm." except the caches. */
function collectLocal(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('fm.') && !SKIP_KEYS.has(k)) out[k] = localStorage.getItem(k) ?? '';
    }
  } catch {
    /* storage blocked: the backup still carries the fund */
  }
  return out;
}

const asObject = (x: unknown) => (x ?? null) as Record<string, unknown> | null;

/** Everything: the settings and portfolio, the fund as the page shows it, and the fund's full state and rules. */
export async function buildBackup(): Promise<Backup> {
  const [data, state] = await Promise.all([loadInvest(), loadState()]);
  if (data.locked) throw new Error('the fund’s data is encrypted and locked. Open the investMental tab and unlock it first, so the backup includes it');
  return makeBackup({
    local: collectLocal(),
    app: { version: __APP_VERSION__, builtOn: __BUILT_ON__ },
    invest: { fund: asObject(data.fund), brain: asObject(data.brain), backtest: asObject(data.backtest), state },
  });
}

type Saved = 'saved' | 'downloaded' | 'cancelled';

async function saveToFile(name: string, text: string): Promise<Saved> {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeFile.save({ name, text });
      return 'saved';
    } catch (e) {
      if (String((e as Error)?.message ?? e).includes('cancelled')) return 'cancelled';
      throw e;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}

/** Puts a backup's settings and portfolio back, and keeps its fund data for the investMental tab to use if it is the newest. */
export function applyBackup(b: Backup): void {
  for (const [k, v] of Object.entries(b.local)) localStorage.setItem(k, v);
  const { fund, brain, backtest, state } = b.invest;
  if (fund || brain || backtest || state) localStorage.setItem(IMPORTED_KEY, JSON.stringify({ fund, brain, backtest, state, importedAt: new Date().toISOString() }));
}

/** The "Back up or restore your data" card: export to a file, copy as text, import from a file. */
export function backupPanel(): HTMLElement {
  const msg = h('p', { className: 'im-backup-msg muted', 'aria-live': 'polite' });
  const say = (t: string) => (msg.textContent = t);
  const confirmBox = h('div', { className: 'im-backup-confirm' });
  const textBox = h('div');

  const exportBtn = h('button', { type: 'button', className: 'pill', text: 'Export to a file' });
  const copyBtn = h('button', { type: 'button', className: 'pill', text: 'Copy as text' });
  const importBtn = h('button', { type: 'button', className: 'pill', text: 'Import from a file' });
  const input = h('input', { type: 'file', hidden: true, 'aria-label': 'Choose a backup file' });

  exportBtn.addEventListener('click', async () => {
    say('Preparing the backup…');
    try {
      const b = await buildBackup();
      const r = await saveToFile(backupFileName(), JSON.stringify(b));
      say(
        r === 'saved'
          ? 'Backup saved. Keep the file somewhere safe: cloud storage, email to yourself, or another device.'
          : r === 'downloaded'
            ? 'Backup sent to your downloads. If nothing was saved (some embedded pages block downloads), use Copy as text.'
            : 'Cancelled: nothing was saved.',
      );
    } catch (e) {
      say(`Could not save the backup: ${(e as Error).message}. Try Copy as text.`);
    }
  });

  copyBtn.addEventListener('click', async () => {
    say('Preparing the backup…');
    try {
      const text = JSON.stringify(await buildBackup());
      try {
        await navigator.clipboard.writeText(text);
        say('Copied. Paste it into a note or a file and keep it safe.');
        textBox.replaceChildren();
      } catch {
        const box = h('textarea', { readonly: true, rows: 6, 'aria-label': 'Select all and copy' });
        box.value = text;
        textBox.replaceChildren(box);
        say('Copying was blocked here. Select all the text below and copy it.');
        box.focus();
        box.select();
      }
    } catch (e) {
      say(`Could not prepare the backup: ${(e as Error).message}`);
    }
  });

  importBtn.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    confirmBox.replaceChildren();
    if (!file) return;
    const parsed = parseBackup(await file.text());
    if (!parsed.ok) {
      say(parsed.error);
      return;
    }
    say('');
    const restore = h('button', { type: 'button', className: 'pill', text: 'Restore this backup' });
    const cancel = h('button', { type: 'button', className: 'pill', text: 'Cancel' });
    cancel.addEventListener('click', () => confirmBox.replaceChildren());
    restore.addEventListener('click', () => {
      try {
        applyBackup(parsed.backup);
        confirmBox.replaceChildren(h('p', { text: 'Restored. Reloading…' }));
        setTimeout(() => location.reload(), 700);
      } catch (e) {
        confirmBox.replaceChildren(h('p', { className: 'im-neg', text: `Could not restore: ${(e as Error).message}` }));
      }
    });
    confirmBox.replaceChildren(
      h('p', null, h('strong', { text: 'This backup holds:' })),
      h('ul', null, ...summarise(parsed.backup).map((l) => h('li', { text: l }))),
      h('p', { className: 'muted', text: 'Restoring replaces your portfolio and settings on this device with the ones in the file. The investMental tab shows the backup’s fund data wherever it is newer than what the app already has.' }),
      h('div', { className: 'im-backup' }, restore, cancel),
    );
  });

  return card(
    {
      id: 'backup',
      title: 'Back up or restore your data',
      startFolded: true,
      note: 'One file with your portfolio and settings and everything investMental knows: the fund’s ledger, every trade with its reason, the journal, the news log, what it has learned, and its rules. Make one before you reinstall or update the app, then import it to put everything back. The file is not encrypted and holds your holdings and trades, so keep it private.',
    },
    h('div', { className: 'im-backup' }, exportBtn, copyBtn, importBtn, input),
    msg,
    textBox,
    confirmBox,
    h('p', { className: 'muted im-small', text: 'To rebuild the fund on a computer from a backup: npm run invest:restore -- <file>.' }),
  );
}
