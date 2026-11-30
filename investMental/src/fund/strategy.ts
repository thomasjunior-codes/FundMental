import type { FundState, Indicators, MacroState, Order, OrderTag, Overlay, Panel, Position } from '../types.ts';
import { rankStocks, type Candidate } from '../signals/stock.ts';
import { macroState, type MarketAverages } from '../signals/macro.ts';
import { lastIndexAtOrBefore, round, sum } from '../util.ts';
import { GOLD } from '../data/universe.ts';
import type { Config } from './config.ts';
import { avgCost, navAt } from './ledger.ts';

/** Everything worked out once per panel, so each day's decision only reads it. */
export interface Derived extends MarketAverages {
  ind: Map<string, Indicators>;
}

export interface Decision {
  date: string;
  /** Orders for tomorrow's open. */
  orders: Order[];
  rebalanced: boolean;
  /** Why it rebalanced, or the reason it didn't need to. */
  why: string;
  macro: MacroState;
  /** Equity share of the NAV the fund is aiming for, after the learned layers. */
  exposure: number;
  goldTarget: number;
  /** The stocks the fund wants to hold after the rebalance. */
  selected: string[];
  /** Best-ranked stocks today, for the page. */
  ranking: Candidate[];
  eligible: number;
  /** What the fund did not do, and why. */
  notes: string[];
}

const pct = (x: number, d = 0) => `${x < 0 ? '−' : x > 0 ? '+' : ''}${Math.abs(x * 100).toFixed(d)}%`;
/** A share of the fund, with no sign: 0.06 → "6%". */
const share = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;
const month = (iso: string) => iso.slice(0, 7);
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/**
 * Position sizes: each stock gets a share of the budget in inverse proportion to its volatility (steadier stocks get
 * more), capped per stock and per sector. If a stock's share comes out below the minimum, the lowest-ranked
 * stock is dropped and the rest resized. Anything the caps leave over stays in cash.
 */
export function sizeWeights(list: { symbol: string; sector: string; vol: number }[], budget: number, cfg: Config): Record<string, number> {
  const picks = [...list];
  while (picks.length && budget > 0) {
    const inv = picks.map((p) => 1 / Math.max(0.15, Number.isFinite(p.vol) ? p.vol : 0.3));
    const tot = sum(inv);
    let w = inv.map((v) => (budget * v) / tot);
    for (let pass = 0; pass < 4; pass++) {
      let excess = 0;
      w = w.map((x) => {
        if (x > cfg.maxWeight) excess += x - cfg.maxWeight;
        return Math.min(x, cfg.maxWeight);
      });
      const free = w.map((x, i) => (x < cfg.maxWeight - 1e-9 ? i : -1)).filter((i) => i >= 0);
      const base = sum(free.map((i) => w[i]));
      if (excess < 1e-9 || !free.length || !base) break;
      for (const i of free) w[i] += (excess * w[i]) / base;
    }
    const bySector = new Map<string, number>();
    picks.forEach((p, i) => bySector.set(p.sector, (bySector.get(p.sector) ?? 0) + w[i]));
    w = w.map((x, i) => {
      const s = bySector.get(picks[i].sector) ?? 0;
      return s > cfg.sectorCap ? (x * cfg.sectorCap) / s : x;
    });
    if (Math.min(...w) >= cfg.minWeight || picks.length === 1) return Object.fromEntries(picks.map((p, i) => [p.symbol, w[i]]));
    picks.pop();
  }
  return {};
}

const heldDays = (panel: Panel, pos: Position, t: number) => t - Math.max(0, lastIndexAtOrBefore(panel.dates, pos.entryDate));

/** Why a holding must go today, if it must: bad news, a stop, or a broken trend. Null if it can stay. */
function exitReason(panel: Panel, d: Derived, t: number, pos: Position, cfg: Config, overlay: Overlay): { tag: OrderTag; reason: string } | null {
  const a = panel.assets.get(pos.symbol);
  if (!a) return { tag: 'exit', reason: 'No longer tradable' };
  if (overlay.avoid[pos.symbol]) return { tag: 'news', reason: overlay.avoid[pos.symbol] };
  const [px, cost] = [a.close[t], avgCost(pos)];
  const hard = cost * (1 - cfg.hardStop);
  if (px <= hard) return { tag: 'stop', reason: `Stop-loss: closed ₹${round(px, 1)}, ${pct(px / cost - 1)} on its ₹${round(cost, 1)} cost (limit −${cfg.hardStop * 100}%)` };
  if (pos.peak >= cost * (1 + cfg.trailArm) && px <= pos.peak * (1 - cfg.trailStop)) {
    return { tag: 'stop', reason: `Trailing stop: closed ₹${round(px, 1)}, ${pct(px / pos.peak - 1)} from its ₹${round(pos.peak, 1)} peak (limit −${cfg.trailStop * 100}%)` };
  }
  const i = d.ind.get(pos.symbol);
  if (i && a.adj[t] < i.sma200[t] * (1 - cfg.trendBreak) && heldDays(panel, pos, t) >= 10) {
    return { tag: 'exit', reason: `Trend broken: closed ${pct(a.adj[t] / i.sma200[t] - 1)} against its 200-day average` };
  }
  return null;
}

/**
 * Decides tomorrow's orders from what is known at today's close (index `t`): daily risk exits, and on the first day
 * of each month (or when the market's state moves enough) a full rebalance to the best-ranked stocks.
 */
export function decide(state: FundState, panel: Panel, d: Derived, t: number, cfg: Config, overlay: Overlay): Decision {
  const date = panel.dates[t];
  const macro = macroState(panel, d, t, cfg.exposure);
  const exposure = clamp(macro.exposure + overlay.exposurePts / 100, cfg.exposure.floor, 1);
  const nav = navAt(state, panel, t);
  const orders: Order[] = [];
  const notes: string[] = [];
  const order = (symbol: string, side: Order['side'], qty: number, tag: OrderTag, reason: string) => {
    if (qty > 0) orders.push({ symbol, side, qty, reason, tag, decidedOn: date, attempts: 0 });
  };

  // 1. Holdings that must go, whatever the month.
  const exiting = new Set<string>();
  for (const pos of Object.values(state.positions)) {
    const x = pos.symbol === GOLD.symbol ? null : exitReason(panel, d, t, pos, cfg, overlay);
    if (x) {
      exiting.add(pos.symbol);
      order(pos.symbol, 'SELL', pos.qty, x.tag, x.reason);
    }
  }

  // 2. Is it time to rebalance?
  let why = '';
  if (!state.lastRebalance) why = 'Opening portfolio';
  else if (month(date) !== month(state.lastRebalance)) why = 'Monthly rebalance';
  else if (Math.abs(exposure - state.lastExposure) >= cfg.rebalanceExposureMove) why = exposure < state.lastExposure ? 'Market turned defensive: cutting equity exposure' : 'Market improved: raising equity exposure';
  if (!why) return { date, orders, rebalanced: false, why: 'No rebalance due', macro, exposure, goldTarget: 0, selected: Object.keys(state.positions).filter((s) => !exiting.has(s)), ranking: [], eligible: 0, notes };

  // 3. Choose the stocks.
  const ranking = rankStocks(panel, d.ind, t, cfg, overlay);
  const held = Object.values(state.positions).filter((p) => p.symbol !== GOLD.symbol && !exiting.has(p.symbol));
  const keep: Candidate[] = [];
  for (const pos of held) {
    const c = ranking.find((r) => r.symbol === pos.symbol);
    const young = heldDays(panel, pos, t) < cfg.minHoldDays;
    if (c && (c.rank <= cfg.keepRank || young)) {
      keep.push(c);
      if (c.rank > cfg.keepRank) notes.push(`${pos.symbol} (rank ${c.rank}) kept: held under ${cfg.minHoldDays} trading days`);
    } else {
      exiting.add(pos.symbol);
      const reason = c ? `Fell to rank #${c.rank} of ${ranking.length}, outside the top ${cfg.keepRank}` : 'No longer eligible: below its 200-day average, or too thinly traded';
      order(pos.symbol, 'SELL', pos.qty, 'exit', reason);
    }
  }
  keep.sort((a, b) => a.rank - b.rank);
  const selected = keep.slice(0, cfg.maxPositions);
  for (const c of keep.slice(cfg.maxPositions)) {
    exiting.add(c.symbol);
    order(c.symbol, 'SELL', state.positions[c.symbol].qty, 'exit', `Rank #${c.rank}: the portfolio holds at most ${cfg.maxPositions} names`);
  }
  const perSector = Math.ceil(cfg.maxPositions * cfg.sectorCap);
  const count = (s: string) => selected.filter((c) => c.sector === s).length;
  for (const c of ranking) {
    if (selected.length >= cfg.maxPositions) break;
    if (selected.some((s) => s.symbol === c.symbol)) continue;
    // With whole shares only, a stock must cost no more than half a full-size position to be sized sensibly.
    if (c.price > cfg.maxWeight * nav * 0.5) continue;
    if (count(c.sector) >= perSector) continue;
    selected.push(c);
  }
  selected.sort((a, b) => a.rank - b.rank);

  // 4. Size them.
  const ga = panel.assets.get(GOLD.symbol);
  const gi = d.ind.get(GOLD.symbol);
  const goldUp = !!ga && !!gi && ga.adj[t] > gi.sma200[t];
  const goldTarget = exposure < 1 && goldUp ? Math.min(cfg.goldSleeveMax, (1 - exposure) * 0.6) : 0;
  const weights = sizeWeights(selected.map((c) => ({ symbol: c.symbol, sector: c.sector, vol: c.vol60 })), exposure - goldTarget, cfg);
  const risky = exposure < state.lastExposure - 0.05;

  // 5. Turn targets into orders.
  const band = Math.max(cfg.bandPct * nav, cfg.minTrade);
  const buys: { c: Candidate; qty: number; reason: string; tag: OrderTag; cost: number }[] = [];
  const target = (symbol: string, w: number, price: number, c?: Candidate) => {
    const pos = state.positions[symbol];
    // Nearest whole number of shares, and at least one if the target is most of a share.
    const wantQty = Math.max(w * nav >= 0.6 * price ? 1 : 0, Math.round((w * nav) / price));
    const diff = wantQty - (pos?.qty ?? 0);
    if (Math.abs(diff) * price < band) return;
    if (diff < 0) {
      order(symbol, 'SELL', -diff, risky ? 'risk-off' : 'trim', risky ? `Equity exposure cut to ${round(exposure * 100)}%: trimming to ${share(w)} of the fund` : `Trimming to the ${share(w)} target weight (now ${share(((pos?.qty ?? 0) * price) / nav)})`);
    } else {
      const reason = pos ? `Adding to reach the ${share(w)} target weight (now ${share((pos.qty * price) / nav)})` : symbol === GOLD.symbol ? `Gold sleeve ${share(w)}: the market is defensive (${round(exposure * 100)}% equity) and gold is above its 200-day average` : `Rank #${c?.rank} of ${ranking.length}: 12-month momentum ${pct(c?.mom121 ?? 0)}, 6-month ${pct(c?.mom61 ?? 0)}, volatility ${Math.round((c?.vol60 ?? 0) * 100)}% a year. ${c?.sector}${c?.adjust ? `. ${c.adjust}` : ''}`;
      buys.push({ c: c as Candidate, qty: diff, reason, tag: pos ? 'add' : 'entry', cost: diff * price });
    }
  };
  for (const c of selected) if (weights[c.symbol]) target(c.symbol, weights[c.symbol], c.price, c);
  if (goldTarget > 0 && ga) target(GOLD.symbol, goldTarget, ga.close[t]);
  else if (state.positions[GOLD.symbol]) order(GOLD.symbol, 'SELL', state.positions[GOLD.symbol].qty, 'risk-off', 'Gold sleeve closed: the market is no longer defensive, or gold fell below its 200-day average');

  // Buys come out of cash plus what the sells will free up, best-ranked first.
  const freed = orders.filter((o) => o.side === 'SELL').reduce((n, o) => n + o.qty * (panel.assets.get(o.symbol)?.close[t] ?? 0), 0);
  let room = state.cash + freed * 0.995 - 0.01 * nav;
  for (const b of buys) {
    const sym = b.c ? b.c.symbol : GOLD.symbol;
    const price = panel.assets.get(sym)?.close[t] ?? 0;
    const qty = Math.min(b.qty, Math.floor(room / (price * 1.003)));
    if (qty * price < cfg.minTrade && qty < b.qty) {
      notes.push(`${sym}: buy of ${b.qty} skipped, not enough cash after the sells`);
      continue;
    }
    room -= qty * price * 1.003;
    order(sym, 'BUY', qty, b.tag, b.reason);
  }
  const wanted = selected.filter((c) => !weights[c.symbol]).map((c) => c.symbol);
  if (wanted.length) notes.push(`Left out for lack of weight in a ${round(exposure * 100)}% equity portfolio: ${wanted.join(', ')}`);

  return { date, orders, rebalanced: true, why, macro, exposure, goldTarget, selected: selected.filter((c) => weights[c.symbol]).map((c) => c.symbol), ranking: ranking.slice(0, 30), eligible: ranking.length, notes };
}
