import type { RepoChange, Series } from './types.ts';

const DAY = 86_400_000;

/** Change from the last value on or before `days` ago to the latest value (0.01 = +1%); null without enough history. */
export function changeOver(series: Series, days: number): number | null {
  const n = series.dates.length;
  if (n < 2) return null;
  const from = Date.parse(series.dates[n - 1]) - days * DAY;
  for (let i = n - 2; i >= 0; i--) {
    if (Date.parse(series.dates[i]) <= from) return series.values[n - 1] / series.values[i] - 1;
  }
  return null;
}

export type RupeeSignal = 'dollar-up' | 'dollar-down' | 'steady';

/** A move under half a percent in a month counts as steady. */
export const RUPEE_STEADY = 0.005;

/** Which way the dollar moved against the rupee over the last month. */
export function rupeeSignal(usdinr: Series): RupeeSignal {
  const m1 = changeOver(usdinr, 30);
  if (m1 == null || Math.abs(m1) < RUPEE_STEADY) return 'steady';
  return m1 > 0 ? 'dollar-up' : 'dollar-down';
}

export type RepoTrend = 'up' | 'down' | 'hold';

export interface RepoView {
  current: number;
  trend: RepoTrend;
  /** The most recent change, if the history has one. */
  last: { date: string; bps: number } | null;
}

/** After a year with no change, the trend reads as on hold. */
const HOLD_AFTER_DAYS = 365;

/** Trend is the direction of the latest change, unless the rate has sat still for a year. */
export function repoView(history: RepoChange[], current: number, today: string): RepoView {
  const n = history.length;
  if (n < 2) return { current, trend: 'hold', last: null };
  const prev = history[n - 2];
  const latest = history[n - 1];
  const bps = Math.round((latest.rate - prev.rate) * 100);
  const stale = Date.parse(today) - Date.parse(latest.date) > HOLD_AFTER_DAYS * DAY;
  const trend: RepoTrend = stale || bps === 0 ? 'hold' : bps > 0 ? 'up' : 'down';
  return { current, trend, last: { date: latest.date, bps } };
}

export type Move = 'up' | 'down' | 'steady';

/** Which way `series` moved over `days`: a change smaller than `threshold` (0.05 = 5%) is steady. */
export function moveOver(series: Series, days: number, threshold: number): Move {
  const c = changeOver(series, days);
  if (c == null || Math.abs(c) < threshold) return 'steady';
  return c > 0 ? 'up' : 'down';
}

/** Share of `values` strictly below `v` (0 to 1). */
export function percentileRank(values: number[], v: number): number {
  if (!values.length) return 0;
  return values.filter((x) => x < v).length / values.length;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type Valuation = 'cheap' | 'fair' | 'expensive';

/** Bottom quarter of its own history is cheap, top quarter expensive. */
export const valuationOf = (rank: number): Valuation => (rank < 0.25 ? 'cheap' : rank > 0.75 ? 'expensive' : 'fair');

export type Mood = 'calm' | 'normal' | 'nervous';

/** India VIX bands: under 13 calm, over 20 nervous. */
export const vixMood = (vix: number): Mood => (vix < 13 ? 'calm' : vix > 20 ? 'nervous' : 'normal');

/** Grams in a troy ounce. */
const OZ_G = 31.1035;

/**
 * Gold in rupees per 10 g from the dollar price per troy ounce, using the rupee rate on the same day
 * (or the closest day before it).
 */
export function goldInRupees(goldUsd: Series, usdinr: Series): Series {
  const out: Series = { dates: [], values: [] };
  let j = 0;
  for (let i = 0; i < goldUsd.dates.length; i++) {
    const d = goldUsd.dates[i];
    while (j + 1 < usdinr.dates.length && usdinr.dates[j + 1] <= d) j++;
    if (!usdinr.dates.length || usdinr.dates[j] > d) continue;
    out.dates.push(d);
    out.values.push(Math.round((goldUsd.values[i] * usdinr.values[j] * 10) / OZ_G));
  }
  return out;
}
