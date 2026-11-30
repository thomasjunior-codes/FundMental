/** Long-term figures for the score, from up to five years of annual statements. Percentages are percent (18.4, not 0.184). */
import type { Annual } from './redflags.ts';
import type { Fundamentals } from './types.ts';

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const fy = (year: string) => `FY${year.slice(2, 4)}`;
const yearsBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (365.25 * 86_400_000);

/** Yearly growth from `first` to `last` over `years`; null unless both are positive. */
function cagr(first: number | undefined, last: number | undefined, years: number): number | null {
  if (first == null || last == null || first <= 0 || last <= 0 || years < 1) return null;
  return r1(((last / first) ** (1 / years) - 1) * 100);
}

export function fundamentals(years: Annual[], marketCap: number): Fundamentals | null {
  if (!years.length) return null;
  const first = years[0];
  const last = years[years.length - 1];
  const span = yearsBetween(first.year, last.year);

  const roce = years
    .filter((y) => y.ebit != null && y.totalAssets != null && y.currentLiabilities != null && y.totalAssets - y.currentLiabilities > 0)
    .map((y) => r1(((y.ebit as number) / ((y.totalAssets as number) - (y.currentLiabilities as number))) * 100));
  const margin = years.filter((y) => y.ebit != null && (y.revenue ?? 0) > 0).map((y) => r1(((y.ebit as number) / (y.revenue as number)) * 100));

  const withRevenue = years.filter((y) => y.revenue != null);
  const withProfit = years.filter((y) => y.netIncome != null);
  const growthSpan = (list: Annual[]) => (list.length >= 2 ? yearsBetween(list[0].year, list[list.length - 1].year) : 0);

  const both = years.filter((y) => y.cfo != null && y.netIncome != null).slice(-3);
  const profit = both.reduce((n, y) => n + (y.netIncome as number), 0);
  const cash = both.reduce((n, y) => n + (y.cfo as number), 0);

  const fcf = years.filter((y) => y.fcf != null);
  const shares = years.filter((y) => (y.shares ?? 0) > 0);
  const latestWith = <K extends keyof Annual>(k: K) => [...years].reverse().find((y) => y[k] != null);
  const eq = latestWith('equity');
  const ca = latestWith('currentAssets');
  const div = latestWith('dividendsPaid');

  return {
    span: `${fy(first.year)}–${fy(last.year)}`,
    years: years.length,
    roce,
    margin,
    roe: eq && (eq.equity as number) > 0 && eq.netIncome != null ? r1(((eq.netIncome as number) / (eq.equity as number)) * 100) : null,
    revenueCagr: cagr(withRevenue[0]?.revenue, withRevenue.at(-1)?.revenue, growthSpan(withRevenue)),
    profitCagr: cagr(withProfit[0]?.netIncome, withProfit.at(-1)?.netIncome, growthSpan(withProfit)),
    interestCover: last.ebit != null && (last.interest ?? 0) > 0 ? r1(last.ebit / (last.interest as number)) : null,
    currentRatio: ca && ca.currentLiabilities != null && ca.currentLiabilities > 0 ? r2((ca.currentAssets as number) / ca.currentLiabilities) : null,
    cashConversion: both.length >= 2 && profit > 0 ? r2(cash / profit) : null,
    fcfPositive: fcf.filter((y) => (y.fcf as number) > 0).length,
    fcfYears: fcf.length,
    pb: eq && (eq.equity as number) > 0 ? r2(marketCap / (eq.equity as number)) : null,
    dividendYield: div && marketCap > 0 ? r2((Math.abs(div.dividendsPaid as number) / marketCap) * 100) : null,
    dilution: shares.length >= 2 && span >= 1 ? r1(((shares.at(-1)!.shares as number) / (shares[0].shares as number) - 1) * 100) : null,
  };
}
