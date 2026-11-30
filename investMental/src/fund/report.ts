import type { NavRow, Trade } from '../types.ts';
import { mean, round, std } from '../util.ts';

/** Daily returns of a value series. */
export const dailyReturns = (values: number[]): number[] => values.slice(1).map((v, i) => v / values[i] - 1);

/** How far below its running peak a value series is at each point (0 at a new high, −0.2 = 20% down). */
export function drawdownSeries(values: number[]): number[] {
  let peak = -Infinity;
  return values.map((v) => {
    peak = Math.max(peak, v);
    return v / peak - 1;
  });
}

export interface Side {
  totalReturn: number;
  /** Compound annual growth; null under a year, where annualising would mislead. */
  cagr: number | null;
  volatility: number;
  sharpe: number | null;
  maxDrawdown: number;
  worstDay: number;
  bestDay: number;
}

export interface Performance {
  start: string;
  end: string;
  years: number;
  fund: Side;
  bench: Side;
  /** Fund return minus the index fund's, over the whole period (percentage points as a decimal). */
  excess: number;
  beta: number | null;
  correlation: number | null;
  /** Share of days the fund beat the index fund. */
  hitDays: number;
  /** Return captured in the index fund's up days and down days (1 = same). */
  upCapture: number | null;
  downCapture: number | null;
}

function side(values: number[], years: number, rf: number): Side {
  const r = dailyReturns(values);
  const vol = std(r) * Math.sqrt(252);
  const total = values.at(-1)! / values[0] - 1;
  return {
    totalReturn: total,
    cagr: years >= 1 ? (1 + total) ** (1 / years) - 1 : null,
    volatility: vol,
    sharpe: r.length >= 20 && vol > 0 ? ((mean(r) - rf / 252) * 252) / vol : null,
    maxDrawdown: Math.min(0, ...drawdownSeries(values)),
    worstDay: Math.min(...r),
    bestDay: Math.max(...r),
  };
}

/** Compares the fund with its index fund over `rows`. Needs at least two rows. */
export function performance(rows: NavRow[], riskFree = 0.05): Performance | null {
  if (rows.length < 2) return null;
  const fund = rows.map((r) => r.nav);
  const bench = rows.map((r) => r.bench);
  const years = (Date.parse(rows.at(-1)!.date) - Date.parse(rows[0].date)) / (365.25 * 86_400_000);
  const [rf, rb] = [dailyReturns(fund), dailyReturns(bench)];
  const mb = mean(rb);
  const mf = mean(rf);
  let [cov, varb, sab, saa, sbb] = [0, 0, 0, 0, 0];
  rf.forEach((x, i) => {
    cov += (x - mf) * (rb[i] - mb);
    varb += (rb[i] - mb) ** 2;
    sab += (x - mf) * (rb[i] - mb);
    saa += (x - mf) ** 2;
    sbb += (rb[i] - mb) ** 2;
  });
  const ups = rb.map((x, i) => [x, rf[i]] as const).filter(([b]) => b > 0);
  const downs = rb.map((x, i) => [x, rf[i]] as const).filter(([b]) => b < 0);
  const capture = (xs: (readonly [number, number])[]) => (xs.length && mean(xs.map(([b]) => b)) ? mean(xs.map(([, f]) => f)) / mean(xs.map(([b]) => b)) : null);
  const fs = side(fund, years, riskFree);
  const bs = side(bench, years, riskFree);
  return {
    start: rows[0].date,
    end: rows.at(-1)!.date,
    years,
    fund: fs,
    bench: bs,
    excess: fs.totalReturn - bs.totalReturn,
    beta: varb > 0 ? cov / varb : null,
    correlation: saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null,
    hitDays: rf.filter((x, i) => x > rb[i]).length / rf.length,
    upCapture: capture(ups),
    downCapture: capture(downs),
  };
}

export interface Period {
  /** "2026" or "2026-11". */
  label: string;
  fund: number;
  bench: number;
  /** The first or last period may be partial. */
  partial: boolean;
}

/** Calendar-year or calendar-month returns of the fund and the index fund. The first period starts from the first row. */
export function periodReturns(rows: NavRow[], by: 'year' | 'month'): Period[] {
  const key = (d: string) => (by === 'year' ? d.slice(0, 4) : d.slice(0, 7));
  const out: Period[] = [];
  let startF = rows[0]?.nav;
  let startB = rows[0]?.bench;
  rows.forEach((r, i) => {
    const last = i === rows.length - 1 || key(rows[i + 1].date) !== key(r.date);
    if (!last) return;
    out.push({ label: key(r.date), fund: r.nav / startF - 1, bench: r.bench / startB - 1, partial: false });
    startF = r.nav;
    startB = r.bench;
  });
  if (out.length) out[0].partial = rows[0].date.slice(by === 'year' ? 5 : 8) !== (by === 'year' ? '01-01' : '01') && rows[0].date.slice(0, by === 'year' ? 4 : 7) === out[0].label;
  return out;
}

export interface TradeStats {
  trades: number;
  buys: number;
  sells: number;
  /** Sells that closed a position's lots at a profit or a loss. */
  wins: number;
  losses: number;
  winRate: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  profitFactor: number | null;
  realized: number;
  charges: number;
  avgHeldDays: number | null;
  best: Trade | null;
  worst: Trade | null;
  /** Value traded (both sides) over the average NAV, per year; null under a year. */
  turnover: number | null;
}

export function tradeStats(trades: Trade[], rows: NavRow[]): TradeStats {
  const sells = trades.filter((t) => t.side === 'SELL' && t.realized != null);
  const wins = sells.filter((t) => (t.realized as number) > 0);
  const losses = sells.filter((t) => (t.realized as number) <= 0);
  const gain = wins.reduce((n, t) => n + (t.realized as number), 0);
  const loss = -losses.reduce((n, t) => n + (t.realized as number), 0);
  const years = rows.length > 1 ? (Date.parse(rows.at(-1)!.date) - Date.parse(rows[0].date)) / (365.25 * 86_400_000) : 0;
  const traded = trades.reduce((n, t) => n + t.value, 0);
  return {
    trades: trades.length,
    buys: trades.filter((t) => t.side === 'BUY').length,
    sells: trades.filter((t) => t.side === 'SELL').length,
    wins: wins.length,
    losses: losses.length,
    winRate: sells.length ? wins.length / sells.length : null,
    avgWin: wins.length ? gain / wins.length : null,
    avgLoss: losses.length ? -loss / losses.length : null,
    profitFactor: loss > 0 ? gain / loss : null,
    realized: round(sells.reduce((n, t) => n + (t.realized as number), 0)),
    charges: round(trades.reduce((n, t) => n + t.charges.total, 0)),
    avgHeldDays: sells.length ? Math.round(mean(sells.map((t) => t.heldDays ?? 0))) : null,
    best: sells.reduce<Trade | null>((b, t) => (!b || (t.realized as number) > (b.realized as number) ? t : b), null),
    worst: sells.reduce<Trade | null>((b, t) => (!b || (t.realized as number) < (b.realized as number) ? t : b), null),
    turnover: years >= 1 && rows.length ? traded / mean(rows.map((r) => r.nav)) / years : null,
  };
}
