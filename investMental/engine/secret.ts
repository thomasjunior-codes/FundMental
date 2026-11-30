// Where scripts get the key for the encrypted data (the fund's files, and the app's data files in a built site): the
// INVEST_USER and INVEST_PASS environment variables (GitHub Actions secrets in the workflows), or
// investMental/.credentials.json on this computer (never committed). With neither, the script stops rather than
// write anything readable.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { deriveKey } from '../src/crypto.ts';

export const CREDENTIALS_FILE = fileURLToPath(new URL('../.credentials.json', import.meta.url));

export function credentials(): { user: string; pass: string } {
  let user = process.env.INVEST_USER;
  let pass = process.env.INVEST_PASS;
  if ((!user || !pass) && existsSync(CREDENTIALS_FILE)) {
    const c = JSON.parse(readFileSync(CREDENTIALS_FILE, 'utf8')) as { user?: string; pass?: string };
    user ||= c.user;
    pass ||= c.pass;
  }
  if (!user || !pass) {
    throw new Error('No login for the encrypted data. Set INVEST_USER and INVEST_PASS (GitHub: Settings → Secrets → Actions), or run npm run invest:login to make investMental/.credentials.json on this computer.');
  }
  return { user, pass };
}

let cached: Promise<Uint8Array> | null = null;

/** The key for the encrypted files, worked out once per run. */
export function fundKey(): Promise<Uint8Array> {
  const { user, pass } = credentials();
  return (cached ??= deriveKey(user, pass));
}
