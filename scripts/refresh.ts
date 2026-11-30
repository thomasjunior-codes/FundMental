// Builds the data the page reads:
//   public/data/snapshot.json  NSE equities with PE under 20 and debt to equity under 0.5, with their
//                              52/26/4-week lows and 200-day average; Nifty valuation and trend; India VIX,
//                              crude, the rupee, gold and RBI's repo rate
//   public/data/about.json     a sentence or two on what each of those companies does
//
// Usage: npm run refresh   (Node 22.18 or newer; takes a few minutes)
//
// Sources, all free with no key:
//   NSE           list of listed equities   https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv
//   Yahoo         PE and market cap (batched), debt to equity, industry and description (per stock),
//                 a year of daily prices (per stock that passes), Nifty 50, India VIX, Brent, USD/INR, gold
//   niftyindices  Nifty 50 PE, PB and dividend yield since April 2021
//   RBI           current policy repo rate from www.rbi.org.in; past changes live in data/repo-history.json,
//                 and a new rate is added there when RBI's figure differs from the last one
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { shortAbout } from '../src/lib/about.ts';
import { foundedYear, parseNseDate } from '../src/lib/age.ts';
import { checkPe, fixStatementCurrency } from '../src/lib/pe.ts';
import { techScore } from '../src/lib/technical.ts';
import { niftyTrendFrom, toSeries } from '../src/lib/update.ts';
import { holdingChange } from '../src/lib/flows.ts';
import { categorize, fundHouse, indexKey, LIQUID_MIN, premium } from '../src/lib/etfs.ts';
import { fundamentals } from '../src/lib/fundamentals.ts';
import { tidyName, type Listed } from '../src/lib/trends.ts';
import { dailyFlows, fpiMonthly, googleTrends, isoFromNifty, niftyValuation, repo, yahooQuotes } from './sources.ts';
import { goldInRupees } from '../src/lib/macro.ts';
import { changeOverDays, parseChart, priceStats, tradedValue, type Bar, type Dividend } from '../src/lib/prices.ts';
import {
  ANNOUNCEMENT_DAYS,
  balanceFlags,
  cashFlags,
  dividendYield,
  governanceFlags,
  MAX_PROMOTER,
  MIN_PROMOTER,
  promoterChange,
  promoterFlag,
  regulatoryFlags,
  roce,
  type Annual,
  type Announcement,
} from '../src/lib/redflags.ts';
import { MAX_DE, MAX_PE, passesScreen } from '../src/lib/screen.ts';
import type { Etf, Excluded, Flag, NiftyTrend, Snapshot, Stock } from '../src/lib/types.ts';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('public/data/snapshot.json', ROOT);
const ABOUT_OUT = new URL('public/data/about.json', ROOT);
const EQUITIES_OUT = new URL('public/data/equities.json', ROOT);
const QUOTES_OUT = new URL('public/data/quotes.json', ROOT);
const EQUITY_FALLBACK = new URL('data/EQUITY_L.csv', ROOT);
const HOLDINGS = new URL('data/holdings.json', ROOT);
const ETF_FALLBACK = new URL('data/eq_etfseclist.csv', ROOT);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';
const YAHOO = 'https://query2.finance.yahoo.com';
/** NSE series kept: EQ (rolling settlement) and BE (trade for trade). */
const SERIES = new Set(['EQ', 'BE']);
const QUOTE_BATCH = 100;
const PARALLEL = 6;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const todayIST = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

/** Runs `fn` over `items`, `limit` at a time, keeping order. */
async function pool<T, R>(items: T[], limit: number, label: string, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
      if (++done % 100 === 0) console.log(`  ${label}: ${done}/${items.length}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ---------- NSE ----------

/** Rows keyed by trimmed header; handles quoted fields. */
function readCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells: string[] = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quoted) {
        if (c === '"' && line[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { cells.push(cell); cell = ''; }
      else cell += c;
    }
    cells.push(cell);
    rows.push(cells);
  }
  const head = (rows.shift() ?? []).map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}


/** NSE sometimes turns away cloud servers, so a copy of the list is kept in data/EQUITY_L.csv to fall back on. */
async function nseEquities(): Promise<{ symbol: string; name: string; listed: string | null }[]> {
  let csv: string;
  try {
    const res = await fetch('https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv', {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    csv = await res.text();
    if (!csv.startsWith('SYMBOL')) throw new Error('not the CSV');
  } catch (e) {
    console.warn(`  NSE's list didn't download (${(e as Error).message}); using data/EQUITY_L.csv`);
    csv = readFileSync(EQUITY_FALLBACK, 'utf8');
  }
  return readCsv(csv)
    .filter((r) => SERIES.has(r.SERIES) && r.SYMBOL)
    .map((r) => ({ symbol: r.SYMBOL, name: tidyName(r['NAME OF COMPANY']), listed: parseNseDate(r['DATE OF LISTING']) }));
}

const NSE = 'https://www.nseindia.com';
let nseCookie = '';

/** NSE's APIs want the session cookies its home page sets. */
async function nseSession(): Promise<void> {
  const res = await fetch(`${NSE}/`, { headers: { 'User-Agent': UA, Accept: 'text/html', 'Accept-Language': 'en-IN,en;q=0.9' }, signal: AbortSignal.timeout(30_000) });
  await res.body?.cancel();
  nseCookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  if (!nseCookie) throw new Error(`NSE session: no cookies (HTTP ${res.status})`);
}

/** GET an NSE API path as JSON, renewing the session when NSE asks. */
async function nseJson(path: string): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(NSE + path, {
        headers: { 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'en-IN,en;q=0.9', Referer: `${NSE}/`, Cookie: nseCookie },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      if (attempt >= 4) throw e;
    }
    if (res?.ok) {
      const json = await res.json().catch(() => undefined);
      if (json !== undefined) return json;
    } else await res?.body?.cancel();
    if (attempt >= 4) throw new Error(`NSE ${path.split('?')[0]}: HTTP ${res?.status}`);
    if (!res || res.status === 401 || res.status === 403 || res.ok) await nseSession();
    await sleep(1500 * attempt);
  }
}

/** dd-mm-yyyy, the date format NSE's APIs take. */
const nseDate = (iso: string) => iso.split('-').reverse().join('-');

/** Symbol → reason, for NSE's lists of weak or risky companies: long-term ASM, GSM (with insolvency/IBC) and ESM. */
async function surveillance(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const add = (rows: unknown) => {
    for (const r of Array.isArray(rows) ? rows : []) if (r?.symbol && !out.has(r.symbol)) out.set(String(r.symbol), String(r.survDesc ?? r.survCode ?? 'listed'));
  };
  const asm = await nseJson('/api/reportASM');
  add(asm?.longterm?.data);
  add(await nseJson('/api/reportGSM'));
  add(await nseJson('/api/reportESM'));
  if (!out.size) throw new Error('NSE surveillance lists came back empty');
  return out;
}

interface Filing {
  /** Quarter end, YYYY-MM-DD. */
  date: string;
  /** Promoter and promoter group holding, percent. */
  promoter: number;
  /** The full shareholding pattern (XBRL), which has the institutional split. */
  xbrl: string;
}

/** Quarterly shareholding filings, newest first. */
async function shareholding(symbol: string): Promise<Filing[]> {
  const rows = await nseJson(`/api/corporate-share-holdings-master?index=equities&symbol=${encodeURIComponent(symbol)}`);
  return (Array.isArray(rows) ? rows : [])
    .map((r) => ({ date: isoFromNifty(r.date), promoter: Number(r.pr_and_prgrp), xbrl: String(r.xbrl ?? '') }))
    .filter((r) => r.date && Number.isFinite(r.promoter))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Foreign and domestic institutional holding (percent) from a shareholding XBRL file. The summary figures sit
 * about 40% of the way in, so the download stops once both are read. Null when the file has no such summary
 * (some companies file an older format); throws when the file can't be fetched, so that's tried again next time.
 */
async function institutional(url: string): Promise<[number, number] | null> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Referer: `${NSE}/` }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw new Error(`HTTP ${res.status}`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const grab = (text: string, ctx: string) => {
    const m = new RegExp(`ShareholdingAsAPercentageOfTotalNumberOfShares[^>]*contextRef="${ctx}"[^>]*>([\\d.eE-]+)<`).exec(text);
    return m ? Math.round(Number(m[1]) * 10_000) / 100 : null;
  };
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (value) text += value;
      const fii = grab(text, 'InstitutionsForeign_ContextI');
      const dii = grab(text, 'InstitutionsDomestic_ContextI');
      if (fii != null && dii != null) return [fii, dii];
      if (done) return null;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

/**
 * Symbol → quarter → [FII %, DII %], or null for a filing without the split. A filed quarter doesn't change,
 * so it's kept in data/holdings.json.
 */
type HoldingsCache = Record<string, Record<string, [number, number] | null>>;

/** Fills the cache with each stock's last two quarters, fetching only filings not seen before. */
async function institutionalHoldings(stocks: { symbol: string; filings: Filing[] }[]): Promise<HoldingsCache> {
  const cache: HoldingsCache = existsSync(HOLDINGS) ? JSON.parse(readFileSync(HOLDINGS, 'utf8')) : {};
  const wanted = stocks.flatMap(({ symbol, filings }) =>
    filings.slice(0, 2).filter((f) => f.xbrl && !(f.date in (cache[symbol] ?? {}))).map((f) => ({ symbol, f })),
  );
  console.log(`  ${wanted.length} shareholding files to read (${stocks.length * 2 - wanted.length} already saved)`);
  await pool(wanted, 4, 'holdings', async ({ symbol, f }) => {
    try {
      (cache[symbol] ??= {})[f.date] = await institutional(f.xbrl);
    } catch {
      /* not reached this time; tried again on the next refresh */
    }
  });
  // Keep the last four quarters per stock, and only stocks still in the screen.
  const keep = new Set(stocks.map((s) => s.symbol));
  const pruned: HoldingsCache = {};
  for (const sym of Object.keys(cache).sort()) {
    if (!keep.has(sym)) continue;
    pruned[sym] = Object.fromEntries(Object.entries(cache[sym]).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 4));
  }
  // One line per stock, so a new filing shows up as a one-line change in git.
  const lines = Object.entries(pruned).map(([sym, quarters]) => `  ${JSON.stringify(sym)}: ${JSON.stringify(quarters)}`);
  writeFileSync(HOLDINGS, `{\n${lines.join(',\n')}\n}\n`);
  return pruned;
}

// ---------- ETFs ----------

/** NSE's ETF list: symbol, security name (which starts with the fund house), NSE's group and the index or asset tracked. */
async function etfList(): Promise<{ symbol: string; security: string; group: string; underlying: string; listed: string | null }[]> {
  let csv: string;
  try {
    const res = await fetch('https://nsearchives.nseindia.com/content/equities/eq_etfseclist.csv', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    csv = await res.text();
    if (!csv.startsWith('Symbol')) throw new Error('not the CSV');
  } catch (e) {
    console.warn(`  NSE's ETF list didn't download (${(e as Error).message}); using data/eq_etfseclist.csv`);
    csv = readFileSync(ETF_FALLBACK, 'utf8');
  }
  return readCsv(csv)
    .filter((r) => r.Symbol)
    .map((r) => ({
      symbol: r.Symbol,
      security: r.SecurityName,
      group: r['ETF Underlying'],
      underlying: r['Underlying Key'] || r['Underlying Asset'],
      listed: parseNseDate(r.DateofListing),
    }));
}

/** Scheme names from Yahoo, a batch per request. */
async function etfNames(symbols: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const batches: string[][] = [];
  for (let i = 0; i < symbols.length; i += QUOTE_BATCH) batches.push(symbols.slice(i, i + QUOTE_BATCH));
  await pool(batches, 3, 'etf names', async (batch) => {
    const list = batch.map((s) => encodeURIComponent(`${s}.NS`)).join(',');
    const json = await yahoo(`/v7/finance/quote?symbols=${list}&fields=longName,shortName`, true).catch(() => null);
    for (const q of json?.quoteResponse?.result ?? []) {
      const name = String(q.longName ?? q.shortName ?? '').trim();
      if (name) out.set(String(q.symbol).replace(/\.NS$/, ''), name);
    }
  });
  return out;
}

/**
 * Every NSE ETF with what it tracks, its premium to iNAV, returns, liquidity and 200-day trend, and for equity
 * ETFs on an NSE index, that index's PE, PB and dividend yield. Empty if NSE's live ETF figures can't be read.
 */
async function etfs(): Promise<Etf[]> {
  try {
    const list = await etfList();
    const live = new Map<string, any>(((await nseJson('/api/etf'))?.data ?? []).map((r: any) => [String(r.symbol), r]));
    const indices = new Map<string, { pe: number; pb: number; dy: number }>();
    for (const r of (await nseJson('/api/allIndices').catch(() => null))?.data ?? []) {
      const pe = Number(r.pe);
      if (pe > 0) indices.set(indexKey(String(r.index)), { pe, pb: Number(r.pb) || 0, dy: Number(r.dy) || 0 });
    }
    const listed = list.filter((e) => live.has(e.symbol));
    const names = await etfNames(listed.map((e) => e.symbol));
    const prices = await pool(listed, PARALLEL, 'etf prices', (e) => chart(`${e.symbol}.NS`, '1y').catch(() => [] as Bar[]));
    const week = (bars: Bar[]) => changeOverDays(bars, 7);
    const num = (v: unknown) => (v == null || v === '' || v === '-' || !Number.isFinite(Number(v)) ? null : Number(v));
    const r1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);
    return listed.map((e, i) => {
      const n = live.get(e.symbol);
      const price = num(n.ltP) ?? 0;
      const inav = num(n.nav);
      const house = fundHouse(e.security);
      const category = categorize(e.group, e.underlying);
      const stats = priceStats(prices[i]);
      const idx = category === 'broad' || category === 'sector' || category === 'factor' ? indices.get(indexKey(e.underlying)) : undefined;
      // NSE's list names equity indices cleanly but files the rest under groups ("GLOBAL INDICES", "GSECS/GILT");
      // its live feed names the actual asset (NASDAQ 100, Nifty 1D Rate Index), so that's shown for those.
      const tracks = e.group.trim().toUpperCase() === 'EQUITY' ? e.underlying : String(n.assets || e.underlying).trim();
      return {
        symbol: e.symbol,
        name: names.get(e.symbol) ?? `${house ? `${house} ` : ''}${tracks} ETF`,
        fundHouse: house,
        underlying: tracks,
        category,
        price,
        inav,
        premium: premium(price, inav),
        return1y: r1(num(n.perChange365d)),
        return30d: r1(num(n.perChange30d)),
        offHigh: r1(num(n.nearWKH)),
        vs200: stats?.sma200 ? r1((stats.close / stats.sma200 - 1) * 100) : null,
        tradedValue: tradedValue(prices[i]),
        indexPe: idx?.pe ?? null,
        indexPb: idx ? idx.pb || null : null,
        indexDy: idx ? idx.dy || null : null,
        return7d: r1(week(prices[i]) == null ? null : (week(prices[i]) as number) * 100),
        listed: e.listed,
      };
    });
  } catch (e) {
    console.warn(`  ETFs unavailable (${(e as Error).message})`);
    return [];
  }
}

/** The last two years of a company's NSE announcements: date, subject and summary. */
async function announcements(symbol: string): Promise<Announcement[]> {
  const to = todayIST();
  const from = new Date(Date.parse(to) - ANNOUNCEMENT_DAYS * DAY).toISOString().slice(0, 10);
  const rows = await nseJson(`/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(symbol)}&from_date=${nseDate(from)}&to_date=${nseDate(to)}`);
  return (Array.isArray(rows) ? rows : []).map((r) => ({
    date: isoFromNifty(String(r.an_dt ?? '').split(' ')[0]),
    desc: String(r.desc ?? ''),
    text: String(r.attchmntText ?? ''),
  }));
}

// ---------- Yahoo ----------

let cookie = '';
let crumb = '';

/** Yahoo's quote and summary APIs want a session cookie plus the matching "crumb". */
async function yahooSession(): Promise<void> {
  const home = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' });
  await home.body?.cancel();
  cookie = home.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const res = await fetch(`${YAHOO}/v1/test/getcrumb`, { headers: { 'User-Agent': UA, Cookie: cookie } });
  crumb = (await res.text()).trim();
  if (!res.ok || !crumb || crumb.includes('<')) throw new Error(`Yahoo session: no crumb (HTTP ${res.status})`);
}

/** GET a Yahoo API path as JSON. Retries on throttling and server errors; null when Yahoo has no such symbol. */
async function yahoo(path: string, withCrumb: boolean): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    const url = YAHOO + path + (withCrumb ? `${path.includes('?') ? '&' : '?'}crumb=${encodeURIComponent(crumb)}` : '');
    let res: Response | null = null;
    try {
      res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json', Cookie: cookie },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      if (attempt >= 4) throw e;
    }
    if (res?.ok) return res.json();
    await res?.body?.cancel();
    if (res?.status === 404) return null;
    if (attempt >= 4) throw new Error(`Yahoo ${path.split('?')[0]}: HTTP ${res?.status}`);
    if (res?.status === 401) await yahooSession();
    await sleep(1500 * 2 ** attempt);
  }
}

interface Quote {
  pe: number | null;
  marketCap: number | null;
}

/** PE and market cap for many symbols, a batch per request. */
async function quotes(symbols: string[]): Promise<Map<string, Quote>> {
  const out = new Map<string, Quote>();
  const batches: string[][] = [];
  for (let i = 0; i < symbols.length; i += QUOTE_BATCH) batches.push(symbols.slice(i, i + QUOTE_BATCH));
  await pool(batches, 3, 'quote batches', async (batch) => {
    const list = batch.map((s) => encodeURIComponent(`${s}.NS`)).join(',');
    const json = await yahoo(`/v7/finance/quote?symbols=${list}&fields=trailingPE,marketCap`, true);
    for (const q of json?.quoteResponse?.result ?? []) {
      out.set(String(q.symbol).replace(/\.NS$/, ''), {
        pe: typeof q.trailingPE === 'number' ? q.trailingPE : null,
        marketCap: typeof q.marketCap === 'number' ? q.marketCap : null,
      });
    }
  });
  return out;
}

interface Profile {
  de: number | null;
  sector: string;
  industry: string;
  about: string;
  /** Year founded or incorporated, from the full description. */
  founded: number | null;
}

/** Debt to equity (Yahoo gives it as a percentage), industry and what the company does, for one stock. */
async function profile(symbol: string): Promise<Profile> {
  const json = await yahoo(`/v10/finance/quoteSummary/${encodeURIComponent(`${symbol}.NS`)}?modules=financialData,assetProfile`, true);
  const r = json?.quoteSummary?.result?.[0];
  const fin = r?.financialData ?? {};
  const pct = fin.debtToEquity?.raw;
  // Yahoo leaves the ratio out for a company with no debt at all.
  const de = typeof pct === 'number' ? pct / 100 : fin.totalDebt?.raw === 0 ? 0 : null;
  const p = r?.assetProfile ?? {};
  const summary = String(p.longBusinessSummary ?? '');
  return { de, sector: p.sector ?? '', industry: p.industry ?? '', about: shortAbout(summary), founded: foundedYear(summary) };
}

/** Daily bars for a Yahoo symbol over `range`, oldest first, one per date, and the dividends in that span. */
async function history(yahooSymbol: string, range: string): Promise<{ bars: Bar[]; dividends: Dividend[] }> {
  return parseChart(await yahoo(`/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=${range}&interval=1d&events=div`, false));
}

const chart = async (yahooSymbol: string, range: string): Promise<Bar[]> => (await history(yahooSymbol, range)).bars;

/** Yahoo's annual statement lines this screen reads, and the field each fills. */
const STATEMENT_LINES: Record<string, keyof Omit<Annual, 'year'>> = {
  annualTotalRevenue: 'revenue',
  annualNetIncome: 'netIncome',
  annualOperatingCashFlow: 'cfo',
  annualAccountsReceivable: 'receivables',
  annualInventory: 'inventory',
  annualEBIT: 'ebit',
  annualTotalAssets: 'totalAssets',
  annualCurrentLiabilities: 'currentLiabilities',
  annualPretaxIncome: 'pretax',
  annualOtherNonOperatingIncomeExpenses: 'otherIncome',
  annualInterestExpense: 'interest',
  annualStockholdersEquity: 'equity',
  annualCurrentAssets: 'currentAssets',
  annualFreeCashFlow: 'fcf',
  annualOrdinarySharesNumber: 'shares',
  annualCashDividendsPaid: 'dividendsPaid',
};

/** Rupees per US dollar, read before the statements: a few companies (Infosys, say) report to Yahoo in dollars. */
let usdInr = 0;

/** Profit over the last four quarters, the line the PE check compares against. */
const TTM_PROFIT = 'trailingNetIncomeCommonStockholders';

/** Up to five years of annual figures, oldest first, in rupees; and profit over the last four quarters. */
async function statements(symbol: string): Promise<{ years: Annual[]; ttmProfit: number | null }> {
  const s = encodeURIComponent(`${symbol}.NS`);
  const now = Math.floor(Date.now() / 1000);
  const json = await yahoo(
    `/ws/fundamentals-timeseries/v1/finance/timeseries/${s}?symbol=${s}&type=${[...Object.keys(STATEMENT_LINES), TTM_PROFIT].join(',')}&period1=${now - 6 * 365 * 86_400}&period2=${now}`,
    true,
  );
  const inRupees = (row: any, v: number) => (row?.currencyCode === 'USD' && usdInr > 0 ? v * usdInr : v);
  const byYear = new Map<string, Annual>();
  let ttm: { date: string; v: number } | null = null;
  for (const res of json?.timeseries?.result ?? []) {
    const type = res?.meta?.type?.[0];
    if (type === TTM_PROFIT) {
      for (const row of res[type] ?? []) {
        const v = row?.reportedValue?.raw;
        if (row?.asOfDate && typeof v === 'number' && (!ttm || row.asOfDate > ttm.date)) ttm = { date: row.asOfDate, v: inRupees(row, v) };
      }
      continue;
    }
    const field = STATEMENT_LINES[type];
    if (!field) continue;
    for (const row of res[type] ?? []) {
      const v = row?.reportedValue?.raw;
      if (!row?.asOfDate || typeof v !== 'number') continue;
      const a: Annual = byYear.get(row.asOfDate) ?? { year: String(row.asOfDate) };
      a[field] = field === 'shares' ? v : inRupees(row, v);
      byYear.set(row.asOfDate, a);
    }
  }
  return { years: [...byYear.values()].sort((a, b) => a.year.localeCompare(b.year)), ttmProfit: ttm?.v ?? null };
}

const NO_STATEMENTS = { years: [] as Annual[], ttmProfit: null };

/** About a year of Nifty 50 closes with the 200-session average on each day (from two years of prices). */
async function niftyTrend(): Promise<NiftyTrend | null> {
  return niftyTrendFrom(await chart('^NSEI', '2y'));
}

const DAY = 86_400_000;

// ---------- Main ----------

const started = Date.now();

console.log('NSE equity list…');
const equities = await nseEquities();
const names = new Map(equities.map((e) => [e.symbol, e.name]));
const listedOn = new Map(equities.map((e) => [e.symbol, e.listed]));
console.log(`  ${equities.length} equities`);

console.log('Yahoo: PE and market cap…');
await yahooSession();
const usdinr = toSeries(await chart('INR=X', '1y'), 3);
usdInr = usdinr.values.at(-1) ?? 0;
const quoted = await quotes(equities.map((e) => e.symbol));
if (quoted.size < equities.length / 2) throw new Error(`Yahoo returned quotes for only ${quoted.size} of ${equities.length} stocks`);
const peOk = [...quoted].filter(([, q]) => q.pe != null && q.pe > 0 && q.pe < MAX_PE && (q.marketCap ?? 0) > 0);
console.log(`  ${quoted.size} quoted, ${peOk.length} with PE between 0 and ${MAX_PE}`);

console.log('Yahoo: debt to equity…');
const profiles = await pool(peOk, PARALLEL, 'profiles', ([symbol]) => profile(symbol).catch(() => null));
const deMissing = profiles.filter((p) => p?.de == null).length;
const passing = peOk
  .map(([symbol, q], i) => ({ symbol, q, p: profiles[i] }))
  .filter(({ q, p }) => p && passesScreen(q.pe, p.de));
console.log(`  ${passing.length} pass both rules (${deMissing} had no debt figure)`);

console.log('NSE: surveillance lists and promoter holdings…');
await nseSession();
const watchlists = await surveillance();
const filings = await pool(passing, 3, 'shareholding', ({ symbol }) => shareholding(symbol).catch(() => [] as Filing[]));
if (filings.filter((f) => f.length).length < passing.length / 2) throw new Error('NSE returned shareholding for under half the stocks; not publishing a half-checked screen');
const excluded: Excluded[] = [];
/**
 * Name, sector, PE (checked against the company's own profit, see pe.ts), D/E and market cap; the long-term figures;
 * and a 'pe' flag when the corrected PE breaks the screen's rule.
 */
const base = (symbol: string, q: Quote, p: Profile, st: { years: Annual[]; ttmProfit: number | null }) => {
  const marketCap = Math.round(q.marketCap as number);
  const fund = fixStatementCurrency(fundamentals(st.years, marketCap), q.pe as number, usdInr);
  const pe = checkPe(Number((q.pe as number).toFixed(2)), marketCap, fund, st.ttmProfit);
  return {
    row: {
      symbol,
      name: names.get(symbol) ?? symbol,
      sector: p.sector,
      industry: p.industry,
      pe: pe.pe,
      de: Number((p.de as number).toFixed(3)),
      marketCap,
      peNote: pe.note,
      listed: listedOn.get(symbol) ?? null,
      founded: p.founded,
    },
    fund,
    peFlag: pe.corrected && pe.pe >= MAX_PE ? ({ group: 'pe', text: `${pe.note} That’s above the screen’s limit of ${MAX_PE}.` } as Flag) : null,
  };
};
/** Price-based fields for a filtered-out stock: 7-day move and technical score. */
const priceBits = (bars: Bar[]) => ({ chg7d: changeOverDays(bars, 7), chg1d: changeOverDays(bars, 1), tech: techScore(bars), priceDate: bars.at(-1)?.date });
const exclude = (symbol: string, q: Quote, p: Profile, holding: number[], flags: Flag[], st: { years: Annual[]; ttmProfit: number | null }, bars: Bar[]) => {
  const b = base(symbol, q, p, st);
  excluded.push({
    ...b.row,
    promoter: holding[0] ?? null,
    promoterChange: promoterChange(holding),
    flags: b.peFlag ? [b.peFlag, ...flags] : flags,
    fund: b.fund,
    ...priceBits(bars),
  });
};

const withHolding = passing.map((x, i) => ({ ...x, filings: filings[i], holding: filings[i].map((f) => f.promoter) }));
const promoterOk = withHolding.filter(({ holding }) => !promoterFlag(holding[0] ?? null));
// Filtered out on promoter holding: still listed (with a score) on the Stocks page, so their statements are read too.
const promoterOut = withHolding.filter(({ holding }) => promoterFlag(holding[0] ?? null));
const outYears = await pool(promoterOut, PARALLEL, 'statements', ({ symbol }) => statements(symbol).catch(() => NO_STATEMENTS));
const outBars = await pool(promoterOut, PARALLEL, 'prices', ({ symbol }) => chart(`${symbol}.NS`, '1y').catch(() => [] as Bar[]));
promoterOut.forEach(({ symbol, q, p, holding }, i) =>
  exclude(symbol, q, p!, holding, [promoterFlag(holding[0] ?? null)!, ...regulatoryFlags(symbol, watchlists)], outYears[i], outBars[i]),
);
console.log(`  ${promoterOk.length} with promoters holding ${MIN_PROMOTER}–${MAX_PROMOTER}%; ${watchlists.size} companies on NSE surveillance`);

console.log('Red-flag checks: statements, announcements, a year of prices…');
const checked = await pool(promoterOk, 3, 'checks', async ({ symbol }) => {
  const [st, news, prices] = await Promise.all([
    statements(symbol).catch(() => NO_STATEMENTS),
    announcements(symbol).catch(() => [] as Announcement[]),
    history(`${symbol}.NS`, '1y').catch(() => ({ bars: [] as Bar[], dividends: [] as Dividend[] })),
  ]);
  return { st, news, prices };
});

const stocks: Stock[] = [];
const passedFilings: { symbol: string; filings: Filing[] }[] = [];
let asOf = '';
promoterOk.forEach(({ symbol, q, p, holding, filings }, i) => {
  const { st, news, prices } = checked[i];
  const years = st.years;
  const financial = p!.sector === 'Financial Services';
  const flags = [
    ...cashFlags(years, financial),
    ...balanceFlags(years, financial),
    ...governanceFlags(news, holding, todayIST()),
    ...regulatoryFlags(symbol, watchlists),
  ];
  const b = base(symbol, q, p!, st);
  if (flags.length || b.peFlag) return exclude(symbol, q, p!, holding, flags, st, prices.bars);
  const s = priceStats(prices.bars);
  if (!s) return;
  if (s.asOf > asOf) asOf = s.asOf;
  stocks.push({
    ...b.row,
    close: s.close,
    low52: s.low52,
    low26: s.low26,
    low4: s.low4,
    sma200: s.sma200,
    promoter: holding[0],
    promoterChange: promoterChange(holding),
    roce: roce(years),
    divYield: dividendYield(prices.dividends, s.asOf, s.from, s.close),
    financialsChecked: years.length > 0,
    fii: null,
    dii: null,
    fiiChange: null,
    diiChange: null,
    fund: b.fund,
    ...priceBits(prices.bars),
  });
  passedFilings.push({ symbol, filings });
});
stocks.sort((a, b) => b.marketCap - a.marketCap);
excluded.sort((a, b) => b.marketCap - a.marketCap);
if (!stocks.length) throw new Error('No stocks passed; not overwriting the snapshot');
console.log(`  ${stocks.length} pass every check; ${excluded.length - (passing.length - promoterOk.length)} red-flagged`);

console.log('FII and DII: holdings per stock, daily and monthly flows…');
const held = await institutionalHoldings(passedFilings);
for (const s of stocks) {
  const h = holdingChange(Object.entries(held[s.symbol] ?? {}).filter((e): e is [string, [number, number]] => e[1] != null));
  if (!h) continue;
  Object.assign(s, { fii: h.fii, dii: h.dii, fiiChange: h.fiiChange, diiChange: h.diiChange });
}
const daily = await dailyFlows(() => nseJson('/api/fiidiiTradeReact'));
const monthly = await fpiMonthly();
console.log(`  ${stocks.filter((s) => s.fii != null).length} stocks with an FII/DII split; ${daily.length} days of flows; ${monthly?.length ?? 0} months of FPI figures`);

console.log('ETFs…');
const etfData = await etfs();
console.log(`  ${etfData.length} ETFs, ${etfData.filter((e) => (e.tradedValue ?? 0) >= LIQUID_MIN).length} liquid, ${etfData.filter((e) => e.indexPe != null).length} with index valuation`);

console.log('Google Trends: this week’s searches…');
const listedAll: Listed[] = equities.map((e) => ({ symbol: e.symbol, name: e.name, marketCap: quoted.get(e.symbol)?.marketCap ?? null }));
const trends = await googleTrends(listedAll);
if (trends) console.log(`  ${trends.top.length} most searched and ${trends.rising.length} rising, ${[...trends.top, ...trends.rising].filter((t) => t.symbol).length} matched to NSE stocks`);

console.log('Rupee, gold, crude, VIX and repo rate…');
const goldUsd = toSeries(await chart('GC=F', '1y'), 2);
const brent = toSeries(await chart('BZ=F', '1y'), 2);
const vix = toSeries(await chart('^INDIAVIX', '1y'), 2);
const repoRate = await repo();

console.log('Nifty trend and valuation…');
const nifty = await niftyTrend().catch(() => null);
const valuation = await niftyValuation();
if (valuation) console.log(`  Nifty PE on ${valuation.dates.length} days, latest ${valuation.pe.at(-1)}`);

const snapshot: Snapshot = {
  generatedAt: new Date().toISOString(),
  asOf,
  criteria: { maxPE: MAX_PE, maxDE: MAX_DE, minPromoter: MIN_PROMOTER, maxPromoter: MAX_PROMOTER },
  counts: {
    universe: equities.length,
    peOk: peOk.length,
    deMissing,
    deOk: passing.length,
    promoterOk: promoterOk.length,
    passed: stocks.length,
  },
  stocks,
  excluded,
  etfs: etfData,
  trends,
  flows: { monthly, daily },
  macro: {
    usdinr,
    gold: goldInRupees(goldUsd, usdinr),
    repo: repoRate,
    niftyValuation: valuation,
    nifty,
    vix,
    brent,
  },
};
// Filtered-out stocks are listed on the Stocks page too, so they get a description as well.
const about = Object.fromEntries(passing.filter(({ p }) => p?.about).map(({ symbol, p }) => [symbol, p!.about]));
mkdirSync(new URL('.', OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(snapshot));
writeFileSync(ABOUT_OUT, JSON.stringify(about));
// Every NSE equity, so the app can match the week's Google searches to stocks outside the screen too.
writeFileSync(EQUITIES_OUT, JSON.stringify(listedAll.map((l) => [l.symbol, l.name, l.marketCap ? Math.round(l.marketCap / 1e7) : 0])));
// A price for every NSE equity and ETF, so the Portfolio page can value a holding that isn't in the screen.
const quotesFile = await yahooQuotes([...equities.map((e) => e.symbol), ...etfData.map((e) => e.symbol)]);
if (quotesFile) writeFileSync(QUOTES_OUT, JSON.stringify(quotesFile));
console.log(`Wrote ${stocks.length} stocks to public/data/snapshot.json in ${Math.round((Date.now() - started) / 1000)} s`);
