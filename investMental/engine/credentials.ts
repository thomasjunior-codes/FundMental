// Makes the login for the fund's encrypted data: a long random username and password, saved to
// investMental/.credentials.json (git-ignored) and printed once. Put the same two values in GitHub as the Actions
// secrets INVEST_USER and INVEST_PASS, and keep them in a password manager: lose them and the encrypted data can't be read.
//
//   npm run invest:login            makes them if there are none, and shows them
//   npm run invest:login -- --new   makes new ones (the encrypted files must then be re-encrypted: see the README)
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { CREDENTIALS_FILE } from './secret.ts';

/** Letters and digits that can't be mistaken for each other (no 0/O, 1/l/I), easy to type on a phone. */
const PASS_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const USER_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
const pick = (chars: string, n: number) => Array.from({ length: n }, () => chars[randomInt(chars.length)]).join('');
const group = (s: string, n: number) => s.match(new RegExp(`.{1,${n}}`, 'g'))!.join('-');

if (existsSync(CREDENTIALS_FILE) && !process.argv.includes('--new')) {
  const c = JSON.parse(readFileSync(CREDENTIALS_FILE, 'utf8')) as { user: string; pass: string };
  console.log(`Already made (${CREDENTIALS_FILE}):\n  username: ${c.user}\n  password: ${c.pass}`);
} else {
  // 16 characters of a 31-letter alphabet is about 79 bits; 28 of a 56-letter one is about 162 bits.
  const user = `fm-${group(pick(USER_CHARS, 16), 4)}`;
  const pass = group(pick(PASS_CHARS, 28), 7);
  writeFileSync(CREDENTIALS_FILE, `${JSON.stringify({ user, pass }, null, 2)}\n`);
  try {
    chmodSync(CREDENTIALS_FILE, 0o600);
  } catch {
    /* Windows: the file is in your own folder */
  }
  console.log(`Saved to ${CREDENTIALS_FILE} (git-ignored).\n  username: ${user}\n  password: ${pass}`);
}
console.log('\nAdd both to GitHub as secrets INVEST_USER and INVEST_PASS, and keep them in a password manager.');
