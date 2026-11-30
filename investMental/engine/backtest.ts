// Replays the fund's rules over the past, to see how they would have done against the index fund, and saves the
// result for the page (data/backtest.json).
//
// Usage: node investMental/engine/backtest.ts [--from=2012-01-02] [--cache]
//
// It is a rehearsal, not proof. It uses today's Nifty 200 (stocks that later failed or left the index are missing,
// which flatters the result), prices from Yahoo, and no news. Two checks size that flattery: a placebo that picks
// stocks at random under the same rules, and the return of simply holding every Nifty 200 stock. The live fund,
// which starts from nothing and accumulates, is the only unbiased test.
import { readFileSync, writeFileSync } from 'node:fs';
import { buildBrain } from '../src/brain/brain.ts';
import type { Calendar } from '../src/brain/events.ts';
import { benchCagr, equalWeightHold } from '../src/fund/bias.ts';
import { CONFIG, type Config } from '../src/fund/config.ts';
import { derive } from '../src/fund/derive.ts';
import { performance, periodReturns, tradeStats } from '../src/fund/report.ts';
import { runBacktest, type BacktestResult } from '../src/fund/sim.ts';
import { mean, round } from '../src/util.ts';
import { loadPanel, path, ROOT } from './common.ts';

const arg = (name: string, fallback = '') => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const from = arg('from', '2012-01-02');
const useCache = process.argv.includes('--cache');
const PLACEBO_RUNS = 20;

console.log('Reading market data…');
const { panel } = await loadPanel({
  from: '2007-01-01',
  stocksFrom: '2007-01-01',
  cacheDir: useCache ? path(new URL('.cache/', ROOT)) : undefined,
  maxAgeMs: 24 * 3_600_000,
  log: (s) => console.log(s),
});
const derived = derive(panel);
const cal = JSON.parse(readFileSync(path(new URL('data/calendar.json', ROOT)), 'utf8')) as Calendar;
const repoNow = JSON.parse(readFileSync(path(new URL('../data/repo-history.json', ROOT)), 'utf8')) as Calendar['repo'];
cal.repo = [...cal.repo, ...repoNow.filter((r) => r.date > '2020-01-01')];

console.log('Learning from past events…');
const brain = buildBrain(panel, cal, CONFIG);
console.log(`  ${brain.records.length} events found, ${brain.tests.length} forecasts tested on unseen days`);

const f = (x: number | null, d = 1) => (x == null ? '–' : `${(x * 100).toFixed(d)}%`);
const run = (cfg: Config, learned = true): BacktestResult => runBacktest({ panel, derived, cfg, overlayAt: learned ? (t) => brain.overlayAt(t) : undefined }, from);

console.log(`\nRunning ${from} → ${panel.dates.at(-1)}…`);
const main = run(CONFIG);
const priceOnly = run(CONFIG, false);
const perf = performance(main.rows, CONFIG.cashYield)!;
const trades = tradeStats(main.trades, main.rows);
const exposure = mean(main.rows.map((r) => r.exposure));
console.log(`Fund ${f(perf.fund.cagr)} a year vs index fund ${f(perf.bench.cagr)}; worst fall ${f(perf.fund.maxDrawdown)} vs ${f(perf.bench.maxDrawdown)}; Sharpe ${perf.fund.sharpe?.toFixed(2)} vs ${perf.bench.sharpe?.toFixed(2)}`);

// ---- Variants: every one run and reported, none chosen. ----
interface Variant {
  label: string;
  cagr: number | null;
  maxDrawdown: number;
  sharpe: number | null;
  trades: number;
}
const summarise = (label: string, r: BacktestResult): Variant => {
  const p = performance(r.rows, CONFIG.cashYield)!;
  return { label, cagr: p.fund.cagr == null ? null : round(p.fund.cagr, 4), maxDrawdown: round(p.fund.maxDrawdown, 4), sharpe: p.fund.sharpe == null ? null : round(p.fund.sharpe, 2), trades: r.trades.length };
};
const variants: Variant[] = [
  summarise('The fund as it runs live', main),
  summarise('Price rules only (no learned layers)', priceOnly),
  summarise('No market-state rules: always fully invested', run({ ...CONFIG, exposure: { ...CONFIG.exposure, floor: 1 } })),
  summarise('No stop-losses', run({ ...CONFIG, hardStop: 0.99, trailStop: 0.99 })),
  summarise('Tighter stop-loss (8%)', run({ ...CONFIG, hardStop: 0.08 })),
  summarise('Looser stop-loss (16%)', run({ ...CONFIG, hardStop: 0.16 })),
  summarise('8 holdings', run({ ...CONFIG, maxPositions: 8, keepRank: 16 })),
  summarise('16 holdings', run({ ...CONFIG, maxPositions: 16, keepRank: 32 })),
  summarise('Narrower mandate: 60 most-traded stocks', run({ ...CONFIG, universeTop: 60 })),
  summarise('Wider mandate: 150 most-traded stocks', run({ ...CONFIG, universeTop: 150 })),
  summarise('Momentum only, no steadiness tilt', run({ ...CONFIG, weightMom121: 0.6, weightMom61: 0.4, weightLowVol: 0 })),
  summarise('Harsher fills: 0.5% slippage on every trade', run({ ...CONFIG, sessionSlippage: 0.005 })),
  summarise('The old way: decide after the close, fill at the next open', run({ ...CONFIG, execution: 'next-open' })),
];
for (const v of variants) console.log(`  ${v.label.padEnd(48)} ${f(v.cagr).padStart(6)}  worst fall ${f(v.maxDrawdown).padStart(7)}  Sharpe ${v.sharpe?.toFixed(2)}`);

// ---- Placebo: random stocks, same rules. ----
const placeboCagr: number[] = [];
for (let seed = 1; seed <= PLACEBO_RUNS; seed++) {
  const p = performance(run({ ...CONFIG, placeboSeed: seed }).rows, CONFIG.cashYield)!;
  if (p.fund.cagr != null) placeboCagr.push(p.fund.cagr);
}
const placebo = { runs: placeboCagr.length, mean: round(mean(placeboCagr), 4), min: round(Math.min(...placeboCagr), 4), max: round(Math.max(...placeboCagr), 4) };
console.log(`Placebo (${placebo.runs} random-pick runs): ${f(placebo.mean)} a year on average, from ${f(placebo.min)} to ${f(placebo.max)}`);

// ---- Hindsight gauge. ----
const eq = equalWeightHold(panel, from, CONFIG.startCash);
const eqYears = (Date.parse(eq.dates.at(-1)!) - Date.parse(eq.dates[0])) / (365.25 * 86_400_000);
const eqCagr = (eq.values.at(-1)! / CONFIG.startCash) ** (1 / eqYears) - 1;
const bias = { equalWeightCagr: round(eqCagr, 4), indexCagr: round(benchCagr(panel, from, panel.dates.at(-1)!) ?? NaN, 4) };
console.log(`Hindsight gauge: holding every Nifty 200 stock equally returned ${f(bias.equalWeightCagr)} a year; the Nifty 50 index fund ${f(bias.indexCagr)}`);

// ---- Save for the page. ----
const weekly = main.rows.filter((_, i) => i % 5 === 0 || i === main.rows.length - 1);
const eqAt = new Map(eq.dates.map((d, i) => [d, eq.values[i]]));
const out = {
  generatedAt: new Date().toISOString(),
  from: main.rows[0].date,
  to: main.rows.at(-1)!.date,
  startCash: CONFIG.startCash,
  performance: perf,
  years: periodReturns(main.rows, 'year').map((y) => ({ ...y, fund: round(y.fund, 4), bench: round(y.bench, 4) })),
  nav: {
    dates: weekly.map((r) => r.date),
    fund: weekly.map((r) => Math.round(r.nav)),
    bench: weekly.map((r) => Math.round(r.bench)),
    equalWeight: weekly.map((r) => Math.round(eqAt.get(r.date) ?? NaN)),
  },
  trades: { ...trades, best: undefined, worst: undefined, averageExposure: round(exposure, 3) },
  variants,
  placebo,
  bias,
  forecast: brain.view(panel.dates.length - 1).forecast?.skill ?? null,
  caveats: [
    'Tested on today’s Nifty 200, so companies that failed or dropped out of the index are missing: this flatters the result.',
    'Prices come from Yahoo Finance and taxes are not counted. The live fund trades around 3:00 pm; daily history has no 3:00 pm price, so the back-test fills at the day’s close with 0.2% slippage and 2025 Indian delivery charges. In 59 days of 5-minute data the 3:00 pm price differed from the close by about 0.4% (one standard deviation) and by only 0.1% on average, which is why that is a fair stand-in.',
    'There is no news in the backtest: only the price-based rules and what past price events taught (learned walk-forward, using only what was known at each date).',
    'The live fund starts from nothing and builds a real track record day by day. That is the only unbiased test.',
  ],
};
writeFileSync(path(new URL('data/backtest.json', ROOT)), JSON.stringify(out));
console.log(`Saved data/backtest.json (${Math.round(JSON.stringify(out).length / 1024)} KB)`);
