import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Meta } from '../types.ts';
import { UA } from './yahoo.ts';

/** NSE's own list of the Nifty 200: what the fund may buy. */
const LIST_URL = 'https://nsearchives.nseindia.com/content/indices/ind_nifty200list.csv';

/** Always-available instruments: the index fund the fund is judged against, and a gold ETF for its defensive sleeve. */
export const BENCHMARK: Meta = { symbol: 'NIFTYBEES', name: 'Nippon India ETF Nifty 50 BeES', sector: 'Index fund', cls: 'equity-etf' };
export const GOLD: Meta = { symbol: 'GOLDBEES', name: 'Nippon India ETF Gold BeES', sector: 'Gold', cls: 'gold-etf' };

/** "Tata Consultancy Services Ltd." → "Tata Consultancy Services". */
const tidy = (n: string) => n.replace(/\s+(limited|ltd\.?)$/i, '').replace(/\s+/g, ' ').trim();

/** Splits one CSV line, honouring quoted commas. */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const c of line) {
    if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** Companies from NSE's index CSV (Company Name, Industry, Symbol, Series, ISIN), equity series only. */
export function parseIndexCsv(csv: string): Meta[] {
  const rows = csv.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).map(cells);
  const head = rows.shift() ?? [];
  const at = (n: string) => head.findIndex((h) => h.toLowerCase() === n);
  const [iName, iInd, iSym, iSeries] = [at('company name'), at('industry'), at('symbol'), at('series')];
  if (iName < 0 || iSym < 0) return [];
  return rows
    .filter((r) => r[iSym] && (iSeries < 0 || r[iSeries] === 'EQ'))
    .map((r) => ({ symbol: r[iSym], name: tidy(r[iName]), sector: r[iInd] || 'Other', cls: 'stock' as const }));
}

/**
 * The Nifty 200, fresh from NSE; if NSE won't answer, the copy saved at `cache` on the last good run.
 * Throws only when there is neither.
 */
export async function loadUniverse(cache: string): Promise<Meta[]> {
  try {
    const res = await fetch(LIST_URL, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = parseIndexCsv(await res.text());
    if (list.length < 150) throw new Error(`only ${list.length} companies in the list`);
    writeFileSync(cache, `[\n${list.map((m) => `  ${JSON.stringify(m)}`).join(',\n')}\n]\n`);
    return list;
  } catch (e) {
    if (!existsSync(cache)) throw new Error(`NSE's Nifty 200 list is unavailable (${(e as Error).message}) and none is saved`);
    console.warn(`  NSE's Nifty 200 list didn't download (${(e as Error).message}); using the saved copy`);
    return JSON.parse(readFileSync(cache, 'utf8'));
  }
}
