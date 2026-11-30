/**
 * The app's own daily update (Android only). The data built into the APK, or published on the site, is only as new
 * as the last full refresh; so every few hours the app reads the latest daily prices itself, straight from Yahoo's
 * chart API through Android's native HTTP (a web page can't: the browser blocks the cross-site request), and keeps
 * the result on the phone. See src/lib/update.ts for what's recomputed.
 */
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { loadEquities } from './data.ts';
import { todayIST } from './lib/format.ts';
import { parseChart, type Bar } from './lib/prices.ts';
import { buildIndex, exploreUrl, googleJson, relatedUrl, trendsFrom, TRENDS_HOME, type Listed } from './lib/trends.ts';
import { updateSnapshot, type Progress } from './lib/update.ts';
import type { Snapshot, Trends } from './lib/types.ts';

/** The app's own native GET, which returns the body untouched (see android/…/RawHttpPlugin.java). */
const RawHttp = registerPlugin<{ get(o: { url: string; headers?: Record<string, string>; timeout?: number }): Promise<{ status: number; body: string }> }>('RawHttp');

/** Can this build read prices itself? Only in the app; a browser would be blocked. */
export const canUpdate = Capacitor.isNativePlatform();

const KEY = 'fm.live.v1';
/** Prices this old (or older than the last market close) are read again. */
export const REFRESH_MS = 3 * 3_600_000;

interface Saved {
  /** generatedAt of the data file the update started from; a newer file replaces the saved update. */
  base: string;
  /** When the update finished, ms. */
  at: number;
  snap: Snapshot;
}

export function savedUpdate(base: Snapshot): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
    if (!s?.snap?.stocks || s.base < base.generatedAt) return null;
    return s;
  } catch {
    return null;
  }
}

function save(base: string, snap: Snapshot): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ base, at: Date.now(), snap } satisfies Saved));
  } catch {
    /* storage full or blocked: the update still shows, it just isn't kept */
  }
}

/** 15:40 IST on the last weekday on or before now, as ms: prices fetched before it miss that day's close. */
function lastClose(now = Date.now()): number {
  const ist = new Date(now + 5.5 * 3_600_000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 15, 40) - 5.5 * 3_600_000);
  const close = d.getTime() > now ? d.getTime() - 86_400_000 : d.getTime();
  let t = close;
  for (;;) {
    const day = new Date(t + 5.5 * 3_600_000).getUTCDay();
    if (day !== 0 && day !== 6) return t;
    t -= 86_400_000;
  }
}

/** Whether saved prices are due a refresh: none yet, older than REFRESH_MS, or from before the last close. */
export function isDue(saved: Saved | null, now = Date.now()): boolean {
  return !saved || now - saved.at > REFRESH_MS || saved.at < lastClose(now);
}

const HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

/** A year or two of daily bars for one symbol via native HTTP; tries the second host, and backs off when throttled. */
async function getChart(symbol: string, range: string): Promise<Bar[] | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const host = HOSTS[attempt % HOSTS.length];
    try {
      const res = await CapacitorHttp.get({
        url: `${host}/v8/finance/chart/${encodeURIComponent(symbol)}`,
        params: { range, interval: '1d', events: 'div,split', includePrePost: 'false' },
        headers: { Accept: 'application/json', 'User-Agent': navigator.userAgent },
        responseType: 'json',
        connectTimeout: 15_000,
        readTimeout: 20_000,
      });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
        continue;
      }
      if (res.status !== 200) continue;
      const json = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      return parseChart(json).bars;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return null;
}

/** Every NSE equity [symbol, name, ₹ crore], bundled with the app, so searches for stocks outside the screen match too. */
async function equities(): Promise<Listed[]> {
  const rows = await loadEquities();
  return rows.map(([symbol, name, cr]) => ({ symbol, name, marketCap: cr ? cr * 1e7 : null }));
}

/**
 * The past seven days' Google searches for "share price" in India, matched to NSE stocks: the same two calls the
 * refresh makes, from the phone. Read at most once a day; null when Google doesn't answer (it limits unofficial use).
 */
async function weekOfSearches(snap: Snapshot): Promise<Trends | null> {
  const today = todayIST();
  if (snap.trends && snap.trends.to >= today) return null;
  const headers = { 'Accept-Language': 'en-IN,en;q=0.9', 'User-Agent': navigator.userAgent };
  const get = async (url: string) => {
    const res = await RawHttp.get({ url, headers, timeout: 20_000 });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    return res.body;
  };
  try {
    const listed = await equities();
    const known = new Map([...snap.stocks, ...snap.excluded].map((s) => [s.symbol, { symbol: s.symbol, name: s.name, marketCap: s.marketCap }]));
    const all = listed.length ? listed : [...known.values()];
    await RawHttp.get({ url: TRENDS_HOME, headers, timeout: 20_000 }).catch(() => null);
    const related = relatedUrl(googleJson(await get(exploreUrl())));
    if (!related) return null;
    const t = trendsFrom(googleJson(await get(related.url)), related.widget, buildIndex(all), today);
    return t.top.length || t.rising.length ? t : null;
  } catch {
    return null;
  }
}

let running: Promise<Snapshot> | null = null;

/**
 * Reads today's prices onto `base` (the raw data file, not a prepared copy), then the week's Google searches,
 * and saves the result.
 */
export function runUpdate(base: Snapshot, onProgress: (p: Progress) => void, onPartial: (s: Snapshot) => void): Promise<Snapshot> {
  running ??= updateSnapshot(base, { getChart, parallel: 5, onProgress, onPartial })
    .then(async (snap) => {
      const trends = await weekOfSearches(snap);
      const out = trends ? { ...snap, trends } : snap;
      save(base.generatedAt, out);
      return out;
    })
    .finally(() => {
      running = null;
    });
  return running;
}
