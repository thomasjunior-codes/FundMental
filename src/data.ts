import type { QuotesFile, Snapshot } from './lib/types.ts';
import { LockedError, readVault } from './lib/vault.ts';

export { LIVE_SITE } from './lib/site.ts';

/** Everything the app reads, opened from the one encrypted file (see lib/vault.ts) or, in development, the plain files. */
export interface AppData {
  snapshot: Snapshot;
  /** What each company does, by symbol. */
  about: Record<string, string>;
  /** [symbol, name, market cap ₹ crore] for every NSE equity. */
  equities: [string, string, number][];
  /** The last price of every NSE equity and ETF (see QuotesFile). */
  quotes: QuotesFile | null;
}

async function json<T>(url: string, ms: number): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(ms) });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

async function load(): Promise<AppData> {
  const sealed = await readVault<Partial<AppData>>('app');
  if (sealed?.snapshot) return { snapshot: sealed.snapshot, about: sealed.about ?? {}, equities: sealed.equities ?? [], quotes: sealed.quotes ?? null };
  // Development: the plain files the dev server serves from public/. A built site has none, because the build seals them.
  const [snapshot, about, equities, quotes] = await Promise.all([
    json<Snapshot>('./data/snapshot.json', 15_000),
    json<Record<string, string>>('./data/about.json', 15_000),
    json<[string, string, number][]>('./data/equities.json', 15_000),
    json<QuotesFile>('./data/quotes.json', 15_000),
  ]);
  if (!snapshot) throw new Error('No data yet. Run npm run refresh, then reload.');
  return { snapshot, about: about ?? {}, equities: equities ?? [], quotes };
}

let loading: Promise<AppData> | null = null;

/** The app's data, read once. Throws LockedError if it is encrypted and this device has no working key. */
export function loadApp(): Promise<AppData> {
  return (loading ??= load().catch((e) => {
    loading = null;
    throw e;
  }));
}

export { LockedError };

export const loadSnapshotData = async (): Promise<Snapshot> => (await loadApp()).snapshot;

/** What each company does, from the same place as the snapshot. */
export const loadAbout = (): Promise<Record<string, string>> => loadApp().then((a) => a.about).catch(() => ({}));

/** [symbol, name, market cap ₹ crore] for every NSE equity; empty if it can't be read. */
export const loadEquities = (): Promise<[string, string, number][]> => loadApp().then((a) => a.equities).catch(() => []);

/** The last price of every NSE equity and ETF (see QuotesFile); null if it can't be read. */
export const loadQuotes = (): Promise<QuotesFile | null> => loadApp().then((a) => a.quotes).catch(() => null);
