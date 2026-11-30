// The market-wide data that doesn't depend on NSE's API (which turns away cloud servers): daily FII/DII flows
// (Moneycontrol, with NSE when it answers), NSDL's monthly FPI figures, Nifty's PE history from niftyindices.com,
// RBI's repo rate, Google Trends, and a closing price for every NSE stock and ETF.
//
// Shared by scripts/refresh.ts (the full refresh) and scripts/market.ts (just these), so a refresh that NSE
// blocks can't leave these widgets stuck on old data.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { todayIST } from '../src/lib/format.ts';
import { mergeDays, parseMoneycontrolFlows, parseNsdlMonthly, parseNseFlows, upsertDay } from '../src/lib/flows.ts';
import { buildIndex, exploreUrl, googleJson, relatedUrl, trendsFrom, TRENDS_HOME, type Listed } from '../src/lib/trends.ts';
import type { FlowDay, FlowMonth, NiftyValuation, QuotesFile, RepoChange, Trends } from '../src/lib/types.ts';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ROOT = new URL('..', import.meta.url);
export const REPO_HISTORY = new URL('data/repo-history.json', ROOT);
export const DAILY_FLOWS = new URL('data/fii-dii-daily.json', ROOT);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = 86_400_000;

/** "16 Oct 2026" or "16-Oct-2026" → "2026-10-16"; '' if it doesn't parse. */
export function isoFromNifty(s: string): string {
  const [d, mon, y] = String(s).trim().split(/[\s-]+/);
  const m = MONTHS.findIndex((x) => x.toLowerCase() === mon?.slice(0, 3).toLowerCase());
  return m < 0 || !/^\d{4}$/.test(y ?? '') ? '' : `${y}-${String(m + 1).padStart(2, '0')}-${d.padStart(2, '0')}`;
}

// ---------- FII and DII, daily ----------

/** Moneycontrol's last thirty sessions of FII/DII cash-market net buying; empty if the page can't be read. */
export async function moneycontrolFlows(): Promise<FlowDay[]> {
  try {
    const res = await fetch('https://www.moneycontrol.com/markets/fii-dii-data/', {
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-IN,en;q=0.9', Accept: 'text/html' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const days = parseMoneycontrolFlows(await res.text());
    if (!days.length) throw new Error('no figures on the page');
    return days;
  } catch (e) {
    console.warn(`  Moneycontrol FII/DII figures unavailable (${(e as Error).message})`);
    return [];
  }
}

/**
 * Adds the latest FII and DII figures to data/fii-dii-daily.json. NSE only publishes the latest day (and turns away
 * cloud servers), so Moneycontrol's last thirty sessions fill any days missed; NSE's own figure wins for its day.
 * `readNse` returns NSE's fiidiiTradeReact rows, or throws.
 */
export async function dailyFlows(readNse?: () => Promise<unknown>): Promise<FlowDay[]> {
  const today = todayIST();
  const saved: FlowDay[] = existsSync(DAILY_FLOWS) ? JSON.parse(readFileSync(DAILY_FLOWS, 'utf8')) : [];
  let days = mergeDays(saved, await moneycontrolFlows(), today);
  const fromNse = readNse ? parseNseFlows(await readNse().catch(() => null), isoFromNifty) : null;
  if (fromNse) days = upsertDay(days, fromNse);
  else if (readNse) console.warn('  NSE gave no FII/DII figures; used Moneycontrol and the saved days');
  if (JSON.stringify(days) !== JSON.stringify(saved)) writeFileSync(DAILY_FLOWS, `[\n${days.map((d) => `  ${JSON.stringify(d)}`).join(',\n')}\n]\n`);
  return days;
}

// ---------- NSDL ----------

const NSDL_MONTHLY = 'https://www.fpi.nsdl.co.in/web/Reports/Yearwise.aspx?RptType=6';
const htmlText = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

/** NSDL's monthly FPI net equity investment for this year and last. The page shows one year; the other comes from its year picker. */
export async function fpiMonthly(): Promise<FlowMonth[] | null> {
  const year = Number(todayIST().slice(0, 4));
  try {
    const first = await fetch(NSDL_MONTHLY, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
    const cookie = first.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const html = await first.text();
    const field = (name: string) => new RegExp(`name="${name}"[^>]*value="([^"]*)"`).exec(html)?.[1] ?? '';
    const prev = await fetch(NSDL_MONTHLY, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, Referer: NSDL_MONTHLY },
      body: new URLSearchParams({
        __EVENTTARGET: 'ddl',
        __EVENTARGUMENT: '',
        __VIEWSTATE: field('__VIEWSTATE'),
        __VIEWSTATEGENERATOR: field('__VIEWSTATEGENERATOR'),
        __EVENTVALIDATION: field('__EVENTVALIDATION'),
        ddl: String(year - 1),
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const section = (text: string, y: number) => text.slice(text.indexOf(`Calendar Year - ${y}`));
    const months = [
      ...parseNsdlMonthly(section(htmlText(await prev.text()), year - 1), year - 1),
      ...parseNsdlMonthly(section(htmlText(html), year), year),
    ];
    if (months.length < 6) throw new Error(`only ${months.length} months found`);
    return months.slice(-24);
  } catch (e) {
    console.warn(`  NSDL monthly FPI figures unavailable (${(e as Error).message})`);
    return null;
  }
}

// ---------- niftyindices.com ----------

/** NSE moved Nifty's PE to consolidated earnings in April 2021; earlier figures aren't comparable. */
const VALUATION_FROM = Date.UTC(2021, 3, 1);

/** 1617235200000 → "01-Apr-2021", the date format niftyindices.com asks for. */
const niftyDate = (t: number) => {
  const d = new Date(t);
  return `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
};

/** Nifty 50's daily PE, PB and dividend yield since April 2021. The site serves at most a year per request. */
export async function niftyValuation(): Promise<NiftyValuation | null> {
  const rows = new Map<string, [number, number, number]>();
  const to = Date.parse(todayIST());
  try {
    for (let start = VALUATION_FROM; start <= to; start += 365 * DAY) {
      const end = Math.min(start + 364 * DAY, to);
      const cinfo = `{'name':'NIFTY 50','startDate':'${niftyDate(start)}','endDate':'${niftyDate(end)}','indexName':'NIFTY 50'}`;
      const res = await fetch('https://www.niftyindices.com/BackPage/getpepbHistoricaldataDBtoString', {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          'Content-Type': 'application/json; charset=utf-8',
          Accept: 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Origin: 'https://www.niftyindices.com',
          Referer: 'https://www.niftyindices.com/reports/historical-data',
        },
        body: JSON.stringify({ cinfo }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json().catch(() => null);
      const list = typeof json?.d === 'string' ? JSON.parse(json.d) : Array.isArray(json) ? json : json?.d;
      if (!Array.isArray(list)) throw new Error('unexpected reply');
      for (const r of list) {
        const date = isoFromNifty(r.DATE);
        const [pe, pb, dy] = [Number(r.pe), Number(r.pb), Number(r.divYield)];
        if (date && pe > 0) rows.set(date, [pe, pb, dy]);
      }
    }
  } catch (e) {
    console.warn(`  Nifty PE history unavailable (${(e as Error).message}); the page will say so`);
    return null;
  }
  const dates = [...rows.keys()].sort();
  if (dates.length < 20) return null;
  return {
    dates,
    pe: dates.map((d) => rows.get(d)![0]),
    pb: dates.map((d) => rows.get(d)![1]),
    dy: dates.map((d) => rows.get(d)![2]),
  };
}

// ---------- RBI ----------

/** The policy repo rate shown on RBI's home page, or null if the page couldn't be read. */
async function rbiRepoRate(): Promise<number | null> {
  try {
    const res = await fetch('https://www.rbi.org.in/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
    const text = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
    const rate = Number(/Policy Repo Rate\s*:?\s*(\d+(?:\.\d+)?)\s*%/i.exec(text)?.[1]);
    return rate > 0 && rate < 20 ? rate : null;
  } catch {
    return null;
  }
}

export async function repo(): Promise<{ current: number; history: RepoChange[] }> {
  const history = JSON.parse(readFileSync(REPO_HISTORY, 'utf8')) as RepoChange[];
  const last = history[history.length - 1];
  const live = await rbiRepoRate();
  if (live == null) {
    console.warn(`  Couldn't read the repo rate from rbi.org.in; using the last known ${last.rate}%`);
    return { current: last.rate, history };
  }
  if (live !== last.rate) {
    // Dated the day it's noticed: the refresh runs daily, so that's at most a day after RBI's announcement.
    history.push({ date: todayIST(), rate: live });
    const lines = history.map((c) => `  { "date": "${c.date}", "rate": ${c.rate} }`);
    writeFileSync(REPO_HISTORY, `[\n${lines.join(',\n')}\n]\n`);
    console.log(`  Repo rate changed: ${last.rate}% → ${live}%, added to data/repo-history.json`);
  }
  return { current: live, history };
}

// ---------- Google Trends ----------

/** The past seven days' Google searches for "share price" in India, matched to NSE stocks; null if Google doesn't answer. */
export async function googleTrends(listed: Listed[]): Promise<Trends | null> {
  const get = async (url: string, cookie: string) => {
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-IN,en;q=0.9', Cookie: cookie }, signal: AbortSignal.timeout(30_000) });
      if (res.ok) return res.text();
      await res.body?.cancel();
      if (res.status !== 429 || attempt >= 2) throw new Error(`HTTP ${res.status}`);
      await sleep(15_000);
    }
  };
  try {
    const home = await fetch(TRENDS_HOME, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
    await home.body?.cancel();
    const cookie = home.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const related = relatedUrl(googleJson(await get(exploreUrl(), cookie)));
    if (!related) throw new Error('no related-queries widget');
    return trendsFrom(googleJson(await get(related.url, cookie)), related.widget, buildIndex(listed), todayIST());
  } catch (e) {
    console.warn(`  Google Trends unavailable (${(e as Error).message}); the widget will say so`);
    return null;
  }
}

// ---------- Prices for every NSE stock and ETF ----------

/** Prices for `symbols` (NSE tickers) from Yahoo's quote API, 100 per request. Needs Yahoo's cookie and crumb. */
export async function yahooQuotes(symbols: string[]): Promise<QuotesFile | null> {
  try {
    const home = await fetch('https://fc.yahoo.com', { headers: { 'User-Agent': UA }, redirect: 'manual' });
    await home.body?.cancel();
    const cookie = home.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const res = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', { headers: { 'User-Agent': UA, Cookie: cookie } });
    const crumb = (await res.text()).trim();
    if (!res.ok || !crumb || crumb.includes('<')) throw new Error(`no crumb (HTTP ${res.status})`);

    const batches: string[][] = [];
    for (let i = 0; i < symbols.length; i += 100) batches.push(symbols.slice(i, i + 100));
    const rows = new Map<string, QuotesFile['rows'][number]>();
    let next = 0;
    const worker = async () => {
      while (next < batches.length) {
        const batch = batches[next++];
        const list = batch.map((s) => encodeURIComponent(`${s}.NS`)).join(',');
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const r = await fetch(`https://query2.finance.yahoo.com/v7/finance/quote?symbols=${list}&fields=regularMarketPrice,regularMarketChangePercent,regularMarketTime,trailingPE&crumb=${encodeURIComponent(crumb)}`, {
              headers: { 'User-Agent': UA, Accept: 'application/json', Cookie: cookie },
              signal: AbortSignal.timeout(30_000),
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            for (const q of (await r.json())?.quoteResponse?.result ?? []) {
              const price = Number(q.regularMarketPrice);
              if (!(price > 0)) continue;
              const day = typeof q.regularMarketTime === 'number' ? new Date((q.regularMarketTime + 5.5 * 3600) * 1000).toISOString().slice(0, 10) : '';
              rows.set(String(q.symbol).replace(/\.NS$/, ''), [
                String(q.symbol).replace(/\.NS$/, ''),
                Math.round(price * 100) / 100,
                typeof q.trailingPE === 'number' && q.trailingPE > 0 ? Math.round(q.trailingPE * 100) / 100 : null,
                typeof q.regularMarketChangePercent === 'number' ? Math.round(q.regularMarketChangePercent * 100) / 100 : null,
                day,
              ]);
            }
            break;
          } catch {
            await sleep(1500 * attempt);
          }
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (rows.size < symbols.length / 2) throw new Error(`prices for only ${rows.size} of ${symbols.length} symbols`);
    const list = [...rows.values()].sort((a, b) => a[0].localeCompare(b[0]));
    const date = list.reduce((m, r) => (r[4] > m ? r[4] : m), '');
    return { at: new Date().toISOString(), date, rows: list };
  } catch (e) {
    console.warn(`  Prices for the Portfolio page unavailable (${(e as Error).message})`);
    return null;
  }
}

export type { Listed };
