/**
 * Checks on the PE the price source reports. Yahoo's PE for Indian stocks is sometimes far off: after a split or
 * bonus it can divide today's price by the old, unadjusted earnings per share, and a few companies' statements come
 * in US dollars while the price is in rupees. Each stock's PE is checked against its own reported profit, and
 * corrected (with a note saying why) when the two don't agree. Shared by the refresh script and the app.
 */
import type { Fundamentals } from './types.ts';

/** Yahoo's PE below this share of what the reported profit gives is treated as wrong (a 1:4 split or worse). */
export const PE_TOO_LOW = 0.3;
/** With trailing-twelve-month profit at hand, more than this gap either way is corrected. */
export const PE_TTM_GAP = 0.3;
/** A PE this low almost always means a one-off gain in the last year's profit. */
export const PE_ONE_OFF = 3;

export interface PeCheck {
  pe: number;
  /** Why the PE was changed, or a warning about it; null when it looks right. */
  note: string | null;
  corrected: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Market cap ÷ the latest year's profit, from the statements: P/B ÷ ROE. Null without both, or with a loss. */
export function statementPe(f: Fundamentals | null): number | null {
  if (!f || f.pb == null || f.pb <= 0 || f.roe == null || f.roe <= 0) return null;
  return (f.pb * 100) / f.roe;
}

/**
 * Statements in US dollars with a market cap in rupees make P/B about one dollar's worth of rupees too high and the
 * dividend yield as much too low. Spotted when the statement PE is about `fx` times the quoted one; returns the
 * figures put right, or the same object when they look fine.
 */
export function fixStatementCurrency(f: Fundamentals | null, pe: number, fx: number | null): Fundamentals | null {
  const implied = statementPe(f);
  if (!f || implied == null || !fx || fx <= 1 || pe <= 0) return f;
  const times = implied / pe;
  if (times < fx * 0.5 || times > fx * 2) return f;
  return {
    ...f,
    pb: f.pb == null ? null : r2(f.pb / fx),
    dividendYield: f.dividendYield == null ? null : r2(f.dividendYield * fx),
  };
}

/**
 * The PE to show. `ttmProfit` (rupees, last four quarters) is the best check when the refresh has it; otherwise
 * the latest annual report's profit is, and only a PE far too low is corrected then, since a year-old profit can
 * differ from today's for good reasons.
 */
export function checkPe(quoted: number, marketCap: number, f: Fundamentals | null, ttmProfit?: number | null): PeCheck {
  if (ttmProfit != null && ttmProfit > 0 && marketCap > 0) {
    const ttm = marketCap / ttmProfit;
    if (Math.abs(quoted / ttm - 1) > PE_TTM_GAP) {
      return { pe: r2(ttm), corrected: true, note: `Yahoo showed PE ${quoted.toFixed(1)}; market cap ÷ the last four quarters’ profit gives ${ttm.toFixed(1)}.` };
    }
    return withOneOff({ pe: quoted, note: null, corrected: false });
  }
  const implied = statementPe(f);
  if (implied != null && quoted / implied < PE_TOO_LOW) {
    return {
      pe: r2(implied),
      corrected: true,
      note: `Yahoo showed PE ${quoted.toFixed(1)}, which the company’s reported profit doesn’t support (likely an unadjusted split or bonus). Its ${f!.span.split('–').pop()} profit gives ${implied.toFixed(1)}.`,
    };
  }
  return withOneOff({ pe: quoted, note: null, corrected: false });
}

function withOneOff(c: PeCheck): PeCheck {
  if (c.pe > 0 && c.pe < PE_ONE_OFF) {
    return { ...c, note: `A PE under ${PE_ONE_OFF} usually means a one-off gain (an asset or stake sale) inflated the last year’s profit; it won’t repeat.` };
  }
  return c;
}
