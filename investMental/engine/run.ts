// The fund's daily run: read the market and the news, learn, and trade, with nobody watching.
//
// Usage: npm run invest            (add --reset to start the fund again from ₹5,00,000, --no-news to skip headlines)
//
// A GitHub workflow runs it after every trading day. Each run picks up where the saved ledger stopped, so a missed
// day is replayed in order (without that day's news, which can't be fetched afterwards) and nothing is skipped or
// counted twice. Running it twice on the same day changes nothing except the news and the page's data.
import { existsSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { seal } from '../src/crypto.ts';
import { buildBrain, type LiveInputs } from '../src/brain/brain.ts';
import { buildStockIndex, NEWS_ONLY } from '../src/brain/classify.ts';
import type { Calendar } from '../src/brain/events.ts';
import { liveStats, readNews, sentimentSkill, type DayNews, type Desk } from '../src/brain/newsDesk.ts';
import { fetchFeeds, type Fetched } from '../src/data/feeds.ts';
import { CONFIG } from '../src/fund/config.ts';
import { derive } from '../src/fund/derive.ts';
import { writeJournal } from '../src/fund/journal.ts';
import { executeOrders, navAt, newState } from '../src/fund/ledger.ts';
import { performance, periodReturns, tradeStats } from '../src/fund/report.ts';
import { benchValue, stepDay, type DayResult } from '../src/fund/sim.ts';
import { decide } from '../src/fund/strategy.ts';
import { pendingViews, positionViews, rulesText, type BrainJson, type FundView, type Journal, type NewsFeedItem } from '../src/fund/view.ts';
import { rankStocks } from '../src/signals/stock.ts';
import { emptyOverlay, type NavRow, type Overlay, type Trade } from '../src/types.ts';
import { ALGORITHM_NOTES, type StateFile } from '../src/backup.ts';
import { SESSION_DONE_MINUTES } from '../src/data/yahoo.ts';
import { istNow, round } from '../src/util.ts';
import { scoreStock } from '../../src/lib/score.ts';
import { DATA, loadPanel, path, ROOT } from './common.ts';
import { fundKey } from './secret.ts';
import { loadStored, readJson, resetStored, saveStored, type Stored } from './store.ts';

/** NSE's cash session closes at 3:30 pm India time. */
const SESSION_CLOSE_MINUTES = 15 * 60 + 30;

const args = new Set(process.argv.slice(2));
const now = new Date();
const log = (s: string) => console.log(s);
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

if (args.has('--reset')) {
  resetStored();
  log('Reset: the fund starts again from ₹5,00,000.');
}

// The fund trades in the afternoon session at the live price (CONFIG.execution). From `sessionFrom` on, today's bar is
// kept, even while it is still forming; before that, or in next-open mode, only complete days are read.
const ist = istNow(now);
const session = CONFIG.execution === 'session';
const keepToday = session && ist.minutes >= CONFIG.sessionFrom;
const stillTrading = keepToday && ist.minutes < SESSION_DONE_MINUTES;

log('investMental: reading the market…');
const { panel, universe } = await loadPanel({
  from: '2007-01-01',
  stocksFrom: '2023-09-01',
  cacheDir: process.env.INVEST_CACHE ? path(new URL('.cache/', ROOT)) : undefined,
  maxAgeMs: keepToday ? 5 * 60_000 : 30 * 60_000,
  now,
  keepToday,
  log,
});
const derived = derive(panel);
const lastT = panel.dates.length - 1;
const asOf = panel.dates[lastT];
// Prices are live (not yet a final close) while the market is open and today's bar is the last one.
const provisional = stillTrading && asOf === ist.date;
log(`  last trading day in the data: ${asOf}${provisional ? ` (the market is open: trading at live prices as of ${String(Math.floor(ist.minutes / 60)).padStart(2, '0')}:${String(ist.minutes % 60).padStart(2, '0')} IST)` : ''}`);
if (session && !keepToday) log(`  before ${Math.floor(CONFIG.sessionFrom / 60)}:00 IST: today's trading waits for the afternoon run`);

const cal = readJson<Calendar>('calendar.json', { repo: [], budgets: [], elections: [] });
const parentRepo = path(new URL('../data/repo-history.json', ROOT));
if (existsSync(parentRepo)) cal.repo = [...cal.repo, ...(JSON.parse(readFileSync(parentRepo, 'utf8')) as Calendar['repo']).filter((r) => r.date > '2020-01-01')];

log('Learning from past events…');
const brain = buildBrain(panel, cal, CONFIG);

// ---- The news ----
let desk: Desk | null = null;
let feeds: Fetched | null = null;
if (!args.has('--no-news')) {
  log('Reading the news…');
  try {
    feeds = await fetchFeeds(now);
    desk = readNews(feeds.items, buildStockIndex(universe), now);
    log(`  ${feeds.ok} feeds, ${feeds.items.length} headlines, ${desk.stories.length} stories; in force: ${desk.active.map((a) => a.label).join(', ') || 'nothing notable'}`);
    if (feeds.failed.length) log(`  feeds that didn't answer: ${feeds.failed.join(', ')}`);
  } catch (e) {
    log(`  the news could not be read (${(e as Error).message}); trading on prices alone today`);
  }
}

// ---- FundMental's view of each company (optional: the main dashboard's screen and red flags) ----
interface FundMentalView {
  avoid: Record<string, string>;
  bonus: Overlay['bonus'];
}
function fundMental(): FundMentalView {
  const out: FundMentalView = { avoid: {}, bonus: {} };
  const f = path(new URL('../public/data/snapshot.json', ROOT));
  if (!existsSync(f)) return out;
  try {
    const snap = JSON.parse(readFileSync(f, 'utf8'));
    const inUniverse = new Set(universe.map((m) => m.symbol));
    for (const x of snap.excluded ?? []) {
      const flag = (x.flags ?? []).find((fl: { group: string }) => ['cash', 'balance', 'governance', 'regulatory'].includes(fl.group));
      if (flag && inUniverse.has(x.symbol)) out.avoid[x.symbol] = `FundMental red flag: ${flag.text}`;
    }
    for (const s of snap.stocks ?? []) {
      if (!inUniverse.has(s.symbol)) continue;
      const score = scoreStock({ ...s, fund: s.fund ?? null }).total;
      if (score >= 7) out.bonus[s.symbol] = { pts: 0.15, why: `FundMental long-term score ${score.toFixed(1)}/10` };
    }
  } catch {
    /* the snapshot is optional */
  }
  return out;
}
const fm = fundMental();
log(`  FundMental: ${Object.keys(fm.avoid).length} red-flagged and ${Object.keys(fm.bonus).length} high-scoring names in the fund's universe`);

// ---- Today's overlay: price events, the forecast, the news, and FundMental ----
const stored: Stored = await loadStored();
const newsLog: DayNews[] = stored.newsLog.filter((d) => d.date !== asOf);
const view0 = brain.view(lastT);
const live = liveStats(newsLog, panel.dates, panel.macro.nifty, view0.baseline20, CONFIG.minEventSamples);
const liveInputs: LiveInputs = {
  newsActive: new Map((desk?.active ?? []).map((a) => [a.type, a.weight])),
  avoid: { ...fm.avoid, ...(desk?.avoid ?? {}) },
  bonus: fm.bonus,
  notes: [],
};
let livePts = 0;
for (const a of desk?.active ?? []) {
  const s = live.find((x) => x.type === a.type && x.usable);
  if (s) {
    livePts += a.weight * s.effect * 200;
    liveInputs.notes.push(`${s.label} in the news: after ${s.n} earlier occasions the Nifty beat its normal 20 days by ${(s.excess20! * 100).toFixed(1)}%`);
  }
}
livePts = round(clamp(livePts, -CONFIG.maxPlaybookPts / 2, CONFIG.maxPlaybookPts / 2), 1);
const overlayLast: Overlay = brain.overlayAt(lastT, liveInputs);
overlayLast.exposurePts = round(overlayLast.exposurePts + livePts, 1);
const view = brain.view(lastT, liveInputs);

// ---- Step the fund through every day it hasn't seen ----
const first = !stored.state;
// --open=2026-09-01 opens the fund on an earlier day and replays from there: for trying the page with some history.
// The record it makes is a replay, not a live one; the official start is the plain `--reset`.
const openAt = process.argv.find((a) => a.startsWith('--open='))?.slice('--open='.length);
const t0 = first && openAt ? panel.dates.findIndex((d) => d >= openAt) : -1;
const state = stored.state ?? newState(t0 >= 0 ? panel.dates[t0] : asOf, CONFIG.startCash);
const env = { panel, derived, cfg: CONFIG, applySplits: true, overlayAt: (t: number) => (t === lastT ? overlayLast : brain.overlayAt(t)) };
const todo: number[] = first ? (t0 >= 0 ? panel.dates.map((_, t) => t).filter((t) => t >= t0) : [lastT]) : panel.dates.map((d, t) => (d > state.lastDate ? t : -1)).filter((t) => t >= 0);
if (first) log(`The fund opens with ₹${CONFIG.startCash.toLocaleString('en-IN')} ${provisional && t0 < 0 ? 'at live prices on' : 'at the close of'} ${panel.dates[t0 >= 0 ? t0 : lastT]}${t0 >= 0 ? ' and is replayed to today (a test run, not a live record)' : ''}.`);
else log(todo.length ? `Replaying ${todo.length} trading day${todo.length > 1 ? 's' : ''} since ${state.lastDate}…` : `Already up to date as of ${state.lastDate}.`);

const rows: NavRow[] = [...stored.rows];
const trades: Trade[] = [...stored.trades];
const journal: Journal[] = [...stored.journal];
let result: DayResult | null = null;

// A day traded while the market was open was valued at the live price. Now that its close is known, value it again.
// (The holdings haven't changed since, because the state is saved at the end of that day's run.)
{
  const last = rows.at(-1);
  const at = last ? panel.dates.indexOf(last.date) : -1;
  if (last && at >= 0 && state.lastDate === last.date) {
    const value = navAt(state, panel, at);
    last.nav = round(value);
    last.cash = round(state.cash);
    last.exposure = value ? round((value - state.cash) / value, 4) : 0;
    last.bench = round(benchValue(panel, state, at));
  }
}
for (const t of todo) {
  const r = stepDay(state, env, t);
  result = r;
  rows.push(r.row);
  trades.push(...r.trades);
  const entry = writeJournal({
    panel,
    t,
    row: r.row,
    prev: rows.length > 1 ? rows[rows.length - 2] : null,
    decision: r.decision,
    trades: r.trades,
    skipped: r.skipped,
    actions: r.actions,
    macro: r.decision.macro,
    overlay: env.overlayAt(t),
    news: t === lastT && desk ? { active: desk.active, stories: desk.stories.length, sentiment: desk.sentiment } : undefined,
    session,
    late: session && t === lastT && asOf === ist.date && ist.minutes >= SESSION_CLOSE_MINUTES,
  });
  const at = journal.findIndex((j) => j.date === entry.date);
  if (at >= 0) journal[at] = entry;
  else journal.push(entry);
  log(`  ${r.row.date}: NAV ₹${Math.round(r.row.nav).toLocaleString('en-IN')} (index fund ₹${Math.round(r.row.bench).toLocaleString('en-IN')}); ${r.trades.length} trades${session ? '' : `; ${r.decision.orders.length} orders for the next open`}`);
}

// A run with no new day to trade: bad news about a holding must not wait for tomorrow.
if (!todo.length) {
  const sells: string[] = [];
  for (const sym of Object.keys(state.positions)) {
    const why = overlayLast.avoid[sym];
    if (why && !state.pending.some((o) => o.symbol === sym && o.side === 'SELL')) {
      state.pending.push({ symbol: sym, side: 'SELL', qty: state.positions[sym].qty, reason: why, tag: 'news', decidedOn: asOf, attempts: 0 });
      sells.push(sym);
    }
  }
  // Today's prices are available (the market is open or has just closed): sell at them now. Otherwise at the next session.
  if (sells.length && session && asOf === ist.date) {
    const extra = executeOrders(state, panel, lastT, CONFIG);
    trades.push(...extra.trades);
    for (const x of extra.trades) log(`  ${x.symbol}: sold now at ₹${x.price} (${x.reason})`);
  } else for (const sym of sells) log(`  ${sym}: sell ordered for the next session (${overlayLast.avoid[sym]})`);
}

// ---- The day's decision, for the page ----
const nav = navAt(state, panel, lastT);
const decision = result?.decision ?? decide({ ...state, pending: [] }, panel, derived, lastT, CONFIG, overlayLast);
const savedDecision =
  result || !stored.decision
    ? {
        view: { date: asOf, rebalanced: decision.rebalanced, why: decision.why, exposure: round(decision.exposure, 3), goldTarget: round(decision.goldTarget, 3), selected: decision.selected, eligible: decision.eligible, notes: decision.notes },
        macro: decision.macro,
        exposure: { rules: round(decision.macro.exposure * 100, 1), playbook: view.parts.playbook, forecast: view.parts.forecast, live: livePts, final: round(decision.exposure * 100, 1) },
      }
    : stored.decision;
const ranking = rankStocks(panel, derived.ind, lastT, CONFIG, overlayLast);
const ranks = new Map(ranking.map((c) => [c.symbol, c.rank]));

// ---- Save ----
if (desk) newsLog.push({ date: asOf, ...desk.day });
newsLog.sort((a, b) => a.date.localeCompare(b.date));
await saveStored({ state, rows, trades, journal, newsLog: newsLog.slice(-400), decision: savedDecision as Stored['decision'] });

const out = path(new URL('public/data/invest/', new URL('../', ROOT)));
mkdirSync(out, { recursive: true });
const lastRow = rows[rows.length - 1];
const fundView: FundView = {
  generatedAt: now.toISOString(),
  asOf,
  startDate: state.startDate,
  startCash: state.startCash,
  nav: round(nav),
  cash: round(state.cash),
  rows,
  trades,
  positions: positionViews(state, panel, lastT, nav, CONFIG, ranks),
  pending: pendingViews(state.pending, panel, lastT),
  journal: journal.slice(-60),
  decision: (savedDecision as { view: FundView['decision'] }).view,
  watchlist: ranking.slice(0, 20),
  performance: performance(rows, CONFIG.cashYield),
  months: rows.length > 1 ? periodReturns(rows, 'month') : [],
  tradeStats: tradeStats(trades, rows),
  rules: rulesText(CONFIG),
  skipped: (result?.skipped ?? []).map((s) => ({ symbol: s.order.symbol, side: s.order.side, why: s.why })),
  execution: CONFIG.execution,
  provisional,
  pricesAt: now.toISOString(),
};
const feed: NewsFeedItem[] = (desk?.stories ?? []).slice(0, 60).map((s) => ({ title: s.title, sources: s.sources.slice(0, 4), published: s.published, events: s.events, sentiment: s.sentiment, sectors: s.sectors, symbols: s.symbols, copies: s.copies }));
const brainJson: BrainJson = {
  generatedAt: now.toISOString(),
  asOf,
  macro: decision.macro,
  exposure: (savedDecision as { exposure: BrainJson['exposure'] }).exposure,
  brain: view,
  news: desk && feeds ? { feedsOk: feeds.ok, feedsFailed: feeds.failed, headlines: feeds.items.length, stories: desk.stories.length, sentiment: desk.sentiment, active: desk.active, avoid: desk.avoid, feed } : null,
  sentimentSeries: newsLog.slice(-90).map((d) => ({ date: d.date, sentiment: d.sentiment, headlines: d.headlines })),
  sentimentSkill: sentimentSkill(newsLog, panel.dates, panel.macro.nifty),
  live,
  newsOnly: NEWS_ONLY,
};
// Everything else the fund keeps (the ledger, the full journal and news log, its rules), so the page can offer a
// complete backup. The page only reads this file when a backup is asked for.
const stateFile: StateFile = {
  generatedAt: now.toISOString(),
  algorithm: { config: CONFIG, rules: rulesText(CONFIG), notes: ALGORITHM_NOTES },
  ledger: state,
  journal,
  newsLog: newsLog.slice(-400),
  decision: savedDecision,
  calendar: cal,
};
// The page's data goes out as ONE encrypted file. The repository and the published site are public, so no readable
// copy of the fund's figures is ever written to public/. (Anything left from before encryption is deleted.)
const bt = path(new URL('backtest.json', DATA));
const bundle = { fund: fundView, brain: brainJson, backtest: existsSync(bt) ? JSON.parse(readFileSync(bt, 'utf8')) : null, state: stateFile };
writeFileSync(`${out}invest.enc.json`, JSON.stringify(await seal(await fundKey(), bundle, fundView.generatedAt)));
for (const n of ['fund', 'brain', 'backtest', 'state']) rmSync(`${out}${n}.json`, { force: true });

const p = fundView.performance;
log(`\nNAV ₹${Math.round(nav).toLocaleString('en-IN')} vs index fund ₹${Math.round(lastRow.bench).toLocaleString('en-IN')}${p ? ` (${Math.abs(p.excess * 100).toFixed(2)} points ${p.excess >= 0 ? 'ahead of' : 'behind'} it)` : ''}`);
log(`${Object.keys(state.positions).length} holdings, ${state.pending.length} orders ${session ? 'waiting (a stock that did not trade)' : 'for the next open'}, regime ${decision.macro.regime}, equity target ${Math.round(decision.exposure * 100)}%`);
log(`Saved (encrypted) to investMental/data/state.enc.json and public/data/invest/invest.enc.json.`);
void emptyOverlay;
