/**
 * Rules that filter out companies with a weak or doubtful record, from free data:
 * Yahoo's annual statements, NSE's shareholding patterns, announcements and surveillance lists.
 * Each rule returns plain-language flags; any flag (or a promoter holding outside the range)
 * takes a stock out of the screen.
 */
import type { Flag } from './types.ts';

export const MIN_PROMOTER = 40;
export const MAX_PROMOTER = 75;

/** Operating cash flow under this share of reported profit, over the last three years, is a disconnect. */
export const MIN_CASH_CONVERSION = 0.5;
/** Other (non-operating) income above this share of pre-tax profit means the business itself earns little. */
export const MAX_OTHER_INCOME = 0.5;
/** Receivable or inventory days growing by this factor over two years, past the floors below. */
export const DAYS_GROWTH = 1.5;
export const RECEIVABLE_DAYS_FLOOR = 90;
export const INVENTORY_DAYS_FLOOR = 120;
/** Promoters cutting their stake by this many percentage points in a year. */
export const PROMOTER_SELLING = 5;
/** How far back announcements count. */
export const ANNOUNCEMENT_DAYS = 730;

/** One year of Yahoo's annual figures, in rupees; any may be missing. */
export interface Annual {
  /** Fiscal year end, YYYY-MM-DD. */
  year: string;
  revenue?: number;
  netIncome?: number;
  cfo?: number;
  receivables?: number;
  inventory?: number;
  ebit?: number;
  totalAssets?: number;
  currentLiabilities?: number;
  pretax?: number;
  otherIncome?: number;
  interest?: number;
  equity?: number;
  currentAssets?: number;
  /** Operating cash flow less capital spending. */
  fcf?: number;
  shares?: number;
  /** Negative: cash paid out. */
  dividendsPaid?: number;
}

/** "2026-03-31" → "FY26". */
const fy = (year: string) => `FY${year.slice(2, 4)}`;
/** Rounded down, so 49.6% under a 50% rule reads "49%", not an apparently passing "50%". */
const pct = (x: number) => `${Math.floor(x * 100)}%`;

/** Return on capital employed for the latest year with the figures: EBIT ÷ (total assets − current liabilities). */
export function roce(years: Annual[]): number | null {
  for (let i = years.length - 1; i >= 0; i--) {
    const { ebit, totalAssets, currentLiabilities } = years[i];
    if (ebit == null || totalAssets == null || currentLiabilities == null) continue;
    const employed = totalAssets - currentLiabilities;
    return employed > 0 ? Math.round((ebit / employed) * 1000) / 10 : null;
  }
  return null;
}

export function promoterFlag(promoter: number | null): Flag | null {
  if (promoter == null) return { group: 'promoter', text: 'No promoter holding on record with NSE' };
  if (promoter < MIN_PROMOTER) return { group: 'promoter', text: `Promoters hold ${promoter.toFixed(1)}%, under ${MIN_PROMOTER}%` };
  if (promoter > MAX_PROMOTER) return { group: 'promoter', text: `Promoters hold ${promoter.toFixed(1)}%, over ${MAX_PROMOTER}%` };
  return null;
}

/**
 * Profits that don't turn into cash: operating cash flow under half of net profit over the last three years,
 * or other income making up most of pre-tax profit. Skipped for lenders and brokers, whose cash flow
 * swings with the money they lend or hold for clients.
 */
export function cashFlags(years: Annual[], financial: boolean): Flag[] {
  if (financial) return [];
  const out: Flag[] = [];
  const both = years.filter((y) => y.cfo != null && y.netIncome != null).slice(-3);
  if (both.length >= 2) {
    const profit = both.reduce((n, y) => n + (y.netIncome as number), 0);
    const cash = both.reduce((n, y) => n + (y.cfo as number), 0);
    if (profit > 0 && cash < MIN_CASH_CONVERSION * profit) {
      const span = `${fy(both[0].year)}–${fy(both[both.length - 1].year)}`;
      out.push({
        group: 'cash',
        text: cash <= 0 ? `Reported profits but no operating cash inflow over ${span}` : `Operating cash flow was only ${pct(cash / profit)} of reported profit over ${span}`,
      });
    }
  }
  const latest = [...years].reverse().find((y) => y.pretax != null && y.otherIncome != null);
  if (latest && (latest.pretax as number) > 0 && (latest.otherIncome as number) > MAX_OTHER_INCOME * (latest.pretax as number)) {
    out.push({ group: 'cash', text: `Other income was ${pct((latest.otherIncome as number) / (latest.pretax as number))} of pre-tax profit in ${fy(latest.year)}` });
  }
  return out;
}

/** Days of sales tied up in `field`, per year that has both figures. */
function days(years: Annual[], field: 'receivables' | 'inventory'): { year: string; days: number }[] {
  return years
    .filter((y) => y[field] != null && (y.revenue ?? 0) > 0)
    .map((y) => ({ year: y.year, days: ((y[field] as number) / (y.revenue as number)) * 365 }));
}

/** Customers paying ever more slowly, or stock piling up: either can hide sales that never turn into cash. */
export function balanceFlags(years: Annual[], financial: boolean): Flag[] {
  if (financial) return [];
  const out: Flag[] = [];
  const checks = [
    { field: 'receivables', floor: RECEIVABLE_DAYS_FLOOR, say: (now: number, then: number, y: string) => `Customers now take ${now} days to pay, up from ${then} in ${y}` },
    { field: 'inventory', floor: INVENTORY_DAYS_FLOOR, say: (now: number, then: number, y: string) => `Inventory now covers ${now} days of sales, up from ${then} in ${y}` },
  ] as const;
  for (const c of checks) {
    const d = days(years, c.field);
    if (d.length < 3) continue;
    const now = d[d.length - 1];
    const then = d[d.length - 3];
    if (now.days >= c.floor && now.days >= DAYS_GROWTH * then.days) out.push({ group: 'balance', text: c.say(Math.round(now.days), Math.round(then.days), fy(then.year)) });
  }
  return out;
}

export interface Announcement {
  /** YYYY-MM-DD. */
  date: string;
  /** NSE's subject line, e.g. "Resignation of Statutory Auditor". */
  desc: string;
  text: string;
}

const MONTH = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const when = (iso: string) => MONTH.format(new Date(`${iso}T00:00:00Z`));

/**
 * Announcements that point to trouble. Late payment of fines or dues to an authority is left out:
 * NSE's category for it mostly catches routine tax and penalty delays at sound companies.
 */
const GOVERNANCE: { test: (a: Announcement) => boolean; text: string }[] = [
  { test: (a) => /statutory auditor/i.test(a.desc) && /resign/i.test(`${a.desc} ${a.text}`), text: 'Statutory auditor resigned' },
  { test: (a) => /default on payment|defaults on payment|fraud\/default\/arrest/i.test(a.desc), text: 'Disclosed a default, fraud or arrest' },
  { test: (a) => /forensic/i.test(`${a.desc} ${a.text}`), text: 'Forensic audit disclosed' },
];

/**
 * Governance warnings from the last two years of NSE announcements, plus promoters selling down.
 * `promoterHistory` is newest first, one entry per quarter.
 */
export function governanceFlags(announcements: Announcement[], promoterHistory: number[], today: string): Flag[] {
  const from = new Date(Date.parse(today) - ANNOUNCEMENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const recent = announcements.filter((a) => a.date >= from).sort((a, b) => b.date.localeCompare(a.date));
  const out: Flag[] = [];
  for (const rule of GOVERNANCE) {
    const hit = recent.find(rule.test);
    if (hit) out.push({ group: 'governance', text: `${rule.text} (${when(hit.date)})` });
  }
  const change = promoterChange(promoterHistory);
  // Selling down from above 75% is how a company meets SEBI's 25% minimum public shareholding, not a warning.
  if (change != null && change <= -PROMOTER_SELLING && promoterHistory[4] <= MAX_PROMOTER) {
    out.push({ group: 'governance', text: `Promoters cut their stake from ${promoterHistory[4].toFixed(1)}% to ${promoterHistory[0].toFixed(1)}% in a year` });
  }
  return out;
}

/** Percentage-point change over four quarters (newest first input); null without five quarters. */
export const promoterChange = (history: number[]): number | null =>
  history.length >= 5 ? Math.round((history[0] - history[4]) * 100) / 100 : null;

/** On one of NSE's surveillance lists for weak or risky companies: long-term ASM, GSM, ESM or insolvency (IBC). */
export function regulatoryFlags(symbol: string, surveillance: Map<string, string>): Flag[] {
  const why = surveillance.get(symbol);
  return why ? [{ group: 'regulatory', text: `On NSE surveillance: ${why}` }] : [];
}

/** Dividends with an ex-date in the year to `asOf` (and not before `from`), as a percent of `close`. */
export function dividendYield(dividends: { date: string; amount: number }[], asOf: string, from: string, close: number): number {
  const start = new Date(Date.parse(asOf) - 365 * 86_400_000).toISOString().slice(0, 10);
  const paid = dividends.filter((d) => d.date > start && d.date <= asOf && d.date >= from).reduce((n, d) => n + d.amount, 0);
  return close > 0 ? Math.round((paid / close) * 10_000) / 100 : 0;
}
