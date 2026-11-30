/**
 * Top picks this week: stocks in the screen that look good on both scores right now. A sound business (long-term
 * score), a healthy chart (technical score) and the last seven days' move, blended; with minimums on each score
 * so a great chart can't carry a weak business or the reverse. A shortlist to research, not advice.
 */
import { scale } from './score.ts';
import type { Stock } from './types.ts';

export const WEIGHTS = { fund: 0.45, tech: 0.4, week: 0.15 };
/** Minimum long-term and technical scores to qualify. */
export const MIN_FUND = 6.5;
export const MIN_TECH = 5.5;
/** A 7-day move of −6% scores 0 and +6% scores 10. */
const WEEK_RANGE = 6;

export interface Pick {
  stock: Stock;
  /** Blended rank score out of 10. */
  total: number;
  /** Short reasons, strongest first. */
  reasons: string[];
}

const weekScore = (chg: number | null | undefined) => (chg == null ? 5 : scale(chg * 100, -WEEK_RANGE, WEEK_RANGE));

/** The `n` best picks. Without technical scores (no price history yet) it ranks on the long-term score and the 200-day trend. */
export function topPicks(stocks: Stock[], n = 8): { picks: Pick[]; withTech: boolean } {
  const withTech = stocks.some((s) => s.tech);
  const rank = (s: Stock) => {
    const fund = s.score?.total ?? 0;
    if (withTech) return WEIGHTS.fund * fund + WEIGHTS.tech * (s.tech?.total ?? 0) + WEIGHTS.week * weekScore(s.chg7d);
    const trend = s.sma200 ? scale((s.close / s.sma200 - 1) * 100, -15, 15) : 5;
    return 0.7 * fund + 0.3 * trend;
  };
  const qualifies = (s: Stock, minFund: number, minTech: number) =>
    (s.score?.total ?? 0) >= minFund && (!withTech || (s.tech?.total ?? 0) >= minTech) && !(s.peNote && /one-off/.test(s.peNote));
  let pool = stocks.filter((s) => qualifies(s, MIN_FUND, MIN_TECH));
  // A weak week for the market can leave too few; loosen a notch rather than show an empty card.
  if (pool.length < 4) pool = stocks.filter((s) => qualifies(s, MIN_FUND - 1, MIN_TECH - 1));
  const picks = pool
    .map((stock) => ({ stock, total: Math.round(rank(stock) * 10) / 10, reasons: reasons(stock) }))
    .sort((a, b) => b.total - a.total || b.stock.marketCap - a.stock.marketCap)
    .slice(0, n);
  return { picks, withTech };
}

function reasons(s: Stock): string[] {
  const out: string[] = [];
  const best = s.score?.pillars.filter((p) => (p.score ?? 0) >= 8).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  if (best) out.push(`Strong ${best.name.toLowerCase()}`);
  out.push(...(s.tech?.notes ?? []).slice(0, 3));
  if (!s.tech && s.sma200) out.push(s.close >= s.sma200 ? 'Above 200 DMA' : 'Below 200 DMA');
  return out;
}

/** "20–26 Oct" for the seven days ending `asOf` (YYYY-MM-DD). */
export function weekLabel(asOf: string): string {
  const end = new Date(`${asOf}T00:00:00Z`);
  const start = new Date(end.getTime() - 6 * 86_400_000);
  const mon = (d: Date) => d.toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
  return start.getUTCMonth() === end.getUTCMonth()
    ? `${start.getUTCDate()}–${end.getUTCDate()} ${mon(end)}`
    : `${start.getUTCDate()} ${mon(start)} – ${end.getUTCDate()} ${mon(end)}`;
}
