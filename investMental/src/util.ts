/** Small numeric and date helpers shared by the engine and the page. No dependencies. */

export const DAY = 86_400_000;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const round = (x: number, d = 2): number => {
  const f = 10 ** d;
  return Math.round(x * f) / f;
};

export const sum = (xs: number[]): number => xs.reduce((n, x) => n + x, 0);
export const mean = (xs: number[]): number => (xs.length ? sum(xs) / xs.length : NaN);

/** Sample standard deviation. */
export function std(xs: number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
}

export function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  return s[lo] + (s[Math.min(s.length - 1, lo + 1)] - s[lo]) * (pos - lo);
}
export const median = (xs: number[]): number => quantile(xs, 0.5);

/** Pearson correlation; NaN with fewer than three pairs or no spread. */
export function corr(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return NaN;
  const ma = mean(a.slice(0, n));
  const mb = mean(b.slice(0, n));
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : NaN;
}

/** Ranks from 1, ties sharing their average rank. */
export function ranks(xs: number[]): number[] {
  const order = xs.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0]);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}

/** Spearman rank correlation. */
export const spearman = (a: number[], b: number[]): number => corr(ranks(a), ranks(b));

/**
 * Z-scores of the finite values (NaN stays NaN), clipped at ±`clip` so one outlier can't dominate a ranking.
 * With no spread every score is 0.
 */
export function zscore(xs: number[], clip = 3): number[] {
  const fin = xs.filter(Number.isFinite);
  const m = mean(fin);
  const s = std(fin);
  return xs.map((x) => (Number.isFinite(x) ? (s > 0 ? Math.max(-clip, Math.min(clip, (x - m) / s)) : 0) : NaN));
}

// ---------- Dates (YYYY-MM-DD strings) ----------

export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

/** The date and minutes-since-midnight in India (UTC+5:30) at `now`. */
export function istNow(now: Date = new Date()): { date: string; minutes: number } {
  const t = new Date(now.getTime() + 5.5 * 3_600_000);
  return { date: t.toISOString().slice(0, 10), minutes: t.getUTCHours() * 60 + t.getUTCMinutes() };
}

/** Index of the last element of ascending `sorted` that is <= `x` (or < `x` with `strict`); -1 if none. */
export function lastIndexAtOrBefore(sorted: string[], x: string, strict = false): number {
  let lo = 0;
  let hi = sorted.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (strict ? sorted[mid] < x : sorted[mid] <= x) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** A repeatable pseudo-random number in [0, 1) from a string (FNV-1a hash), for tests that need a fair coin. */
export function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
}

/** Runs `fn` over `items`, `limit` at a time, keeping order. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** ₹ with Indian grouping and no decimals, for logs: 1234567 → "₹12,34,567". */
export const inr = (n: number): string => `${n < 0 ? '−' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
