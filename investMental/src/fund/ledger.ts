import type { FundState, Lot, Order, Panel, Position, Trade } from '../types.ts';
import { charges } from './costs.ts';
import { daysBetween, round } from '../util.ts';
import type { Config } from './config.ts';

export function newState(startDate: string, startCash: number): FundState {
  return { version: 1, startDate, startCash, cash: startCash, positions: {}, pending: [], lastDate: '', lastRebalance: '', lastExposure: 0, nextTradeId: 1 };
}

/** Average price paid per share, charges included. */
export function avgCost(p: Position): number {
  const q = p.lots.reduce((n, l) => n + l.qty, 0);
  return q ? p.lots.reduce((n, l) => n + l.qty * l.price + l.fee, 0) / q : 0;
}

/** The fund's value at the close of day `t`: cash plus every holding at its last close. */
export function holdingsValue(state: FundState, panel: Panel, t: number): number {
  let v = 0;
  for (const p of Object.values(state.positions)) v += p.qty * (panel.assets.get(p.symbol)?.close[t] ?? 0);
  return v;
}
export const navAt = (state: FundState, panel: Panel, t: number): number => state.cash + holdingsValue(state, panel, t);

/** Credits dividends going ex on day `t` to holders as of the previous close, and applies splits when asked. */
export function applyCorporateActions(state: FundState, panel: Panel, t: number, applySplits: boolean): string[] {
  const notes: string[] = [];
  for (const p of Object.values(state.positions)) {
    const a = panel.assets.get(p.symbol);
    if (!a) continue;
    if (a.div[t] > 0) {
      const cash = round(p.qty * a.div[t]);
      state.cash += cash;
      notes.push(`Dividend ₹${a.div[t]} a share on ${p.symbol}: +₹${cash.toLocaleString('en-IN')}`);
    }
    if (applySplits && a.split[t] !== 1) {
      const r = a.split[t];
      p.qty = Math.round(p.qty * r);
      p.peak /= r;
      for (const l of p.lots) {
        l.qty = Math.round(l.qty * r);
        l.price /= r;
      }
      notes.push(`${p.symbol} split ${r}-for-1: holding adjusted`);
    }
  }
  return notes;
}

export interface Skipped {
  order: Order;
  why: string;
  /** Kept for another try tomorrow (a stock that didn't trade). */
  retry?: boolean;
}

/**
 * Fills the waiting orders on day `t`: sells first (they fund the buys), then buys. In a session fill that is the
 * live price of day `t` (the close, in a back-test) with `sessionSlippage`; in next-open mode it is `t`'s open with
 * `slippage`, and a buy is skipped if the stock gapped up too far. A buy is cut to what the cash allows; an order for
 * a stock that didn't trade is dropped after a few tries.
 */
export function executeOrders(state: FundState, panel: Panel, t: number, cfg: Config): { trades: Trade[]; skipped: Skipped[] } {
  const trades: Trade[] = [];
  const skipped: Skipped[] = [];
  const date = panel.dates[t];
  const session = cfg.execution === 'session';
  const slip = session ? cfg.sessionSlippage : cfg.slippage;
  const ordered = [...state.pending].sort((a, b) => (a.side === b.side ? 0 : a.side === 'SELL' ? -1 : 1));
  for (const o of ordered) {
    const a = panel.assets.get(o.symbol);
    if (!a) {
      skipped.push({ order: o, why: 'no longer in the universe' });
      continue;
    }
    const ref = session ? a.close[t] : a.open[t];
    if (!a.traded[t] || !Number.isFinite(ref) || ref <= 0) {
      o.attempts++;
      skipped.push({ order: o, why: 'did not trade', retry: o.attempts < cfg.maxAttempts });
      continue;
    }
    const prev = a.close[t - 1];
    if (o.side === 'SELL') {
      const pos = state.positions[o.symbol];
      const qty = Math.min(o.qty, pos?.qty ?? 0);
      if (!pos || qty <= 0) continue;
      trades.push(sell(state, pos, qty, ref * (1 - slip), date, o));
    } else {
      if (!session && Number.isFinite(prev) && ref > prev * (1 + cfg.noChaseGap)) {
        skipped.push({ order: o, why: `gapped up ${round(((ref / prev) - 1) * 100, 1)}% at the open; not chased` });
        continue;
      }
      const price = ref * (1 + slip);
      let qty = Math.min(o.qty, Math.floor(state.cash / price));
      while (qty > 0 && price * qty + charges('BUY', price * qty, a.cls).total > state.cash) qty--;
      if (qty <= 0 || qty * price < Math.min(cfg.minTrade, o.qty * price)) {
        skipped.push({ order: o, why: 'not enough cash' });
        continue;
      }
      trades.push(buy(state, a, qty, price, date, o));
    }
  }
  state.pending = skipped.filter((s) => s.retry).map((s) => s.order);
  return { trades, skipped: skipped.filter((s) => !s.retry) };
}

function buy(state: FundState, a: { symbol: string; name: string; sector: string; cls: Position['cls'] }, qty: number, price: number, date: string, o: Order): Trade {
  const value = round(qty * price);
  const ch = charges('BUY', value, a.cls);
  state.cash -= value + ch.total;
  const lot: Lot = { date, qty, price: round(price, 4), fee: ch.total };
  const pos = state.positions[a.symbol];
  if (pos) {
    pos.qty += qty;
    pos.lots.push(lot);
    pos.peak = Math.max(pos.peak, price);
  } else {
    state.positions[a.symbol] = { symbol: a.symbol, name: a.name, sector: a.sector, cls: a.cls, qty, lots: [lot], entryDate: date, peak: price, thesis: o.reason };
  }
  return { id: state.nextTradeId++, date, decidedOn: o.decidedOn, symbol: a.symbol, name: a.name, sector: a.sector, side: 'BUY', qty, price: round(price, 2), value, charges: ch, cash: round(-(value + ch.total)), reason: o.reason, tag: o.tag };
}

function sell(state: FundState, pos: Position, qty: number, price: number, date: string, o: Order): Trade {
  const value = round(qty * price);
  const ch = charges('SELL', value, pos.cls);
  state.cash += value - ch.total;
  // First in, first out: the oldest lots are sold first, each carrying its share of the charges paid to buy it.
  let left = qty;
  let cost = 0;
  let principal = 0;
  let daySum = 0;
  while (left > 0 && pos.lots.length) {
    const lot = pos.lots[0];
    const take = Math.min(left, lot.qty);
    const fee = lot.fee * (take / lot.qty);
    cost += take * lot.price + fee;
    principal += take * lot.price;
    daySum += take * lot.price * daysBetween(lot.date, date);
    lot.fee -= fee;
    lot.qty -= take;
    left -= take;
    if (lot.qty <= 0) pos.lots.shift();
  }
  pos.qty -= qty;
  const realized = round(value - ch.total - cost);
  const trade: Trade = {
    id: state.nextTradeId++,
    date,
    decidedOn: o.decidedOn,
    symbol: pos.symbol,
    name: pos.name,
    sector: pos.sector,
    side: 'SELL',
    qty,
    price: round(price, 2),
    value,
    charges: ch,
    cash: round(value - ch.total),
    reason: o.reason,
    tag: o.tag,
    realized,
    realizedPct: cost ? round(realized / cost, 4) : 0,
    heldDays: principal ? Math.round(daySum / principal) : 0,
  };
  if (pos.qty <= 0) delete state.positions[pos.symbol];
  return trade;
}
