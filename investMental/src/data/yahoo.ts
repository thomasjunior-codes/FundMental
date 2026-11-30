import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { History } from '../types.ts';
import { istNow, sleep } from '../util.ts';

/** A plain browser name: some of these hosts turn away clients that don't send one. */
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';

const CHART = 'https://query2.finance.yahoo.com/v8/finance/chart';

export interface FetchOptions {
  /** Where to keep fetched histories between runs (development); unset means always fetch. */
  cacheDir?: string;
  /** A cached history older than this is fetched again. */
  maxAgeMs?: number;
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9.-]/g, '_');
const unix = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / 1000);

/** Turns Yahoo's chart reply into a History, dropping bars with no price and repeated dates. Null if there are none. */
export function parseChart(symbol: string, json: any): History | null {
  const r = json?.chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!r?.timestamp || !q) return null;
  const offset = Number(r.meta?.gmtoffset ?? 0);
  const adj: (number | null)[] = r.indicators?.adjclose?.[0]?.adjclose ?? q.close;
  const day = (t: number) => new Date((t + offset) * 1000).toISOString().slice(0, 10);
  const byDate = new Map<string, number>();
  const h: History = { symbol, tz: String(r.meta?.exchangeTimezoneName ?? ''), dates: [], open: [], high: [], low: [], close: [], adj: [], volume: [], dividends: [], splits: [] };
  r.timestamp.forEach((t: number, i: number) => {
    const [o, c, a] = [q.open?.[i], q.close?.[i], adj?.[i]];
    if (typeof c !== 'number' || c <= 0 || typeof o !== 'number' || o <= 0) return;
    const date = day(t);
    const row = [date, o, typeof q.high?.[i] === 'number' ? q.high[i] : Math.max(o, c), typeof q.low?.[i] === 'number' ? q.low[i] : Math.min(o, c), c, typeof a === 'number' && a > 0 ? a : c, Number(q.volume?.[i]) || 0] as const;
    const at = byDate.get(date);
    if (at != null) {
      [, h.open[at], h.high[at], h.low[at], h.close[at], h.adj[at], h.volume[at]] = row;
      return;
    }
    byDate.set(date, h.dates.length);
    h.dates.push(row[0]);
    h.open.push(row[1]);
    h.high.push(row[2]);
    h.low.push(row[3]);
    h.close.push(row[4]);
    h.adj.push(row[5]);
    h.volume.push(row[6]);
  });
  if (!h.dates.length) return null;
  for (const d of Object.values<any>(r.events?.dividends ?? {})) {
    if (typeof d?.amount === 'number' && typeof d?.date === 'number') h.dividends.push({ date: day(d.date), amount: d.amount });
  }
  for (const s of Object.values<any>(r.events?.splits ?? {})) {
    const ratio = Number(s?.numerator) / Number(s?.denominator);
    if (typeof s?.date === 'number' && ratio > 0 && Number.isFinite(ratio)) h.splits.push({ date: day(s.date), ratio });
  }
  h.dividends.sort((a, b) => a.date.localeCompare(b.date));
  h.splits.sort((a, b) => a.date.localeCompare(b.date));
  return h;
}

/** Daily history from `from` (YYYY-MM-DD) to now. Retries throttling; null if Yahoo has no such symbol. */
export async function fetchHistory(symbol: string, from: string, opts: FetchOptions = {}): Promise<History | null> {
  const file = opts.cacheDir ? join(opts.cacheDir, `${safe(symbol)}.json`) : '';
  if (file && existsSync(file)) {
    try {
      const c = JSON.parse(readFileSync(file, 'utf8'));
      if (c.from <= from && Date.now() - c.fetchedAt < (opts.maxAgeMs ?? 0)) return c.history;
    } catch {
      /* unreadable cache: fetch again */
    }
  }
  const url = `${CHART}/${encodeURIComponent(symbol)}?period1=${unix(from)}&period2=${Math.floor(Date.now() / 1000) + 86_400}&interval=1d&events=div%2Csplit`;
  for (let attempt = 1; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      if (attempt >= 4) throw e;
    }
    if (res?.ok) {
      const history = parseChart(symbol, await res.json());
      if (history && file) {
        mkdirSync(opts.cacheDir as string, { recursive: true });
        writeFileSync(file, JSON.stringify({ fetchedAt: Date.now(), from, history }));
      }
      return history;
    }
    await res?.body?.cancel();
    if (res?.status === 404) return null;
    if (attempt >= 4) throw new Error(`Yahoo ${symbol}: HTTP ${res?.status ?? 'no answer'}`);
    await sleep(1500 * 2 ** attempt);
  }
}

/** NSE's cash session closes at 15:30 India time; allow an hour for the day's final figures. */
export const SESSION_DONE_MINUTES = 16 * 60 + 30;

/**
 * Drops the last bar of an Indian series while its day is still being traded: a bar dated today, before the close
 * has settled, holds a half-day's prices. Series in other time zones are left alone (they're read a day late anyway).
 */
export function dropIncompleteBar(h: History, now: Date = new Date()): History {
  const n = istNow(now);
  if (h.tz !== 'Asia/Kolkata' || h.dates.at(-1) !== n.date || n.minutes >= SESSION_DONE_MINUTES) return h;
  const cut = h.dates.length - 1;
  return {
    ...h,
    dates: h.dates.slice(0, cut),
    open: h.open.slice(0, cut),
    high: h.high.slice(0, cut),
    low: h.low.slice(0, cut),
    close: h.close.slice(0, cut),
    adj: h.adj.slice(0, cut),
    volume: h.volume.slice(0, cut),
  };
}
