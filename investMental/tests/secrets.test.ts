// The repository and the site are public. These checks make sure the fund's data can only be published encrypted.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { KDF_ITERATIONS, deriveKey, open, seal, toBase64, type Envelope } from '../src/crypto.ts';

const root = new URL('../../', import.meta.url);
const file = (p: string) => decodeURIComponent(new URL(p, root).pathname).replace(/^\/([A-Za-z]:)/, '$1');
const FAST = 1_000; // the real count is deliberately slow

/** What must never be tracked by git: readable copies of the fund's data, and its login. */
const FORBIDDEN = [
  'investMental/.credentials.json',
  'investMental/data/ledger.json',
  'investMental/data/nav.json',
  'investMental/data/trades.json',
  'investMental/data/journal.json',
  'investMental/data/news-log.json',
  'investMental/data/decision.json',
  'public/data/invest/fund.json',
  'public/data/invest/brain.json',
  'public/data/invest/state.json',
  // The app's own data is published only sealed too (scripts/seal.ts), so none of it may be tracked in readable form.
  'public/data/snapshot.json',
  'public/data/about.json',
  'public/data/equities.json',
  'public/data/quotes.json',
];

test('no readable fund data or login is tracked by git', () => {
  let tracked: string[];
  try {
    tracked = execFileSync('git', ['ls-files'], { cwd: file('./'), encoding: 'utf8' }).split('\n');
  } catch {
    return; // not a git checkout (a source archive): nothing to check
  }
  for (const f of FORBIDDEN) assert.ok(!tracked.includes(f), `${f} is tracked: it must stay private`);
  const dir = tracked.filter((f) => f.startsWith('public/data/invest/'));
  assert.ok(dir.every((f) => f === 'public/data/invest/invest.enc.json'), `only the encrypted file may be published: ${dir.join(', ')}`);
});

test('git is told to ignore the login and every readable copy of the fund', () => {
  const ignore = readFileSync(file('.gitignore'), 'utf8');
  for (const f of FORBIDDEN.filter((x) => !x.startsWith('public/'))) assert.ok(ignore.includes(f), `${f} must be in .gitignore`);
  assert.match(ignore, /^public\/data\/invest\/\*$/m);
  assert.match(ignore, /^!public\/data\/invest\/invest\.enc\.json$/m);
});

test('nothing readable is left in the published data folder', () => {
  const dir = file('public/data/invest/');
  if (!existsSync(dir)) return;
  assert.deepEqual(readdirSync(dir).filter((n) => n !== 'invest.enc.json'), [], 'only invest.enc.json belongs here');
  const f = `${dir}invest.enc.json`;
  if (existsSync(f)) {
    const env = JSON.parse(readFileSync(f, 'utf8')) as Envelope;
    assert.equal(env.alg, 'gzip+AES-256-GCM');
    assert.doesNotMatch(readFileSync(f, 'utf8'), /positions|"trades"|journal|ledger/, 'the file must not contain readable fund fields');
  }
});

test('sealed data opens with the right login only, and any change to it is caught', async () => {
  const secret = { fund: { holdings: ['TCS', 'INFY'], note: 'MARKER-private-holdings' }, n: [1, 2, 3] };
  const key = await deriveKey('fm-user', 'correct horse', FAST);
  const env = await seal(key, secret, '2026-11-30T07:00:00Z');
  const text = JSON.stringify(env);
  assert.ok(!text.includes('MARKER') && !text.includes('INFY'), 'no plaintext in the envelope');
  assert.deepEqual(await open(key, env), secret);
  // Wrong password, wrong username, and both are needed.
  for (const [u, p] of [['fm-user', 'wrong'], ['other', 'correct horse'], ['FM-USER', 'correct horse']] as const) {
    await assert.rejects(open(await deriveKey(u, p, FAST), env), `${u}/${p} must not open it`);
  }
  assert.deepEqual(Array.from(await deriveKey(' fm-user ', 'correct horse', FAST)), Array.from(key), 'surrounding spaces in the username are ignored');
  // Tampering: the data, the IV, and the clear-text date are all covered by the seal.
  const bytes = Buffer.from(env.data, 'base64');
  bytes[3] ^= 1;
  await assert.rejects(open(key, { ...env, data: toBase64(bytes) }));
  await assert.rejects(open(key, { ...env, generatedAt: '2026-12-01T00:00:00Z' }));
  await assert.rejects(open(key, { ...env, iv: toBase64(new Uint8Array(12)) }));
  // Each seal uses a fresh IV, so the same data never looks the same twice.
  const again = await seal(key, secret, '2026-11-30T07:00:00Z');
  assert.notEqual(again.iv, env.iv);
  assert.notEqual(again.data, env.data);
  assert.ok(KDF_ITERATIONS >= 600_000, 'guessing a password must stay expensive');
});
