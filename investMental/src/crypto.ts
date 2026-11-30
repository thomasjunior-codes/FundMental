// Encryption for the fund's data, so the repository and the published site can be public while the fund's holdings,
// trades, journal and news log stay private. It works the same in Node (the engine) and in the browser and the
// Android WebView (the page), using only the standard WebCrypto, gzip and base64 that both have.
//
// The key comes from a username and a password (PBKDF2-SHA256, with the username in the salt, so both are needed).
// A file is gzip-compressed, then sealed with AES-256-GCM, which also detects any change to it.

/** Slow on purpose: it makes guessing a password expensive. About a second on a phone. */
export const KDF_ITERATIONS = 600_000;

const utf8 = new TextEncoder();
const text = new TextDecoder();

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** The 32-byte key for a username and password. The same two always give the same key. */
export async function deriveKey(user: string, pass: string, iterations = KDF_ITERATIONS): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey('raw', utf8.encode(pass), 'PBKDF2', false, ['deriveBits']);
  const salt = await crypto.subtle.digest('SHA-256', utf8.encode(`fundmental-invest|${user.trim()}`));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, 256);
  return new Uint8Array(bits);
}

/** What is saved: readable only for when it was made, which is also checked as part of the seal. */
export interface Envelope {
  v: 1;
  generatedAt: string;
  alg: 'gzip+AES-256-GCM';
  /** Base64. A fresh random value for every file. */
  iv: string;
  /** Base64 of the sealed, compressed JSON. */
  data: string;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

const aesKey = (key: Uint8Array, usage: 'encrypt' | 'decrypt') => crypto.subtle.importKey('raw', key as BufferSource, 'AES-GCM', false, [usage]);

/** Compresses and seals `value`. `generatedAt` travels in the clear but can't be altered without breaking the seal. */
export async function seal(key: Uint8Array, value: unknown, generatedAt: string): Promise<Envelope> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = await pipe(utf8.encode(JSON.stringify(value)), new CompressionStream('gzip'));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(generatedAt) }, await aesKey(key, 'encrypt'), packed as BufferSource);
  return { v: 1, generatedAt, alg: 'gzip+AES-256-GCM', iv: toBase64(iv), data: toBase64(new Uint8Array(sealed)) };
}

/** Opens an envelope. Throws if the key is wrong or the file was changed. */
export async function open<T>(key: Uint8Array, env: Envelope): Promise<T> {
  if (env?.v !== 1 || env.alg !== 'gzip+AES-256-GCM') throw new Error('Unknown file format');
  const packed = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(env.iv) as BufferSource, additionalData: utf8.encode(env.generatedAt) },
    await aesKey(key, 'decrypt'),
    fromBase64(env.data) as BufferSource,
  );
  return JSON.parse(text.decode(await pipe(new Uint8Array(packed), new DecompressionStream('gzip')))) as T;
}
