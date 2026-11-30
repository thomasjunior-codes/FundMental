// Refreshes the market-wide widgets in public/data/snapshot.json without NSE's API: FII/DII daily flows
// (Moneycontrol, plus NSE when it answers), NSDL's monthly FPI figures, Nifty's PE history, RBI's repo rate and
// Google Trends; and writes public/data/quotes.json (a price for every NSE equity and ETF, for the Portfolio page).
// Company filings, promoter holdings and red flags stay as they were.
//
// Usage: npm run market   (under a minute)
//
// The GitHub workflow runs it after the full refresh, and after `npm run update` when NSE turns the refresh away,
// so these widgets move every day whether or not NSE answers.
import { readFileSync, writeFileSync } from 'node:fs';
import type { Listed } from '../src/lib/trends.ts';
import type { Snapshot } from '../src/lib/types.ts';
import { dailyFlows, fpiMonthly, googleTrends, niftyValuation, repo, yahooQuotes } from './sources.ts';

const DATA = new URL('../public/data/', import.meta.url);
const SNAPSHOT = new URL('snapshot.json', DATA);
const EQUITIES = new URL('equities.json', DATA);
const QUOTES = new URL('quotes.json', DATA);

const snap = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as Snapshot;
const equities = JSON.parse(readFileSync(EQUITIES, 'utf8')) as [string, string, number][];
const listed: Listed[] = equities.map(([symbol, name, cr]) => ({ symbol, name, marketCap: cr ? cr * 1e7 : null }));

console.log('FII and DII: daily flows…');
const daily = await dailyFlows();
console.log(`  ${daily.length} days, latest ${daily.at(-1)?.date ?? 'none'}`);

console.log('NSDL: monthly FPI…');
const monthly = (await fpiMonthly()) ?? snap.flows?.monthly ?? null;
console.log(`  ${monthly?.length ?? 0} months, latest ${monthly?.at(-1)?.month ?? 'none'}`);

console.log('Nifty PE history…');
const valuation = (await niftyValuation()) ?? snap.macro.niftyValuation;
console.log(`  latest ${valuation?.dates.at(-1) ?? 'none'}${valuation?.estimatedAfter ? ` (estimated after ${valuation.estimatedAfter})` : ''}`);

console.log('Repo rate…');
const repoRate = await repo();
console.log(`  ${repoRate.current}%`);

console.log('Google Trends…');
const trends = (await googleTrends(listed)) ?? snap.trends;
console.log(`  week to ${trends?.to ?? 'none'}`);

console.log('Prices for the Portfolio page…');
const symbols = [...listed.map((l) => l.symbol), ...(snap.etfs ?? []).map((e) => e.symbol)];
const quotes = await yahooQuotes(symbols);
if (quotes) {
  writeFileSync(QUOTES, JSON.stringify(quotes));
  console.log(`  ${quotes.rows.length} prices, latest ${quotes.date}`);
}

writeFileSync(
  SNAPSHOT,
  JSON.stringify({ ...snap, trends, flows: { monthly, daily }, macro: { ...snap.macro, niftyValuation: valuation, repo: repoRate } } satisfies Snapshot),
);
console.log('Wrote public/data/snapshot.json');
