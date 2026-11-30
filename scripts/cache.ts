// A sealed copy of the last full refresh, kept in git (data/app.cache.enc.json), for the days NSE turns GitHub's servers away.
//
//   node scripts/cache.ts save      after a good refresh: seals public/data/{snapshot,about,equities}.json into the cache
//   node scripts/cache.ts restore   when the refresh fails: puts those files back, so `npm run update` can bring their
//                                   prices up to the last trading day and the site is still published
//
// The repository is public, so the cache is encrypted with the same login as everything else (see scripts/seal.ts).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fundKey } from '../investMental/engine/secret.ts';
import { open, seal, type Envelope } from '../investMental/src/crypto.ts';

const DATA = fileURLToPath(new URL('../public/data/', import.meta.url));
const CACHE = fileURLToPath(new URL('../data/app.cache.enc.json', import.meta.url));
const FILES = ['snapshot', 'about', 'equities'] as const;

const [command] = process.argv.slice(2);
if (command === 'save') {
  const bundle: Record<string, unknown> = {};
  for (const n of FILES) bundle[n] = JSON.parse(readFileSync(`${DATA}${n}.json`, 'utf8'));
  const generatedAt = (bundle.snapshot as { generatedAt?: string }).generatedAt ?? new Date().toISOString();
  writeFileSync(CACHE, JSON.stringify(await seal(await fundKey(), bundle, generatedAt)));
  console.log(`Cache saved (sealed): data/app.cache.enc.json, data as of ${generatedAt}`);
} else if (command === 'restore') {
  if (!existsSync(CACHE)) throw new Error('No data/app.cache.enc.json yet: run a full `npm run refresh` once, then `node scripts/cache.ts save`, and commit it.');
  const bundle = await open<Record<string, unknown>>(await fundKey(), JSON.parse(readFileSync(CACHE, 'utf8')) as Envelope);
  for (const n of FILES) writeFileSync(`${DATA}${n}.json`, JSON.stringify(bundle[n]));
  console.log('Restored the last full refresh from the cache.');
} else {
  console.log('Usage: node scripts/cache.ts save | restore');
}
