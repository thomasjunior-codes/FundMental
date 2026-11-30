// Builds small synthetic markets for the tests: seeded random walks, so every run is the same.
import { derive } from '../src/fund/derive.ts';
import type { Asset, MacroKey, Meta, Panel } from '../src/types.ts';
import { hash01 } from '../src/util.ts';

/** Weekdays from `start`, `n` of them. */
export function weekdays(start: string, n: number): string[] {
  const out: string[] = [];
  let d = new Date(`${start}T00:00:00Z`);
  while (out.length < n) {
    if (d.getUTCDay() % 6 !== 0) out.push(d.toISOString().slice(0, 10));
    d = new Date(d.getTime() + 86_400_000);
  }
  return out;
}

/** A seeded walk: `drift` and `vol` are daily; `seed` picks the path. */
export function walk(n: number, start: number, drift: number, vol: number, seed: string): number[] {
  const out: number[] = [];
  let x = start;
  for (let i = 0; i < n; i++) {
    x *= 1 + drift + vol * (hash01(`${seed}|${i}`) - 0.5) * 3.4;
    out.push(x);
  }
  return out;
}

export interface Spec {
  symbol: string;
  sector?: string;
  cls?: Meta['cls'];
  drift?: number;
  vol?: number;
  start?: number;
  volume?: number;
  /** Replaces the price path entirely. */
  path?: number[];
}

export function asset(dates: string[], s: Spec): Asset {
  const px = s.path ?? walk(dates.length, s.start ?? 100, s.drift ?? 0.0005, s.vol ?? 0.01, s.symbol);
  return {
    symbol: s.symbol,
    name: `${s.symbol} Ltd`,
    sector: s.sector ?? 'Industrials',
    cls: s.cls ?? 'stock',
    open: px.map((x, i) => (i ? px[i - 1] * 1.001 : x)),
    close: px,
    adj: px,
    volume: px.map(() => s.volume ?? 5_000_000),
    traded: px.map(() => true),
    div: px.map(() => 0),
    split: px.map(() => 1),
  };
}

/** A panel of `n` days with the given stocks, a benchmark ETF, a gold ETF, and calm macro series. */
export function panel(n: number, specs: Spec[], macro: Partial<Record<MacroKey, number[]>> = {}): Panel {
  const dates = weekdays('2015-01-05', n);
  const assets = new Map<string, Asset>();
  const all: Spec[] = [{ symbol: 'NIFTYBEES', cls: 'equity-etf', drift: 0.0004, vol: 0.008, start: 100 }, { symbol: 'GOLDBEES', cls: 'gold-etf', drift: 0.0002, vol: 0.006, start: 30 }, ...specs];
  for (const s of all) assets.set(s.symbol, asset(dates, s));
  const flat = (v: number) => dates.map(() => v);
  return {
    dates,
    assets,
    macro: {
      nifty: macro.nifty ?? walk(n, 8000, 0.0004, 0.008, 'nifty'),
      vix: macro.vix ?? flat(14),
      usdinr: macro.usdinr ?? flat(65),
      brent: macro.brent ?? flat(60),
      spx: macro.spx ?? walk(n, 2000, 0.0004, 0.008, 'spx'),
      us10y: macro.us10y ?? flat(2.5),
      dxy: macro.dxy ?? flat(95),
    },
    sectorIdx: {},
  };
}

export const derived = derive;
