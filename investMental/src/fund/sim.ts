import type { FundState, NavRow, Overlay, Panel, Trade } from '../types.ts';
import { emptyOverlay } from '../types.ts';
import { daysBetween, round } from '../util.ts';
import { BENCHMARK } from '../data/universe.ts';
import type { Config } from './config.ts';
import { applyCorporateActions, executeOrders, holdingsValue, newState, type Skipped } from './ledger.ts';
import { decide, type Decision, type Derived } from './strategy.ts';

export interface SimEnv {
  panel: Panel;
  derived: Derived;
  cfg: Config;
  /** What the learned and live layers ask for as of day `t`. Only information up to `t` may be used. */
  overlayAt: (t: number) => Overlay;
  /** Live runs apply splits to holdings; the backtest's prices are already adjusted for them. */
  applySplits: boolean;
}

export interface DayResult {
  row: NavRow;
  trades: Trade[];
  skipped: Skipped[];
  decision: Decision;
  /** Dividends and splits credited today. */
  actions: string[];
}

/**
 * The index fund's value if it had been bought with the starting cash at the same moment the fund opened: at the
 * price the fund opened on (live, if that was mid-session; the close in a back-test). Falls back to the start date's
 * close for a fund saved before that price was kept.
 */
export function benchValue(panel: Panel, state: FundState, t: number): number {
  const b = panel.assets.get(BENCHMARK.symbol);
  const t0 = panel.dates.indexOf(state.startDate);
  const base = state.benchBase ?? (b && t0 >= 0 ? b.adj[t0] : NaN);
  return b ? state.startCash * (b.adj[t] / base) : NaN;
}

/**
 * Advances the fund by one trading day. Dividends are credited and interest accrues on cash. Then, in a session fill
 * (the default), it decides from today's prices and fills the orders the same day, with nothing left waiting
 * overnight. In next-open mode it fills the orders waiting from last evening at today's open, values everything at
 * the close, and decides tomorrow's orders. The same code runs the backtest and the live fund, so the backtest is a
 * fair rehearsal of the live rules.
 */
export function stepDay(state: FundState, env: SimEnv, t: number): DayResult {
  const { panel, cfg } = env;
  const date = panel.dates[t];
  const session = cfg.execution === 'session';
  if (!state.lastDate) state.benchBase = panel.assets.get(BENCHMARK.symbol)?.adj[t];
  let trades: Trade[] = [];
  let skipped: Skipped[] = [];
  let actions: string[] = [];
  if (state.lastDate) {
    state.cash *= 1 + (cfg.cashYield * daysBetween(state.lastDate, date)) / 365;
    actions = applyCorporateActions(state, panel, t, env.applySplits);
    if (!session) ({ trades, skipped } = executeOrders(state, panel, t, cfg));
  }
  for (const p of Object.values(state.positions)) p.peak = Math.max(p.peak, panel.assets.get(p.symbol)?.close[t] ?? 0);
  state.cash = round(state.cash);

  const decision = decide(state, panel, env.derived, t, cfg, env.overlayAt(t));
  // Orders that were retried stay waiting unless today's decision issued a fresh one for the same stock and side.
  const fresh = new Set(decision.orders.map((o) => `${o.symbol}|${o.side}`));
  state.pending = [...decision.orders, ...state.pending.filter((o) => !fresh.has(`${o.symbol}|${o.side}`))];
  if (session) ({ trades, skipped } = executeOrders(state, panel, t, cfg));
  if (decision.rebalanced) {
    state.lastRebalance = date;
    state.lastExposure = decision.exposure;
  }
  state.lastDate = date;
  state.cash = round(state.cash);
  const equity = holdingsValue(state, panel, t);
  const nav = state.cash + equity;

  const notes = [
    ...trades.filter((x) => x.tag === 'stop').map((x) => `Stopped out of ${x.symbol}`),
    ...(decision.rebalanced ? [decision.why] : []),
  ];
  const row: NavRow = { date, nav: round(nav), cash: round(state.cash), exposure: nav ? round(equity / nav, 4) : 0, bench: round(benchValue(panel, state, t)), ...(notes.length ? { note: notes.join('; ') } : {}) };
  return { row, trades, skipped, decision, actions };
}

export interface BacktestResult {
  rows: NavRow[];
  trades: Trade[];
  state: FundState;
}

/** First index from which every long-lookback reading exists, or -1. */
export function firstUsableDay(panel: Panel, d: Derived, from: string): number {
  for (let t = 0; t < panel.dates.length; t++) {
    if (panel.dates[t] >= from && Number.isFinite(d.niftySma200[t]) && Number.isFinite(d.spxSma200[t]) && Number.isFinite(panel.macro.vix[t])) return t;
  }
  return -1;
}

/** Runs the fund over the panel's history from `from` to `to`, starting with `cfg.startCash`. */
export function runBacktest(env: Pick<SimEnv, 'panel' | 'derived' | 'cfg'> & Partial<SimEnv>, from: string, to = '9999-12-31'): BacktestResult {
  const full: SimEnv = { panel: env.panel, derived: env.derived, cfg: env.cfg, overlayAt: env.overlayAt ?? (() => emptyOverlay()), applySplits: env.applySplits ?? false };
  const t0 = firstUsableDay(full.panel, full.derived, from);
  if (t0 < 0) throw new Error(`No usable data from ${from}`);
  const state = newState(full.panel.dates[t0], full.cfg.startCash);
  const rows: NavRow[] = [];
  const trades: Trade[] = [];
  for (let t = t0; t < full.panel.dates.length && full.panel.dates[t] <= to; t++) {
    const r = stepDay(state, full, t);
    rows.push(r.row);
    trades.push(...r.trades);
  }
  return { rows, trades, state };
}
