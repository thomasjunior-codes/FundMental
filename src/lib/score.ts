/**
 * A long-term (5–10 year) fundamental score out of 10, in the Graham/Buffett tradition: a durable, high-return
 * business, growing, with a strong balance sheet, real cash earnings, honest owners, bought at a sensible price.
 * Each pillar is scored 0–10 from reported figures and explained in a sentence; the total is their weighted average.
 * It is a rules-based screen, not a judgement on management or competitive position.
 */
import type { Fundamentals, Pillar, PillarKey, Score } from './types.ts';

export interface ScoreInput {
  pe: number;
  de: number;
  sector: string;
  promoter: number | null;
  promoterChange: number | null;
  /** Price-based yield where known (stocks in the screen); otherwise the statement-based one is used. */
  divYield?: number | null;
  fund: Fundamentals | null;
}

export const PILLARS: { key: PillarKey; name: string; weight: number }[] = [
  { key: 'quality', name: 'Quality & moat', weight: 0.25 },
  { key: 'value', name: 'Valuation', weight: 0.2 },
  { key: 'growth', name: 'Growth', weight: 0.15 },
  { key: 'strength', name: 'Financial strength', weight: 0.15 },
  { key: 'cash', name: 'Cash quality', weight: 0.15 },
  { key: 'owners', name: 'Shareholders', weight: 0.1 },
];

/** Graham's ceiling for PE × P/B. */
export const GRAHAM_PE_PB = 22.5;

/** 0 at `zero`, 10 at `ten`, straight line between, clamped. `ten` can be below `zero` (lower is better). */
export const scale = (x: number, zero: number, ten: number): number => Math.min(10, Math.max(0, ((x - zero) / (ten - zero)) * 10));

/** Weighted average of the parts that have a value; null if none do. */
function blend(parts: [number | null, number][]): number | null {
  const have = parts.filter(([v]) => v != null) as [number, number][];
  const w = have.reduce((n, [, wt]) => n + wt, 0);
  return w ? have.reduce((n, [v, wt]) => n + v * wt, 0) / w : null;
}

const pct = (x: number, d = 1) => `${x.toFixed(d)}%`;
const mean = (xs: number[]) => xs.reduce((n, x) => n + x, 0) / xs.length;
const NO_DATA = 'No annual statements to judge this by.';

function quality(f: Fundamentals | null): [number | null, string] {
  if (!f || !f.roce.length) return [null, NO_DATA];
  const avg = mean(f.roce);
  const strong = f.roce.filter((r) => r >= 15).length;
  let cv: number | null = null;
  if (f.margin.length >= 3 && mean(f.margin) > 0) {
    const m = mean(f.margin);
    cv = Math.sqrt(mean(f.margin.map((x) => (x - m) ** 2))) / m;
  }
  const score = blend([
    [scale(avg, 8, 25), 0.5],
    [(strong / f.roce.length) * 10, 0.25],
    [cv == null ? null : scale(cv, 0.5, 0.1), 0.25],
  ]);
  const margins = f.margin.length
    ? ` Operating margin ${cv != null && cv <= 0.2 ? 'steady' : 'uneven'} at ${pct(Math.min(...f.margin), 0)}–${pct(Math.max(...f.margin), 0)}.`
    : '';
  const roe = f.roe != null ? ` ROE ${pct(f.roe, 0)}.` : '';
  const verdict =
    avg >= 20 ? 'high, lasting returns that suggest a competitive edge' : avg >= 15 ? 'solid returns on capital' : avg >= 10 ? 'middling returns on capital' : 'thin returns on capital';
  return [score, `ROCE averaged ${pct(avg, 0)} over ${f.span} (15%+ in ${strong} of ${f.roce.length} years): ${verdict}.${margins}${roe}`];
}

function growth(f: Fundamentals | null): [number | null, string] {
  if (!f || (f.revenueCagr == null && f.profitCagr == null)) return [null, f ? 'Too few years, or a loss year, to measure growth.' : NO_DATA];
  const say = (what: string, g: number | null) => (g == null ? `${what} growth can’t be measured (a loss or missing year)` : `${what} ${g >= 0 ? 'grew' : 'shrank'} ${pct(Math.abs(g))} a year`);
  const score = blend([
    [f.revenueCagr == null ? null : scale(f.revenueCagr, 0, 15), 0.5],
    [f.profitCagr == null ? null : scale(f.profitCagr, 0, 18), 0.5],
  ]);
  return [score, `${say('Revenue', f.revenueCagr)} and ${say('profit', f.profitCagr)} over ${f.span}.`];
}

function strength(de: number, f: Fundamentals | null): [number | null, string] {
  const cover = f?.interestCover;
  const noInterest = f != null && cover == null;
  const score = blend([
    [scale(de, 0.5, 0), 0.4],
    [noInterest ? 10 : cover == null ? null : scale(cover, 2, 15), 0.3],
    [f?.currentRatio == null ? null : scale(f.currentRatio, 0.8, 2), 0.3],
  ]);
  const parts = [`Debt to equity ${de.toFixed(2)}`];
  if (noInterest) parts.push('no interest cost');
  else if (cover != null) parts.push(`profit covers interest ${cover >= 100 ? '100+' : cover.toFixed(0)}×`);
  if (f?.currentRatio != null) parts.push(`current assets ${f.currentRatio.toFixed(1)}× current liabilities`);
  return [score, `${parts.join('; ')}.`];
}

function cash(f: Fundamentals | null, financial: boolean): [number | null, string] {
  if (financial) return [null, 'Not scored for financial companies: their cash flow swings with money lent or held for clients.'];
  if (!f || (f.cashConversion == null && !f.fcfYears)) return [null, f ? 'Not enough cash-flow figures.' : NO_DATA];
  const score = blend([
    [f.cashConversion == null ? null : scale(f.cashConversion, 0.5, 1.1), 0.6],
    [f.fcfYears ? (f.fcfPositive / f.fcfYears) * 10 : null, 0.4],
  ]);
  const parts: string[] = [];
  if (f.cashConversion != null) parts.push(`Operating cash flow was ${pct(f.cashConversion * 100, 0)} of reported profit over the last three years`);
  if (f.fcfYears) parts.push(`free cash flow was positive in ${f.fcfPositive} of ${f.fcfYears} years`);
  return [score, `${parts.join('; ')}.`];
}

function value(pe: number, dy: number | null, f: Fundamentals | null): [number | null, string] {
  const pb = f?.pb ?? null;
  const graham = pb == null ? null : pe * pb;
  const score = blend([
    [scale(pe, 20, 8), 0.45],
    [graham == null ? null : scale(graham, 45, 15), 0.35],
    [dy == null ? null : scale(dy, 0, 4), 0.2],
  ]);
  const parts = [`PE ${pe.toFixed(1)}`];
  if (graham != null) {
    parts.push(`P/B ${(pb as number).toFixed(1)}, so PE × P/B is ${graham.toFixed(0)} (Graham’s ceiling is ${GRAHAM_PE_PB}${graham <= GRAHAM_PE_PB ? ', met' : ''})`);
  }
  if (dy != null) parts.push(`dividend yield ${pct(dy)}`);
  return [score, `${parts.join('; ')}.`];
}

function owners(promoter: number | null, change: number | null, f: Fundamentals | null): [number | null, string] {
  const dilution = f?.dilution ?? null;
  const score = blend([
    [promoter == null ? null : scale(promoter, 40, 65), 0.4],
    [change == null ? null : scale(change, -3, 1), 0.3],
    [dilution == null ? null : scale(dilution, 10, 0), 0.3],
  ]);
  if (score == null) return [null, 'No ownership figures.'];
  const parts: string[] = [];
  if (promoter != null) {
    const moved = change == null || Math.abs(change) < 0.25 ? 'about the same as a year ago' : `${change > 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(1)} points in a year`;
    parts.push(`Promoters own ${pct(promoter)}, ${moved}`);
  }
  if (dilution != null) parts.push(Math.abs(dilution) < 1 ? `share count flat over ${f!.span}` : `share count ${dilution > 0 ? 'up' : 'down'} ${pct(Math.abs(dilution))} over ${f!.span}`);
  return [score, `${parts.join('; ')}.`];
}

export function band(total: number): Score['band'] {
  return total >= 8 ? 'strong' : total >= 6.5 ? 'good' : total >= 5 ? 'fair' : 'weak';
}

export function scoreStock(s: ScoreInput): Score {
  const f = s.fund;
  const results: Record<PillarKey, [number | null, string]> = {
    quality: quality(f),
    value: value(s.pe, s.divYield ?? f?.dividendYield ?? null, f),
    growth: growth(f),
    strength: strength(s.de, f),
    cash: cash(f, s.sector === 'Financial Services'),
    owners: owners(s.promoter, s.promoterChange, f),
  };
  const pillars: Pillar[] = PILLARS.map((p) => {
    const [score, why] = results[p.key];
    return { ...p, score: score == null ? null : Math.round(score * 10) / 10, why };
  });
  const total = Math.round((blend(pillars.map((p) => [p.score, p.weight])) ?? 0) * 10) / 10;
  return { total, band: band(total), pillars };
}
