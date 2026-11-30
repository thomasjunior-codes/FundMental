import type { Stock } from './types.ts';

export const MAX_PE = 20;
export const MAX_DE = 0.5;

/** The dashboard's two rules. A loss-making company has no meaningful PE, and negative equity no meaningful D/E. */
export const passesScreen = (pe: number | null | undefined, de: number | null | undefined): boolean =>
  pe != null && pe > 0 && pe < MAX_PE && de != null && de >= 0 && de < MAX_DE;

export type LowWindow = 52 | 26 | 4;

export interface Dip {
  stock: Stock;
  /** How far the close is above the low (0.012 = 1.2%), or below the 200-day average (-0.08 = 8% below). */
  gap: number;
}

/**
 * Stocks closing within `within` (0.03 = 3%) of a low, each in the longest window it qualifies for:
 * one near its 52-week low isn't repeated under 26 or 4 weeks, so the shorter lists show fresh dips only.
 * Closest to the low first.
 */
export function nearLows(stocks: Stock[], within: number): Record<LowWindow, Dip[]> {
  const out: Record<LowWindow, Dip[]> = { 52: [], 26: [], 4: [] };
  for (const stock of stocks) {
    for (const [w, low] of [[52, stock.low52], [26, stock.low26], [4, stock.low4]] as const) {
      if (low == null) continue;
      const gap = stock.close / low - 1;
      if (gap <= within) {
        out[w].push({ stock, gap: Math.max(0, gap) });
        break;
      }
    }
  }
  for (const list of Object.values(out)) list.sort((a, b) => a.gap - b.gap);
  return out;
}

/** Stocks closing under their 200-day average, furthest below first. */
export function below200(stocks: Stock[]): Dip[] {
  return stocks
    .filter((s) => s.sma200 != null && s.close < s.sma200)
    .map((stock) => ({ stock, gap: stock.close / (stock.sma200 as number) - 1 }))
    .sort((a, b) => a.gap - b.gap);
}

export type SortKey = 'symbol' | 'score' | 'tech' | 'pe' | 'de' | 'roce' | 'divYield' | 'promoter' | 'marketCap' | 'chg7d' | 'ageYears';
export type SortDir = 'asc' | 'desc';

/** Anything with a symbol and some of the sortable figures: a Stock, or a filtered-out one. */
export type SortRow = { symbol: string; score?: { total: number }; tech?: { total: number } | null } & {
  [K in Exclude<SortKey, 'symbol' | 'score' | 'tech'>]?: number | null;
};

const valueOf = (r: SortRow, key: Exclude<SortKey, 'symbol'>): number | null | undefined =>
  key === 'score' ? r.score?.total : key === 'tech' ? r.tech?.total : r[key];

/** Sorted copy; rows missing the figure (no ROCE, say) go last either way. */
export function sortStocks<T extends SortRow>(rows: T[], key: SortKey, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (key === 'symbol') return a.symbol.localeCompare(b.symbol) * sign;
    const x = valueOf(a, key);
    const y = valueOf(b, key);
    if (x == null || y == null) return x == null && y == null ? a.symbol.localeCompare(b.symbol) : x == null ? 1 : -1;
    return (x - y) * sign || a.symbol.localeCompare(b.symbol);
  });
}
