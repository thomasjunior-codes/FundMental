/**
 * Valuation and future-proofing: from the stocks that already pass the screen, the ones that are both reasonably
 * priced and built to last. "Valuation" is the long-term score's valuation pillar (PE, Graham's PE × P/B, dividend
 * yield). "Future-proof" blends the other five pillars: returns and margins that hold up (quality & moat), growth,
 * a balance sheet that can take a bad year, profit that turns into cash, and owners who stay put. A stock needs
 * both, so the two are combined with a harmonic mean, which is dragged down by whichever is weaker.
 * A shortlist to research, not advice.
 */
import type { Fundamentals, Score, Stock } from './types.ts';

/** Share of each non-valuation pillar in the future-proof score; a pillar with no figures is left out and the rest reweighted. */
export const FUTURE_WEIGHTS = { quality: 0.3, growth: 0.2, strength: 0.2, cash: 0.2, owners: 0.1 } as const;
/** Minimum valuation and future-proof scores (out of 10) to qualify. */
export const MIN_VALUE = 5.5;
export const MIN_FUTURE = 6.5;

export interface FuturePick {
  stock: Stock;
  /** Valuation pillar, 0–10. */
  value: number;
  /** Future-proof score, 0–10. */
  future: number;
  /** Harmonic mean of the two, 0–10. */
  total: number;
  /** Short facts behind the scores, strongest first. */
  reasons: string[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** The future-proof score from a stock's pillars; null without quality and growth figures, since it can't be judged without them. */
export function futureProofScore(score: Score | undefined): number | null {
  if (!score) return null;
  const by = new Map(score.pillars.map((p) => [p.key, p.score]));
  if (by.get('quality') == null || by.get('growth') == null) return null;
  let sum = 0;
  let weight = 0;
  for (const [key, w] of Object.entries(FUTURE_WEIGHTS)) {
    const v = by.get(key as keyof typeof FUTURE_WEIGHTS);
    if (v == null) continue;
    sum += v * w;
    weight += w;
  }
  return weight ? r1(sum / weight) : null;
}

/** Harmonic mean: 0 if either is 0, and always at or below the plain average. */
export const harmonic = (a: number, b: number): number => (a <= 0 || b <= 0 ? 0 : (2 * a * b) / (a + b));

const mean = (xs: number[]) => xs.reduce((n, x) => n + x, 0) / xs.length;

function reasons(s: Stock, f: Fundamentals | null): string[] {
  const out: string[] = [];
  if (f?.roce.length) out.push(`ROCE ${mean(f.roce).toFixed(0)}% avg`);
  if (f?.profitCagr != null && f.profitCagr > 0) out.push(`Profit +${f.profitCagr.toFixed(0)}%/yr`);
  else if (f?.revenueCagr != null && f.revenueCagr > 0) out.push(`Sales +${f.revenueCagr.toFixed(0)}%/yr`);
  if (s.de < 0.05) out.push('Almost debt-free');
  else if (f?.interestCover != null && f.interestCover >= 10) out.push(`Interest cover ${f.interestCover >= 100 ? '100+' : f.interestCover.toFixed(0)}×`);
  if (f?.pb != null) {
    const graham = s.pe * f.pb;
    out.push(graham <= 22.5 ? `PE × P/B ${graham.toFixed(0)}` : `P/B ${f.pb.toFixed(1)}`);
  }
  if (f?.cashConversion != null && f.cashConversion >= 0.9) out.push('Profit turns into cash');
  if (s.divYield >= 1.5) out.push(`Yield ${s.divYield.toFixed(1)}%`);
  return out.slice(0, 4);
}

/**
 * The `n` best stocks on valuation and future-proofing together. Loosens both minimums a notch when fewer than four
 * qualify, rather than showing an empty card; `loosened` says so.
 */
export function topValueFuture(stocks: Stock[], n = 8): { picks: FuturePick[]; loosened: boolean } {
  const all = stocks
    .filter((s) => !(s.peNote && /one-off/.test(s.peNote)))
    .map((stock) => {
      const value = stock.score?.pillars.find((p) => p.key === 'value')?.score ?? null;
      const future = futureProofScore(stock.score);
      return value == null || future == null ? null : { stock, value, future, total: r1(harmonic(value, future)), reasons: reasons(stock, stock.fund) };
    })
    .filter((p): p is FuturePick => p != null);
  const take = (dv: number, df: number) => all.filter((p) => p.value >= MIN_VALUE - dv && p.future >= MIN_FUTURE - df);
  let pool = take(0, 0);
  let loosened = false;
  if (pool.length < 4) {
    pool = take(1, 1);
    loosened = true;
  }
  const picks = pool.sort((a, b) => b.total - a.total || b.stock.marketCap - a.stock.marketCap).slice(0, n);
  return { picks, loosened };
}
