// Seals the app's data files in a built site, so the published website and the APK carry only encrypted data.
//
// Runs as the last step of `npm run build`: it reads dist/data/{snapshot,about,equities,quotes}.json, writes them as
// ONE encrypted file, dist/data/app.enc.json, and deletes the readable copies from dist. The key comes from
// INVEST_USER and INVEST_PASS (GitHub secrets) or investMental/.credentials.json; with neither, the build stops
// rather than publish anything readable. See investMental/src/crypto.ts for the encryption.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fundKey } from '../investMental/engine/secret.ts';
import { seal } from '../investMental/src/crypto.ts';

/** The files the app reads, and what the encrypted bundle calls them. */
export const FILES = ['snapshot', 'about', 'equities', 'quotes'] as const;

/** Seals `<dist>/data/*.json` into `<dist>/data/app.enc.json` and removes the readable copies. */
export async function sealDist(dist: string, key: Uint8Array): Promise<string[]> {
  const dir = join(dist, 'data');
  const bundle: Record<string, unknown> = {};
  for (const n of FILES) {
    const f = join(dir, `${n}.json`);
    if (existsSync(f)) bundle[n] = JSON.parse(readFileSync(f, 'utf8'));
  }
  if (!bundle.snapshot) throw new Error(`${join(dir, 'snapshot.json')} is missing: run npm run refresh first.`);
  const generatedAt = (bundle.snapshot as { generatedAt?: string }).generatedAt ?? new Date().toISOString();
  writeFileSync(join(dir, 'app.enc.json'), JSON.stringify(await seal(key, bundle, generatedAt)));
  for (const n of FILES) rmSync(join(dir, `${n}.json`), { force: true });
  return Object.keys(bundle);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  const sealed = await sealDist(dist, await fundKey());
  console.log(`Sealed ${sealed.join(', ')} into dist/data/app.enc.json; no readable copy is left in dist.`);
}
