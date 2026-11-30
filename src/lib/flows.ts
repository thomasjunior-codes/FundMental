/** FII and DII money flows: parsing the sources, and reading the trend. All amounts are ₹ crore. */
import type { FlowDay, FlowMonth, Stock } from './types.ts';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Monthly FPI net equity investment from the text of NSDL's "Monthly FPI Net Investments" page for `year`.
 * The first figure after each month name is equity; "**" marks the month still in progress.
 */
export function parseNsdlMonthly(text: string, year: number): FlowMonth[] {
  const out: FlowMonth[] = [];
  MONTHS.forEach((name, i) => {
    const m = new RegExp(`\\b${name}\\s*(\\*\\*)?\\s+(-?[\\d,]+(?:\\.\\d+)?)`).exec(text);
    if (!m) return;
    const fpi = Number(m[2].replace(/,/g, ''));
    if (!Number.isFinite(fpi)) return;
    out.push({ month: `${year}-${String(i + 1).padStart(2, '0')}`, fpi, ...(m[1] ? { partial: true } : {}) });
  });
  return out;
}

/** One day's FII and DII net buying from NSE's fiidiiTradeReact rows; null if either is missing. */
export function parseNseFlows(rows: unknown, isoDate: (s: string) => string): FlowDay | null {
  if (!Array.isArray(rows)) return null;
  const pick = (re: RegExp) => rows.find((r) => re.test(String(r?.category ?? '')));
  const fii = pick(/FII|FPI/i);
  const dii = pick(/DII/i);
  const date = isoDate(String(fii?.date ?? dii?.date ?? ''));
  const f = Number(fii?.netValue);
  const d = Number(dii?.netValue);
  return date && Number.isFinite(f) && Number.isFinite(d) ? { date, fii: Math.round(f * 100) / 100, dii: Math.round(d * 100) / 100 } : null;
}

/** `history` with `day` added (or replacing the same date), oldest first, at most `keep` days. */
export function upsertDay(history: FlowDay[], day: FlowDay, keep = 400): FlowDay[] {
  return [...history.filter((d) => d.date !== day.date), day].sort((a, b) => a.date.localeCompare(b.date)).slice(-keep);
}

export interface FlowTrend {
  direction: 'buying' | 'selling';
  /** Net over the last three months (the current one may be partial). */
  last3: number;
  /** Months of net selling among the last twelve. */
  sellingMonths: number;
  months: number;
}

/** Whether FIIs have been buying or selling, from the last three months of NSDL figures. */
export function fpiTrend(monthly: FlowMonth[]): FlowTrend | null {
  if (!monthly.length) return null;
  const last3 = monthly.slice(-3).reduce((n, m) => n + m.fpi, 0);
  const year = monthly.slice(-12);
  return { direction: last3 < 0 ? 'selling' : 'buying', last3, sellingMonths: year.filter((m) => m.fpi < 0).length, months: year.length };
}

export type Mover = 'fii-cut' | 'fii-added' | 'dii-added' | 'dii-cut';

/** The `n` stocks whose FII or DII stake moved most between their last two quarterly filings, in that direction. */
export function movers(stocks: Stock[], kind: Mover, n = 10): Stock[] {
  const field = kind.startsWith('fii') ? 'fiiChange' : 'diiChange';
  const sign = kind.endsWith('added') ? 1 : -1;
  return stocks
    .filter((s) => s[field] != null && (s[field] as number) * sign > 0)
    .sort((a, b) => ((b[field] as number) - (a[field] as number)) * sign || a.symbol.localeCompare(b.symbol))
    .slice(0, n);
}

/** Latest two quarters of [FII %, DII %] → current holdings and the change, in percentage points. */
export function holdingChange(quarters: [string, [number, number]][]): { fii: number; dii: number; fiiChange: number | null; diiChange: number | null; asOf: string } | null {
  const q = [...quarters].sort((a, b) => b[0].localeCompare(a[0]));
  if (!q.length) return null;
  const [asOf, [fii, dii]] = q[0];
  const prev = q[1]?.[1];
  const r = (x: number) => Math.round(x * 100) / 100;
  return { fii, dii, fiiChange: prev ? r(fii - prev[0]) : null, diiChange: prev ? r(dii - prev[1]) : null, asOf };
}

/**
 * Daily FII and DII net cash-market buying from the text of Moneycontrol's FII/DII page (a Next.js page that carries
 * about thirty sessions in its __NEXT_DATA__). It backs up NSE, whose API turns away cloud servers, and it fills in
 * days a refresh missed. Figures match NSE's provisional ones. Empty when the page isn't in the expected shape.
 */
export function parseMoneycontrolFlows(html: string): FlowDay[] {
  const script = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!script) return [];
  let rows: unknown;
  try {
    const props = JSON.parse(script)?.props?.pageProps;
    rows = props?.FiiDiiChartData?.fiiDiiChartData ?? props?.FiiDiiData?.fiiDiiData;
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  // A blank or missing figure is not zero: Number('') is 0, so check for text first.
  const num = (v: unknown) => (String(v ?? '').trim() === '' ? NaN : Number(String(v).replace(/,/g, '')));
  const out: FlowDay[] = [];
  for (const r of rows) {
    const [fii, dii] = [num(r?.fiiCM), num(r?.diiCM)];
    const date = String(r?.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(fii) || !Number.isFinite(dii)) continue;
    out.push({ date, fii: Math.round(fii * 100) / 100, dii: Math.round(dii * 100) / 100 });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * `history` with `extra` days merged in: a day the history lacks is added, and a day from the last `recentDays`
 * before `today` is replaced (a figure read the evening of the session may have been revised since). Older saved
 * days are left alone. Oldest first, at most `keep` days.
 */
export function mergeDays(history: FlowDay[], extra: FlowDay[], today: string, recentDays = 5, keep = 400): FlowDay[] {
  const cutoff = new Date(Date.parse(today) - recentDays * 86_400_000).toISOString().slice(0, 10);
  const saved = new Map(history.map((d) => [d.date, d]));
  for (const d of extra) if (!saved.has(d.date) || d.date >= cutoff) saved.set(d.date, d);
  return [...saved.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-keep);
}

/** Days since the latest one in `daily`, counted from `today` (YYYY-MM-DD); null with no days. */
export function flowsAgeDays(daily: FlowDay[], today: string): number | null {
  const last = daily.at(-1);
  return last ? Math.round((Date.parse(today) - Date.parse(last.date)) / 86_400_000) : null;
}
