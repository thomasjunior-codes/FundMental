// A complete backup of the fund from the computer, and the way back if the fund's files are ever lost.
//
//   npm run invest:backup                 writes investMental/backups/fundmental-backup-<date>.json
//   npm run invest:backup -- my.json      writes it to a path of your choice
//   npm run invest:restore -- file.json   puts the fund's ledger, trade log, NAV history, journal and news log back
//                                         (the file it replaces is kept in investMental/data/before-restore)
//
// The backup file is READABLE (it is not encrypted): it holds your fund's holdings and trades, so keep it private.
// It has the same format the app exports (src/backup.ts), so a backup made in the app restores here too, as long as it
// came from build 0.5.0 or later. Your portfolio and settings live in the app; restore those with Import in the app.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { backupFileName, makeBackup, parseBackup, stateFiles, summarise, type StateFile } from '../src/backup.ts';
import { open, type Envelope } from '../src/crypto.ts';
import { DATA, path, ROOT } from './common.ts';
import { fundKey } from './secret.ts';
import { loadStored, saveStored, type Stored } from './store.ts';

const [command, arg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const force = process.argv.includes('--force');
const data = (name: string) => path(new URL(name, DATA));
const bundleFile = path(new URL('public/data/invest/invest.enc.json', new URL('../', ROOT)));

if (command === 'export') {
  if (!existsSync(bundleFile)) throw new Error('No fund data yet: run npm run invest first.');
  const bundle = await open<{ fund: Record<string, unknown>; brain: Record<string, unknown> | null; backtest: Record<string, unknown> | null; state: StateFile }>(await fundKey(), JSON.parse(readFileSync(bundleFile, 'utf8')) as Envelope);
  const pkg = JSON.parse(readFileSync(path(new URL('../package.json', ROOT)), 'utf8')) as { version: string };
  const backup = makeBackup({
    local: {},
    app: { version: pkg.version, builtOn: new Date().toISOString().slice(0, 10) },
    invest: { fund: bundle.fund, brain: bundle.brain, backtest: bundle.backtest, state: bundle.state },
  });
  const out = arg ?? path(new URL(`backups/${backupFileName()}`, ROOT));
  mkdirSync(path(new URL('backups/', ROOT)), { recursive: true });
  writeFileSync(out, JSON.stringify(backup));
  console.log(`Backup written: ${out}  (readable: keep it private)`);
  for (const l of summarise(backup)) console.log(`  ${l}`);
} else if (command === 'restore') {
  if (!arg) throw new Error('Usage: npm run invest:restore -- <backup file>');
  const parsed = parseBackup(readFileSync(arg, 'utf8'));
  if (!parsed.ok) throw new Error(parsed.error);
  const files = stateFiles(parsed.backup);
  if (!files) throw new Error('This backup has no full fund state (a build older than 0.5.0 made it). Nothing was changed.');
  const incoming: Stored = {
    state: JSON.parse(files['ledger.json']),
    rows: JSON.parse(files['nav.json']),
    trades: JSON.parse(files['trades.json']),
    journal: JSON.parse(files['journal.json']),
    newsLog: JSON.parse(files['news-log.json']),
    decision: files['decision.json'] ? JSON.parse(files['decision.json']) : null,
  };
  if (existsSync(data('state.enc.json'))) {
    const current = await loadStored();
    if (current.state?.lastDate && incoming.state?.lastDate && current.state.lastDate > incoming.state.lastDate && !force) {
      throw new Error(`The fund on this computer is newer (${current.state.lastDate}) than the backup (${incoming.state.lastDate}). Add --force to replace it anyway.`);
    }
    const keep = data('before-restore/');
    mkdirSync(keep, { recursive: true });
    copyFileSync(data('state.enc.json'), `${keep}state.enc.json`);
  }
  await saveStored(incoming);
  console.log(`Restored the fund's ledger, NAV history, trades, journal and news log from ${arg} (saved encrypted).`);
  for (const l of summarise(parsed.backup)) console.log(`  ${l}`);
  console.log('Run npm run invest to carry on from it.');
} else {
  console.log('Usage: npm run invest:backup [-- file.json]   or   npm run invest:restore -- file.json');
}
