import type { Asset, Indicators } from '../types.ts';

/** Average of the last `n` values at each point from the `n`th on; NaN while any value in the window is NaN. */
export function rollingMean(xs: number[], n: number): number[] {
  const out = new Array<number>(xs.length).fill(NaN);
  let s = 0;
  let bad = 0;
  for (let i = 0; i < xs.length; i++) {
    if (Number.isFinite(xs[i])) s += xs[i];
    else bad++;
    if (i >= n) {
      if (Number.isFinite(xs[i - n])) s -= xs[i - n];
      else bad--;
    }
    if (i >= n - 1 && bad === 0) out[i] = s / n;
  }
  return out;
}

/** Sample standard deviation over the last `n` values; NaN while any value in the window is NaN. */
export function rollingStd(xs: number[], n: number): number[] {
  const out = new Array<number>(xs.length).fill(NaN);
  let s = 0;
  let s2 = 0;
  let bad = 0;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (Number.isFinite(x)) {
      s += x;
      s2 += x * x;
    } else bad++;
    if (i >= n) {
      const y = xs[i - n];
      if (Number.isFinite(y)) {
        s -= y;
        s2 -= y * y;
      } else bad--;
    }
    if (i >= n - 1 && bad === 0) out[i] = Math.sqrt(Math.max(0, (s2 - (s * s) / n) / (n - 1)));
  }
  return out;
}

/** Highest value over the last `n` (including this one); NaN until `n` finite values have been seen in a row. */
export function rollingMax(xs: number[], n: number): number[] {
  const out = new Array<number>(xs.length).fill(NaN);
  const dq: number[] = [];
  let run = 0;
  for (let i = 0; i < xs.length; i++) {
    if (!Number.isFinite(xs[i])) {
      dq.length = 0;
      run = 0;
      continue;
    }
    run++;
    while (dq.length && xs[dq[dq.length - 1]] <= xs[i]) dq.pop();
    dq.push(i);
    if (dq[0] <= i - n) dq.shift();
    if (run >= n) out[i] = xs[dq[0]];
  }
  return out;
}

/** Change over `k` days: x[t] ÷ x[t−k] − 1; NaN where either is missing. */
export function change(xs: number[], k: number): number[] {
  return xs.map((x, t) => (t >= k && Number.isFinite(x) && Number.isFinite(xs[t - k]) && xs[t - k] > 0 ? x / xs[t - k] - 1 : NaN));
}

/** x[t] − x[t−k]. */
export function diff(xs: number[], k: number): number[] {
  return xs.map((x, t) => (t >= k ? x - xs[t - k] : NaN));
}

export const TRADING_DAYS = 252;

/** The readings the stock rules use, computed once per asset over its whole history. */
export function indicators(a: Pick<Asset, 'close' | 'adj' | 'volume'>): Indicators {
  const n = a.adj.length;
  const logRet = a.adj.map((x, t) => (t > 0 && Number.isFinite(x) && Number.isFinite(a.adj[t - 1]) ? Math.log(x / a.adj[t - 1]) : NaN));
  const valueTraded = a.close.map((c, t) => (Number.isFinite(c) ? c * a.volume[t] : NaN));
  const at = (t: number, k: number) => (t >= k ? a.adj[t - k] : NaN);
  const ratio = (num: number, den: number) => (Number.isFinite(num) && Number.isFinite(den) && den > 0 ? num / den - 1 : NaN);
  const high = rollingMax(a.adj, TRADING_DAYS);
  return {
    sma50: rollingMean(a.adj, 50),
    sma200: rollingMean(a.adj, 200),
    mom121: Array.from({ length: n }, (_, t) => ratio(at(t, 21), at(t, 252))),
    mom61: Array.from({ length: n }, (_, t) => ratio(at(t, 21), at(t, 126))),
    ret1m: Array.from({ length: n }, (_, t) => ratio(a.adj[t], at(t, 21))),
    vol60: rollingStd(logRet, 60).map((s) => s * Math.sqrt(TRADING_DAYS)),
    adv20: rollingMean(valueTraded, 20),
    drawdown: a.adj.map((x, t) => ratio(x, high[t])),
  };
}
