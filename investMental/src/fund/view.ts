/** What the page reads: the fund's state, logs and reasoning, shaped for display. Built by the engine, shown by the page. */
import type { MacroState, NavRow, Order, Panel, Position, Trade } from '../types.ts';
import type { Candidate } from '../signals/stock.ts';
import type { BrainView } from '../brain/brain.ts';
import type { ActiveEvent, DayNews, LiveStat, SentimentSkill, Story } from '../brain/newsDesk.ts';
import type { Performance, Period, TradeStats } from './report.ts';
import type { Config } from './config.ts';
import { avgCost } from './ledger.ts';
import { lastIndexAtOrBefore, round } from '../util.ts';

export interface Journal {
  date: string;
  title: string;
  bullets: string[];
}

export interface PositionView {
  symbol: string;
  name: string;
  sector: string;
  qty: number;
  avgCost: number;
  price: number;
  value: number;
  weight: number;
  pnl: number;
  pnlPct: number;
  dayChange: number;
  entryDate: string;
  heldDays: number;
  /** The price at which a stop would sell it, and its peak since entry. */
  stop: number;
  peak: number;
  /** Today's rank among eligible stocks, or null if it no longer qualifies. */
  rank: number | null;
  thesis: string;
}

export interface PendingView {
  symbol: string;
  name: string;
  side: Order['side'];
  qty: number;
  /** Last close, rupees: what it would cost at today's price. */
  estPrice: number;
  estValue: number;
  tag: Order['tag'];
  reason: string;
}

export interface DecisionView {
  date: string;
  rebalanced: boolean;
  why: string;
  exposure: number;
  goldTarget: number;
  selected: string[];
  eligible: number;
  notes: string[];
}

export interface FundView {
  generatedAt: string;
  asOf: string;
  startDate: string;
  startCash: number;
  nav: number;
  cash: number;
  rows: NavRow[];
  trades: Trade[];
  positions: PositionView[];
  pending: PendingView[];
  journal: Journal[];
  decision: DecisionView;
  watchlist: Candidate[];
  performance: Performance | null;
  months: Period[];
  tradeStats: TradeStats;
  /** The risk rules in force, in the page's words. */
  rules: { label: string; value: string }[];
  /** Orders skipped at the last open, and why. */
  skipped: { symbol: string; side: Order['side']; why: string }[];
  /** 'session': it trades in the same afternoon session it decides in. 'next-open': it decides after the close and fills at the next open. */
  execution: 'session' | 'next-open';
  /** Today's prices are live and the day's close is not known yet, so today's value will be restated tonight. */
  provisional: boolean;
  /** When the prices were read, as an ISO time. */
  pricesAt: string;
}

export interface NewsFeedItem {
  title: string;
  sources: string[];
  published: string;
  events: string[];
  sentiment: number;
  sectors: string[];
  symbols: string[];
  copies: number;
}

export interface BrainJson {
  generatedAt: string;
  asOf: string;
  macro: MacroState;
  /** How today's equity target was reached, in percentage points of the fund. */
  exposure: { rules: number; playbook: number; forecast: number; live: number; final: number };
  brain: BrainView;
  news: null | {
    feedsOk: number;
    feedsFailed: string[];
    headlines: number;
    stories: number;
    sentiment: number;
    active: ActiveEvent[];
    avoid: Record<string, string>;
    feed: NewsFeedItem[];
  };
  sentimentSeries: { date: string; sentiment: number; headlines: number }[];
  sentimentSkill: SentimentSkill;
  live: LiveStat[];
  newsOnly: { type: string; label: string; meaning: string }[];
}

export const positionViews = (state: { positions: Record<string, Position> }, panel: Panel, t: number, nav: number, cfg: Config, ranks: Map<string, number>): PositionView[] =>
  Object.values(state.positions)
    .map((p) => {
      const a = panel.assets.get(p.symbol);
      const price = a?.close[t] ?? 0;
      const cost = p.lots.reduce((n, l) => n + l.qty * l.price + l.fee, 0);
      const ac = avgCost(p);
      const value = p.qty * price;
      const armed = p.peak >= ac * (1 + cfg.trailArm);
      return {
        symbol: p.symbol,
        name: p.name,
        sector: p.sector,
        qty: p.qty,
        avgCost: round(ac, 2),
        price: round(price, 2),
        value: round(value),
        weight: nav ? round(value / nav, 4) : 0,
        pnl: round(value - cost),
        pnlPct: cost ? round(value / cost - 1, 4) : 0,
        dayChange: a && t > 0 && a.close[t - 1] > 0 ? round(price / a.close[t - 1] - 1, 4) : 0,
        entryDate: p.entryDate,
        heldDays: t - Math.max(0, lastIndexAtOrBefore(panel.dates, p.entryDate)),
        stop: p.cls === 'gold-etf' ? 0 : round(Math.max(ac * (1 - cfg.hardStop), armed ? p.peak * (1 - cfg.trailStop) : 0), 2),
        peak: round(p.peak, 2),
        rank: ranks.get(p.symbol) ?? null,
        thesis: p.thesis,
      };
    })
    .sort((a, b) => b.value - a.value);

export const pendingViews = (orders: Order[], panel: Panel, t: number): PendingView[] =>
  orders
    .map((o) => {
      const a = panel.assets.get(o.symbol);
      const px = a?.close[t] ?? 0;
      return { symbol: o.symbol, name: a?.name ?? o.symbol, side: o.side, qty: o.qty, estPrice: round(px, 2), estValue: round(px * o.qty), tag: o.tag, reason: o.reason };
    })
    .sort((a, b) => (a.side === b.side ? b.estValue - a.estValue : a.side === 'SELL' ? -1 : 1));

/** The risk rules, in words, for the page. */
export function rulesText(cfg: Config): { label: string; value: string }[] {
  const p = (x: number) => `${Math.round(x * 100)}%`;
  return [
    { label: 'Starting money', value: `₹${cfg.startCash.toLocaleString('en-IN')} (simulated)` },
    { label: 'What it may buy', value: `The ${cfg.universeTop} most-traded Nifty 200 stocks, trading at least ₹${cfg.minAdv / 1e7} crore a day, above their 200-day average, plus a gold ETF` },
    { label: 'How it picks', value: 'Highest 12-month and 6-month momentum (skipping the latest month) with a tilt to steadier stocks' },
    { label: 'Holdings', value: `Up to ${cfg.maxPositions}; none over ${p(cfg.maxWeight)}; no industry over ${p(cfg.sectorCap)}; smaller positions in jumpier stocks` },
    { label: 'Rebalance', value: `First trading day of each month, or when the market's state moves the equity target by ${p(cfg.rebalanceExposureMove)}` },
    { label: 'Stop-loss', value: `Sell at ${p(cfg.hardStop)} below cost; once up ${p(cfg.trailArm)}, sell at ${p(cfg.trailStop)} below the peak; sell if ${p(cfg.trendBreak)} under the 200-day average` },
    cfg.execution === 'session'
      ? { label: 'When it trades', value: `Once a day in the afternoon session, around 3:00 pm India time and always before the 3:30 pm close, at the live price plus ${(cfg.sessionSlippage * 100).toFixed(1)}% slippage and 2025 Indian delivery charges. It decides and trades in the same run, so no order waits overnight` }
      : { label: 'Fills', value: `Next day's open, ${(cfg.slippage * 100).toFixed(1)}% slippage, 2025 Indian delivery charges; a buy that gaps up over ${p(cfg.noChaseGap)} is skipped` },
    { label: 'Idle cash', value: `Earns ${(cfg.cashYield * 100).toFixed(0)}% a year` },
  ];
}

export type { DayNews, Story };
