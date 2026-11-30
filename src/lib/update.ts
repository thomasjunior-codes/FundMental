/**
 * The daily price update: brings a snapshot's prices up to the last trading day without re-reading the company
 * filings. For every stock and ETF it reads about a year of daily prices and works out the close, lows, 200-day
 * average, 7-day move and technical score, and moves PE, market cap and dividend yield with the price (earnings
 * and dividends don't change between results). It also redraws the Nifty, VIX, crude, rupee and gold charts.
 *
 * The app runs it on the phone every few hours (src/live.ts); `npm run update` runs it on a computer.
 * Prices come from Yahoo's chart API, which needs no key or session. Pure apart from the `getChart` it's given.
 */
import { goldInRupees } from './macro.ts';
import { changeOverDays, closeOn, priceStats, rollingMean, sinceLastBreak, tradedValue, type Bar } from './prices.ts';
import { techScore } from './technical.ts';
import type { Etf, Excluded, NiftyTrend, NiftyValuation, Series, Snapshot, Stock } from './types.ts';

/** Daily bars for a Yahoo symbol over a range ("1y", "2y"); empty or null when it couldn't be read. */
export type GetChart = (yahooSymbol: string, range: string) => Promise<Bar[] | null>;

export interface Progress {
  done: number;
  total: number;
  /** Which part is being read. */
  stage: 'macro' | 'stocks' | 'others' | 'etfs';
}

const DAY = 86_400_000;
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** The yahoo symbol for an NSE ticker. */
export const nse = (symbol: string): string => `${symbol}.NS`;

/**
 * How much the price moved since the snapshot's date: today's close ÷ the close on `since`. Null when the bars don't
 * reach back that far, or when a split the source hasn't adjusted for sits in between (PE can't be carried across).
 */
export function moveSince(bars: Bar[], since: string): number | null {
  if (!bars.length) return null;
  const base = closeOn(bars, since);
  if (!base) return null;
  const usable = sinceLastBreak(bars);
  if (usable[0].date > since) return null;
  return bars[bars.length - 1].close / base;
}

/** Fields of a stock in the screen after a day's prices. */
export function updateStock(s: Stock, bars: Bar[], since: string): Stock {
  const stats = priceStats(bars);
  if (!stats) return s;
  const move = moveSince(bars, since);
  const out: Stock = {
    ...s,
    close: stats.close,
    low52: stats.low52,
    low26: stats.low26,
    low4: stats.low4,
    sma200: stats.sma200,
    priceDate: stats.asOf,
    chg1d: round(changeOverDays(bars, 1) ?? lastMove(bars)),
    chg7d: round(changeOverDays(bars, 7)),
    tech: techScore(bars),
  };
  if (move != null) {
    out.pe = r2(s.pe * move);
    out.marketCap = Math.round(s.marketCap * move);
    out.divYield = r2(s.divYield / move);
  }
  return out;
}

/** A filtered-out stock: PE and market cap move with the price; 7-day move and technical score. */
export function updateExcluded(x: Excluded, bars: Bar[], since: string): Excluded {
  if (!bars.length) return x;
  const move = moveSince(bars, since);
  return {
    ...x,
    ...(move != null ? { pe: r2(x.pe * move), marketCap: Math.round(x.marketCap * move) } : {}),
    priceDate: bars[bars.length - 1].date,
    chg1d: round(lastMove(bars)),
    chg7d: round(changeOverDays(bars, 7)),
    tech: techScore(bars),
  };
}

/** An ETF: price, returns, distance from the 52-week high, 200-day trend and liquidity. iNAV moves with the price. */
export function updateEtf(e: Etf, bars: Bar[], since: string): Etf {
  const stats = priceStats(bars);
  if (!stats) return e;
  const usable = sinceLastBreak(bars);
  const yearAgo = new Date(Date.parse(stats.asOf) - 364 * DAY).toISOString().slice(0, 10);
  const year = usable.filter((b) => b.date > yearAgo);
  const high = Math.max(...year.map((b) => b.high ?? b.close));
  const move = moveSince(bars, since);
  const pctOr = (v: number | null, old: number | null) => (v == null ? old : r1(v * 100));
  return {
    ...e,
    price: stats.close,
    inav: e.inav != null && move != null ? r4(e.inav * move) : e.inav,
    return7d: pctOr(changeOverDays(usable, 7), null),
    return30d: pctOr(changeOverDays(usable, 30), e.return30d),
    return1y: pctOr(changeOverDays(usable, 364), e.return1y),
    offHigh: high > 0 ? r1((1 - stats.close / high) * 100) : e.offHigh,
    vs200: stats.sma200 ? r1((stats.close / stats.sma200 - 1) * 100) : null,
    tradedValue: tradedValue(bars) ?? e.tradedValue,
  };
}

const round = (n: number | null) => (n == null ? null : r4(n));
const lastMove = (bars: Bar[]) => (bars.length >= 2 ? bars[bars.length - 1].close / bars[bars.length - 2].close - 1 : null);

export const toSeries = (bars: Bar[], digits: number): Series => ({
  dates: bars.map((b) => b.date),
  values: bars.map((b) => Number(b.close.toFixed(digits))),
});

/** About a year of Nifty 50 closes with the 200-session average on each day, from two years of prices. */
export function niftyTrendFrom(bars: Bar[]): NiftyTrend | null {
  const sma = rollingMean(bars.map((b) => b.close), 200);
  if (!sma.length) return null;
  const tail = bars.slice(199).slice(-250);
  return {
    dates: tail.map((b) => b.date),
    close: tail.map((b) => Math.round(b.close)),
    sma200: sma.slice(-tail.length).map((v) => Math.round(v)),
  };
}

/**
 * Nifty PE, PB and yield carried past the last day niftyindices.com reported, by the index's own moves: over days
 * or weeks earnings barely change, so PE moves with the price. Marked as estimated from that day.
 */
export function extendValuation(v: NiftyValuation | null, nifty: Bar[]): NiftyValuation | null {
  if (!v || !v.dates.length || !nifty.length) return v;
  // Start from the last reported (not estimated) day.
  const lastReal = v.estimatedAfter ?? v.dates[v.dates.length - 1];
  const keep = v.dates.findIndex((d) => d > lastReal);
  const cut = keep < 0 ? v.dates.length : keep;
  const base = closeOn(nifty, lastReal);
  const later = nifty.filter((b) => b.date > lastReal);
  if (!base || !later.length) return { ...v, dates: v.dates.slice(0, cut), pe: v.pe.slice(0, cut), pb: v.pb.slice(0, cut), dy: v.dy.slice(0, cut) };
  const [pe, pb, dy] = [v.pe[cut - 1], v.pb[cut - 1], v.dy[cut - 1]];
  return {
    dates: [...v.dates.slice(0, cut), ...later.map((b) => b.date)],
    pe: [...v.pe.slice(0, cut), ...later.map((b) => r2((pe * b.close) / base))],
    pb: [...v.pb.slice(0, cut), ...later.map((b) => r2((pb * b.close) / base))],
    dy: [...v.dy.slice(0, cut), ...later.map((b) => r2((dy * base) / b.close))],
    estimatedAfter: lastReal,
  };
}

/** Runs `fn` over `items`, `limit` at a time, keeping order. */
async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>, onDone: () => void): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
      onDone();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export interface UpdateOptions {
  getChart: GetChart;
  /** Requests at once. */
  parallel?: number;
  onProgress?: (p: Progress) => void;
  /** Called with the snapshot once the macro charts and the screen's stocks are in, before the rest. */
  onPartial?: (snap: Snapshot) => void;
}

/**
 * A copy of `snap` with today's prices. Anything that can't be read keeps its last value, so a failed or partial
 * update never makes the page worse. Throws only if nothing at all could be read (no connection).
 */
export async function updateSnapshot(snap: Snapshot, opts: UpdateOptions): Promise<Snapshot> {
  const since = snap.asOf;
  const parallel = opts.parallel ?? 6;
  const total = 5 + snap.stocks.length + snap.excluded.length + (snap.etfs?.length ?? 0);
  let done = 0;
  let read = 0;
  const tick = (stage: Progress['stage']) => () => opts.onProgress?.({ done: ++done, total, stage });
  const get = async (sym: string, range: string) => {
    const bars = await opts.getChart(sym, range).catch(() => null);
    if (bars?.length) read++;
    return bars ?? [];
  };

  // Macro first: small, and it tells us quickly whether there's a connection at all.
  const macroSyms: [string, string][] = [['^NSEI', '2y'], ['^INDIAVIX', '1y'], ['BZ=F', '1y'], ['INR=X', '1y'], ['GC=F', '1y']];
  const [nifty, vix, brent, inr, gold] = await pool(macroSyms, parallel, ([s, r]) => get(s, r), tick('macro'));
  const macro = { ...snap.macro };
  const fresh = (bars: Bar[], old: Series, digits: number) => (bars.length > 20 ? toSeries(bars, digits) : old);
  macro.vix = fresh(vix, macro.vix, 2);
  macro.brent = fresh(brent, macro.brent, 2);
  macro.usdinr = fresh(inr, macro.usdinr, 3);
  if (gold.length > 20) macro.gold = goldInRupees(toSeries(gold, 2), macro.usdinr);
  if (nifty.length > 220) {
    macro.nifty = niftyTrendFrom(nifty) ?? macro.nifty;
    macro.niftyValuation = extendValuation(macro.niftyValuation, nifty);
  }

  const stocks = await pool(snap.stocks, parallel, async (s) => updateStock(s, await get(nse(s.symbol), '1y'), since), tick('stocks'));
  if (!read) throw new Error('Couldn’t reach the price service. Check the connection and try again.');
  const latest = (dates: (string | undefined)[]) => dates.reduce<string>((a, d) => (d && d > a ? d : a), snap.asOf);
  const asOf = latest(stocks.map((s) => s.priceDate));
  const partial: Snapshot = { ...snap, asOf, stocks, macro, liveAt: new Date().toISOString() };
  opts.onPartial?.(partial);

  const excluded = await pool(snap.excluded, parallel, async (x) => updateExcluded(x, await get(nse(x.symbol), '1y'), since), tick('others'));
  const etfs = await pool(snap.etfs ?? [], parallel, async (e) => updateEtf(e, await get(nse(e.symbol), '1y'), since), tick('etfs'));
  return { ...partial, excluded, etfs, liveAt: new Date().toISOString() };
}
