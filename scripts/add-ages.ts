// One-off: adds NSE listing dates (and founding years where the saved company descriptions state them) to an
// existing public/data/snapshot.json, from data/EQUITY_L.csv and data/eq_etfseclist.csv. `npm run refresh` fills
// these in itself (with founding years from each company's full profile); this is for a snapshot made before it did.
import { readFileSync, writeFileSync } from 'node:fs';
import { foundedYear, parseNseDate } from '../src/lib/age.ts';
import type { Snapshot } from '../src/lib/types.ts';

const root = new URL('..', import.meta.url);
const file = new URL('public/data/snapshot.json', root);
const snap = JSON.parse(readFileSync(file, 'utf8')) as Snapshot;
const about = JSON.parse(readFileSync(new URL('public/data/about.json', root), 'utf8')) as Record<string, string>;

/** Simple CSV (no quoted commas in these two files' date columns); header names trimmed. */
function dates(path: string, symCol: string, dateCol: string): Map<string, string> {
  const [head, ...rows] = readFileSync(new URL(path, root), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const cols = head.split(',').map((c) => c.trim());
  const si = cols.indexOf(symCol);
  const di = cols.indexOf(dateCol);
  const out = new Map<string, string>();
  for (const r of rows) {
    const cells = r.split(',');
    const d = parseNseDate(cells[di] ?? '');
    if (d) out.set(cells[si].trim(), d);
  }
  return out;
}

const eq = dates('data/EQUITY_L.csv', 'SYMBOL', 'DATE OF LISTING');
const etf = dates('data/eq_etfseclist.csv', 'Symbol', 'DateofListing');
let n = 0;
for (const s of [...snap.stocks, ...snap.excluded]) {
  s.listed ??= eq.get(s.symbol) ?? null;
  s.founded ??= foundedYear(about[s.symbol] ?? '');
  if (s.listed) n++;
}
for (const e of snap.etfs ?? []) e.listed ??= etf.get(e.symbol) ?? null;
writeFileSync(file, JSON.stringify(snap));
console.log(`Listing dates for ${n} stocks and ${(snap.etfs ?? []).filter((e) => e.listed).length} ETFs; founding years for ${[...snap.stocks, ...snap.excluded].filter((s) => s.founded).length}`);
