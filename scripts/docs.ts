// Seals the README files into public/data/docs.enc.json, which the app shows on its Guide page.
//
//   npm run docs      (also the first step of `npm run build`)
//
// The READMEs are git-ignored, so the public repository never shows them; this sealed copy is what is committed. When
// the README files aren't there (a fresh checkout, the GitHub build), the existing sealed copy is left as it is.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fundKey } from '../investMental/engine/secret.ts';
import { seal } from '../investMental/src/crypto.ts';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const [readme, invest] = [at('../README.md'), at('../investMental/README.md')];
const out = at('../public/data/docs.enc.json');

if (!existsSync(readme) || !existsSync(invest)) {
  console.log(`No README files here, so ${existsSync(out) ? 'the existing public/data/docs.enc.json is kept' : 'there is no guide in this build'}.`);
} else {
  const docs = { readme: readFileSync(readme, 'utf8'), invest: readFileSync(invest, 'utf8') };
  writeFileSync(out, JSON.stringify(await seal(await fundKey(), docs, new Date().toISOString())));
  console.log('Sealed README.md and investMental/README.md into public/data/docs.enc.json.');
}
