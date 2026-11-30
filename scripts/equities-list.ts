// Writes public/data/equities.json (every NSE equity: symbol, name, market cap in ₹ crore where known) from
// data/EQUITY_L.csv and the snapshot, for a data file made before `npm run refresh` wrote it itself. The app uses
// it to match the week's Google searches to stocks, including those outside the screen.
import { readFileSync, writeFileSync } from 'node:fs';
import { tidyName } from '../src/lib/trends.ts';
import type { Snapshot } from '../src/lib/types.ts';

const root = new URL('..', import.meta.url);
const snap = JSON.parse(readFileSync(new URL('public/data/snapshot.json', root), 'utf8')) as Snapshot;
const mcap = new Map([...snap.stocks, ...snap.excluded].map((s) => [s.symbol, Math.round(s.marketCap / 1e7)]));
const [head, ...rows] = readFileSync(new URL('data/EQUITY_L.csv', root), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
const cols = head.split(',').map((c) => c.trim());
const [si, ni, se] = ['SYMBOL', 'NAME OF COMPANY', 'SERIES'].map((c) => cols.indexOf(c));
const out: [string, string, number][] = [];
for (const r of rows) {
  // Names can hold commas inside quotes: take symbol from the front and series/name from a quote-aware split.
  const cells = r.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').trim());
  if (!['EQ', 'BE'].includes(cells[se])) continue;
  out.push([cells[si], tidyName(cells[ni]), mcap.get(cells[si]) ?? 0]);
}
writeFileSync(new URL('public/data/equities.json', root), JSON.stringify(out));
console.log(`${out.length} equities`);
