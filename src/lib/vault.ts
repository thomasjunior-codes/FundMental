/**
 * The lock on the whole app. The repository and the website are public, so every data file is published encrypted
 * (see scripts/seal.ts and investMental/src/crypto.ts). One username and password open all of it: they are turned into
 * a key once, and only that key is kept on this device (not the password). The decryption happens here, on the device.
 */
import { Capacitor } from '@capacitor/core';
import { UNLOCK_KEY } from '../../investMental/src/backup.ts';
import { deriveKey, fromBase64, open, toBase64, type Envelope } from '../../investMental/src/crypto.ts';
import { LIVE_SITE } from './site.ts';

/** The two encrypted files: the app's data (stocks, prices, companies) and the investMental fund. */
export type Vault = 'app' | 'invest' | 'docs';
const FILE: Record<Vault, string> = { app: 'data/app.enc.json', invest: 'data/invest/invest.enc.json', docs: 'data/docs.enc.json' };

/** The data is encrypted and this device has no working key. */
export class LockedError extends Error {
  constructor() {
    super('locked');
  }
}

async function json<T>(url: string, ms: number): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(ms) });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** The newest copy of an encrypted file: the one beside the page, or in the app the published site's if it is newer. */
export async function fetchEnvelope(v: Vault): Promise<Envelope | null> {
  const [here, live] = await Promise.all([
    json<Envelope>(`./${FILE[v]}`, 15_000),
    Capacitor.isNativePlatform() ? json<Envelope>(`${LIVE_SITE}${FILE[v]}`, 10_000) : Promise.resolve(null),
  ]);
  return [here, live].filter((e): e is Envelope => !!e).sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))[0] ?? null;
}

/** The key saved on this device by unlocking, or null. */
export function savedKey(): Uint8Array | null {
  try {
    const k = localStorage.getItem(UNLOCK_KEY);
    return k ? fromBase64(k) : null;
  } catch {
    return null;
  }
}

export const isUnlocked = (): boolean => savedKey() !== null;

/**
 * Forgets the key on this device: everything is locked again until the login is entered. The app's saved price update
 * (a readable copy of the stock data it keeps so it opens quickly) goes too; it is rebuilt on the next unlock.
 */
export function lock(): void {
  try {
    localStorage.removeItem(UNLOCK_KEY);
    localStorage.removeItem('fm.live.v1');
  } catch {
    /* nothing to forget */
  }
}

/**
 * Opens an encrypted file with the saved key. Null if there is no such file (a development server serves the plain
 * files instead); throws LockedError if there is one and the key is missing or wrong.
 */
export async function readVault<T>(v: Vault): Promise<T | null> {
  const env = await fetchEnvelope(v);
  if (!env) return null;
  const key = savedKey();
  if (!key) throw new LockedError();
  try {
    return await open<T>(key, env);
  } catch {
    throw new LockedError();
  }
}

/** Checks a username and password against the published data, and keeps the key if they open it. */
export async function unlockWith(user: string, pass: string): Promise<'ok' | 'wrong' | 'nodata'> {
  const env = (await fetchEnvelope('app')) ?? (await fetchEnvelope('invest'));
  if (!env) return 'nodata';
  const key = await deriveKey(user, pass);
  try {
    await open(key, env);
  } catch {
    return 'wrong';
  }
  localStorage.setItem(UNLOCK_KEY, toBase64(key));
  return 'ok';
}
