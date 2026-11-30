import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deriveKey, open, type Envelope } from '../investMental/src/crypto.ts';
import { sealDist } from '../scripts/seal.ts';

const FAST = 1_000; // the real count is deliberately slow

function site(files: Record<string, unknown>): string {
  const dist = mkdtempSync(join(tmpdir(), 'fm-seal-'));
  mkdirSync(join(dist, 'data', 'invest'), { recursive: true });
  for (const [n, v] of Object.entries(files)) writeFileSync(join(dist, 'data', n), JSON.stringify(v));
  writeFileSync(join(dist, 'data', 'invest', 'invest.enc.json'), '{"already":"sealed"}');
  return dist;
}

test('a built site is sealed into one encrypted file and no readable data file is left', async () => {
  const dist = site({
    'snapshot.json': { generatedAt: '2026-11-30T10:00:00Z', stocks: [{ symbol: 'SECRET-PICK' }] },
    'about.json': { TCS: 'IT services' },
    'equities.json': [['TCS', 'Tata Consultancy', 1]],
    'quotes.json': { prices: { TCS: 3000 } },
  });
  try {
    const key = await deriveKey('u', 'p', FAST);
    const sealed = await sealDist(dist, key);
    assert.deepEqual(sealed, ['snapshot', 'about', 'equities', 'quotes']);
    assert.deepEqual(readdirSync(join(dist, 'data')).sort(), ['app.enc.json', 'invest']);
    const text = readFileSync(join(dist, 'data', 'app.enc.json'), 'utf8');
    assert.ok(!text.includes('SECRET-PICK') && !text.includes('Tata'), 'no readable data in the envelope');
    const env = JSON.parse(text) as Envelope;
    assert.equal(env.generatedAt, '2026-11-30T10:00:00Z', 'dated by the snapshot, so the newest copy can be picked');
    const bundle = await open<{ snapshot: { stocks: { symbol: string }[] }; about: Record<string, string>; equities: unknown[]; quotes: unknown }>(key, env);
    assert.equal(bundle.snapshot.stocks[0].symbol, 'SECRET-PICK');
    assert.equal(bundle.about.TCS, 'IT services');
    assert.equal(bundle.equities.length, 1);
    // The fund's own encrypted file is left alone.
    assert.equal(readFileSync(join(dist, 'data', 'invest', 'invest.enc.json'), 'utf8'), '{"already":"sealed"}');
    // The wrong login can't open it.
    await assert.rejects(open(await deriveKey('u', 'wrong', FAST), env));
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test('sealing stops, and leaves the data as it was, if there is nothing to seal', async () => {
  const dist = site({ 'about.json': { TCS: 'x' } });
  try {
    await assert.rejects(sealDist(dist, await deriveKey('u', 'p', FAST)), /snapshot\.json is missing/);
    assert.ok(!existsSync(join(dist, 'data', 'app.enc.json')));
    assert.ok(existsSync(join(dist, 'data', 'about.json')));
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});

test('a quotes file is optional', async () => {
  const dist = site({ 'snapshot.json': { generatedAt: 'x', stocks: [] } });
  try {
    const key = await deriveKey('u', 'p', FAST);
    assert.deepEqual(await sealDist(dist, key), ['snapshot']);
    const bundle = await open<Record<string, unknown>>(key, JSON.parse(readFileSync(join(dist, 'data', 'app.enc.json'), 'utf8')) as Envelope);
    assert.deepEqual(Object.keys(bundle), ['snapshot']);
  } finally {
    rmSync(dist, { recursive: true, force: true });
  }
});
