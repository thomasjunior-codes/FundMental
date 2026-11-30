import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG } from '../src/fund/config.ts';
import { charges } from '../src/fund/costs.ts';
import { derive } from '../src/fund/derive.ts';
import { applyCorporateActions, avgCost, executeOrders, navAt, newState } from '../src/fund/ledger.ts';
import { decide, sizeWeights } from '../src/fund/strategy.ts';
import { runBacktest, stepDay } from '../src/fund/sim.ts';
import { emptyOverlay, type Order } from '../src/types.ts';
import { asset, panel, walk, weekdays } from './helpers.ts';

/** The old way: decide after the close, fill at the next open. The default is the same-session fill. */
const NEXT_OPEN = { ...CONFIG, execution: 'next-open' as const };

const order =(o: Partial<Order> & Pick<Order, 'symbol' | 'side' | 'qty'>): Order => ({ reason: 'test', tag: 'entry', decidedOn: '2015-01-05', attempts: 0, ...o });

test('charges: a ₹40,000 stock buy and sell', () => {
  const b = charges('BUY', 40_000, 'stock');
  assert.equal(b.brokerage, 12);
  assert.equal(b.stt, 40);
  assert.equal(b.stamp, 6);
  assert.equal(b.dp, 0);
  assert.equal(b.total, 61.61);
  const s = charges('SELL', 40_000, 'stock');
  assert.equal(s.stamp, 0);
  assert.equal(s.dp, 15.93);
  assert.ok(s.total > b.total - 6);
  // Brokerage is capped at ₹20, and a gold ETF pays no STT.
  assert.equal(charges('BUY', 1_000_000, 'stock').brokerage, 20);
  assert.equal(charges('SELL', 40_000, 'gold-etf').stt, 0);
});

test('sizeWeights: steadier stocks get more, caps hold, weak names are dropped', () => {
  const list = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((s, i) => ({ symbol: s, sector: `S${i}`, vol: 0.2 + i * 0.05 }));
  const w = sizeWeights(list, 0.9, CONFIG);
  assert.ok(w.A > w.H, 'the steadier stock is larger');
  assert.ok(Object.values(w).every((x) => x <= CONFIG.maxWeight + 1e-9));
  assert.ok(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 0.9) < 1e-6);
  // One sector may not exceed its cap, and the leftover stays in cash.
  const same = ['A', 'B', 'C', 'D', 'E'].map((s) => ({ symbol: s, sector: 'Banks', vol: 0.25 }));
  const capped = sizeWeights(same, 0.9, CONFIG);
  assert.ok(Object.values(capped).reduce((a, b) => a + b, 0) <= CONFIG.sectorCap + 1e-9);
  // A small budget can't give 12 names the minimum weight: the lowest-ranked are dropped.
  const small = sizeWeights(Array.from({ length: 12 }, (_, i) => ({ symbol: `X${i}`, sector: `S${i}`, vol: 0.25 })), 0.3, CONFIG);
  assert.ok(Object.keys(small).length <= 10 && Object.values(small).every((x) => x >= CONFIG.minWeight - 1e-9));
  assert.deepEqual(sizeWeights(list, 0, CONFIG), {});
});

test('a buy fills at the next open with slippage and charges; the position and cash agree', () => {
  const p = panel(10, [{ symbol: 'AAA', path: Array(10).fill(100) }]);
  const s = newState(p.dates[0], 100_000);
  s.pending = [order({ symbol: 'AAA', side: 'BUY', qty: 100 })];
  const { trades, skipped } = executeOrders(s, p, 1, NEXT_OPEN);
  assert.equal(skipped.length, 0);
  assert.equal(trades.length, 1);
  const t = trades[0];
  // Open is 0.1% over the previous close (helper), plus 0.1% slippage.
  assert.ok(Math.abs(t.price - 100 * 1.001 * 1.001) < 0.01);
  assert.equal(t.qty, 100);
  assert.ok(Math.abs(s.cash - (100_000 - t.value - t.charges.total)) < 0.02);
  assert.equal(s.positions.AAA.qty, 100);
  assert.ok(avgCost(s.positions.AAA) > t.price, 'the average cost includes the charges');
});

test('selling is first in, first out, and the realised profit is after every charge', () => {
  const path = [...Array(5).fill(100), ...Array(10).fill(120)];
  const p = panel(15, [{ symbol: 'AAA', path }]);
  const s = newState(p.dates[0], 1_000_000);
  s.pending = [order({ symbol: 'AAA', side: 'BUY', qty: 100 })];
  executeOrders(s, p, 1, NEXT_OPEN);
  s.pending = [order({ symbol: 'AAA', side: 'BUY', qty: 50 })];
  executeOrders(s, p, 6, NEXT_OPEN);
  assert.deepEqual(s.positions.AAA.lots.map((l) => l.qty), [100, 50]);
  s.pending = [order({ symbol: 'AAA', side: 'SELL', qty: 120, tag: 'exit' })];
  const { trades } = executeOrders(s, p, 7, NEXT_OPEN);
  const sale = trades[0];
  assert.equal(s.positions.AAA.qty, 30);
  assert.deepEqual(s.positions.AAA.lots.map((l) => l.qty), [30], 'the older lot went first');
  // 100 shares bought near 100.2, 20 near 120.1; all sold near 120: a gain of roughly 100 × 19.8 less charges.
  assert.ok(sale.realized! > 1_500 && sale.realized! < 2_000, `realised ${sale.realized}`);
  assert.ok(sale.heldDays! >= 1);
});

test('a buy is cut to the cash available, and a gap-up is not chased', () => {
  const path = [100, 100, 100];
  const p = panel(3, [{ symbol: 'AAA', path }]);
  const a = p.assets.get('AAA')!;
  const s = newState(p.dates[0], 10_000);
  s.pending = [order({ symbol: 'AAA', side: 'BUY', qty: 500 })];
  const r = executeOrders(s, p, 1, NEXT_OPEN);
  assert.ok(r.trades[0].qty < 100 && r.trades[0].qty > 90, `bought ${r.trades[0].qty}`);
  assert.ok(s.cash >= 0);
  a.open[2] = 110;
  s.pending = [order({ symbol: 'AAA', side: 'BUY', qty: 5 })];
  s.cash = 10_000;
  const g = executeOrders(s, p, 2, NEXT_OPEN);
  assert.equal(g.trades.length, 0);
  assert.match(g.skipped[0].why, /gapped up/);
});

test('an order for a stock that did not trade is retried, then dropped', () => {
  const p = panel(4, [{ symbol: 'AAA', path: [100, 100, 100, 100] }]);
  p.assets.get('AAA')!.traded[1] = false;
  const s = newState(p.dates[0], 100_000);
  s.pending = [order({ symbol: 'AAA', side: 'BUY', qty: 10 })];
  let r = executeOrders(s, p, 1, NEXT_OPEN);
  assert.equal(r.trades.length, 0);
  assert.equal(s.pending.length, 1, 'kept for tomorrow');
  r = executeOrders(s, p, 2, NEXT_OPEN);
  assert.equal(r.trades.length, 1);
});

test('dividends are credited to holders, and splits adjust the holding', () => {
  const p = panel(5, [{ symbol: 'AAA', path: Array(5).fill(100) }]);
  const a = p.assets.get('AAA')!;
  a.div[3] = 2.5;
  a.split[4] = 2;
  const s = newState(p.dates[0], 100_000);
  s.pending = [order({ symbol: 'AAA', side: 'BUY', qty: 100 })];
  executeOrders(s, p, 1, NEXT_OPEN);
  const before = s.cash;
  applyCorporateActions(s, p, 3, true);
  assert.equal(s.cash, before + 250);
  applyCorporateActions(s, p, 4, true);
  assert.equal(s.positions.AAA.qty, 200);
  assert.ok(Math.abs(s.positions.AAA.lots[0].price - 50.1) < 0.1);
  assert.ok(navAt(s, p, 4) > 0);
});

test('decide: opens a portfolio, then waits for the next month; stops sell at once', () => {
  const specs = Array.from({ length: 14 }, (_, i) => ({ symbol: `S${i}`, sector: `Sec${i % 7}`, drift: 0.0012 - i * 0.00005, vol: 0.01 + i * 0.0003, start: 200 + i * 5 }));
  const p = panel(320, specs);
  const d = derive(p);
  const s = newState(p.dates[300], 500_000);
  const first = decide(s, p, d, 300, CONFIG, emptyOverlay());
  assert.equal(first.rebalanced, true);
  assert.equal(first.why, 'Opening portfolio');
  assert.ok(first.orders.every((o) => o.side === 'BUY'));
  assert.ok(first.orders.length >= 6 && first.orders.length <= CONFIG.maxPositions);
  assert.ok(first.orders.reduce((n, o) => n + o.qty * p.assets.get(o.symbol)!.close[300], 0) <= 500_000);
  // Later the same month: no rebalance. Next month: one.
  s.lastRebalance = p.dates[300];
  s.lastExposure = first.exposure;
  const sameMonth = p.dates.findIndex((x, i) => i > 300 && x.slice(0, 7) === p.dates[300].slice(0, 7));
  if (sameMonth > 0) assert.equal(decide(s, p, d, sameMonth, CONFIG, emptyOverlay()).rebalanced, false);
  const nextMonth = p.dates.findIndex((x, i) => i > 300 && x.slice(0, 7) !== p.dates[300].slice(0, 7));
  if (nextMonth > 0 && nextMonth < 320) assert.equal(decide(s, p, d, nextMonth, CONFIG, emptyOverlay()).why, 'Monthly rebalance');

  // A holding that closes 15% below its cost is sold at the next open, whatever the month.
  const q = panel(320, [{ symbol: 'AAA', path: [...walk(300, 100, 0.001, 0.005, 'a'), ...Array(20).fill(0).map((_, i) => 100 * (1 - 0.01 * (i + 1)))] }]);
  const dq = derive(q);
  const st = newState(q.dates[0], 100_000);
  st.positions.AAA = { symbol: 'AAA', name: 'AAA', sector: 'X', cls: 'stock', qty: 50, lots: [{ date: q.dates[299], qty: 50, price: q.assets.get('AAA')!.close[299], fee: 0 }], entryDate: q.dates[299], peak: q.assets.get('AAA')!.close[299], thesis: '' };
  st.lastRebalance = q.dates[310];
  st.lastExposure = 1;
  const t = q.assets.get('AAA')!.close.findIndex((x, i) => i > 299 && x < q.assets.get('AAA')!.close[299] * 0.87);
  const stop = decide(st, q, dq, t, CONFIG, emptyOverlay());
  assert.equal(stop.orders[0]?.side, 'SELL');
  assert.equal(stop.orders[0]?.tag, 'stop');
  assert.match(stop.orders[0].reason, /Stop-loss/);
});

test('news on a held stock sells it; an avoided stock is never bought', () => {
  const specs = Array.from({ length: 14 }, (_, i) => ({ symbol: `S${i}`, sector: `Sec${i % 7}`, drift: 0.001, vol: 0.01, start: 200 }));
  const p = panel(320, specs);
  const d = derive(p);
  const s = newState(p.dates[300], 500_000);
  const ov = { ...emptyOverlay(), avoid: { S0: 'News: fraud' } };
  const r = decide(s, p, d, 300, CONFIG, ov);
  assert.ok(!r.orders.some((o) => o.symbol === 'S0'));
  s.positions.S1 = { symbol: 'S1', name: 'S1', sector: 'X', cls: 'stock', qty: 10, lots: [{ date: p.dates[290], qty: 10, price: 200, fee: 0 }], entryDate: p.dates[290], peak: 200, thesis: '' };
  const sell = decide(s, p, d, 300, CONFIG, { ...emptyOverlay(), avoid: { S1: 'News: auditor resigns' } });
  assert.ok(sell.orders.some((o) => o.symbol === 'S1' && o.side === 'SELL' && o.tag === 'news'));
});

test('a session fill trades at the live price of the same day, with slippage, and no gap rule', () => {
  const p = panel(5, [{ symbol: 'AAA', path: [100, 100, 100, 100, 100] }]);
  const a = p.assets.get('AAA')!;
  a.open[2] = 110; // a gap-up at the open does not matter: the fund trades later in the day, at the live price
  a.close[2] = 101;
  const s = newState(p.dates[0], 100_000);
  s.pending = [order({ symbol: 'AAA', side: 'BUY', qty: 100 })];
  const { trades, skipped } = executeOrders(s, p, 2, CONFIG);
  assert.equal(skipped.length, 0);
  assert.equal(trades.length, 1);
  assert.ok(Math.abs(trades[0].price - 101 * (1 + CONFIG.sessionSlippage)) < 0.01);
  assert.equal(trades[0].date, p.dates[2]);
  // A sale gives up the same slippage.
  s.pending = [order({ symbol: 'AAA', side: 'SELL', qty: 100, tag: 'exit' })];
  const sale = executeOrders(s, p, 2, CONFIG).trades[0];
  assert.ok(Math.abs(sale.price - 101 * (1 - CONFIG.sessionSlippage)) < 0.01);
});

test('in a session the fund decides and trades on the same day, with nothing left waiting overnight', () => {
  const specs = Array.from({ length: 14 }, (_, i) => ({ symbol: `S${i}`, sector: `Sec${i % 7}`, drift: 0.0012 - i * 0.00005, vol: 0.01, start: 200 + i * 5 }));
  const p = panel(320, specs);
  const env = { panel: p, derived: derive(p), cfg: CONFIG, overlayAt: () => emptyOverlay(), applySplits: false };
  const s = newState(p.dates[300], 500_000);
  const day = stepDay(s, env, 300);
  assert.equal(day.decision.why, 'Opening portfolio');
  assert.ok(day.trades.length >= 6, `${day.trades.length} buys on the opening day`);
  assert.ok(day.trades.every((t) => t.side === 'BUY' && t.date === p.dates[300] && t.decidedOn === p.dates[300]));
  assert.equal(s.pending.length, 0);
  assert.ok(day.row.exposure > 0.5 && day.row.nav < 500_000 && day.row.nav > 495_000, `nav ${day.row.nav}`);
  // The index fund starts from the price on the opening day, at the same moment, so both begin from ₹5,00,000.
  assert.equal(s.benchBase, p.assets.get('NIFTYBEES')!.adj[300]);
  assert.equal(day.row.bench, 500_000);
  // The old way leaves the same orders waiting for tomorrow's open.
  const old = stepDay(newState(p.dates[300], 500_000), { ...env, cfg: NEXT_OPEN }, 300);
  assert.equal(old.trades.length, 0);
  assert.equal(old.decision.orders.length, day.decision.orders.length);
});

for (const [name, cfg] of [['session', CONFIG], ['next-open', NEXT_OPEN]] as const) {
  test(`the backtest never looks ahead (${name}): changing the future leaves the past untouched`, () => {
    lookahead(cfg);
  });
}

function lookahead(cfg: typeof CONFIG): void {
  const specs = Array.from({ length: 16 }, (_, i) => ({ symbol: `S${i}`, sector: `Sec${i % 8}`, drift: 0.0008, vol: 0.012, start: 150 + i * 7 }));
  const a = panel(520, specs);
  const b = panel(520, specs);
  const cut = 400;
  // Scramble every price series (and the macro ones) after day `cut`.
  for (const x of b.assets.values()) {
    for (let t = cut + 1; t < b.dates.length; t++) {
      const m = 1 + 0.2 * (((t * 7919 + x.symbol.length * 31) % 13) / 13 - 0.5);
      x.close[t] = x.close[cut] * m;
      x.adj[t] = x.close[t];
      x.open[t] = x.close[t] * 0.999;
    }
  }
  for (const k of Object.keys(b.macro) as (keyof typeof b.macro)[]) for (let t = cut + 1; t < b.dates.length; t++) b.macro[k][t] = b.macro[k][cut] * (1 + ((t * 37) % 11) / 50);
  const run = (pp: typeof a) => runBacktest({ panel: pp, derived: derive(pp), cfg }, pp.dates[260], pp.dates[cut]);
  const [ra, rb] = [run(a), run(b)];
  assert.equal(ra.rows.length, rb.rows.length);
  assert.deepEqual(ra.rows.map((r) => r.nav), rb.rows.map((r) => r.nav));
  assert.deepEqual(ra.trades.map((t) => [t.date, t.symbol, t.qty]), rb.trades.map((t) => [t.date, t.symbol, t.qty]));
}

test('a rising market: the fund invests, NAV tracks its holdings, and costs are charged', () => {
  const specs = Array.from({ length: 14 }, (_, i) => ({ symbol: `S${i}`, sector: `Sec${i % 7}`, drift: 0.0015, vol: 0.006, start: 100 + i }));
  const p = panel(520, specs, { vix: Array(520).fill(13) });
  const r = runBacktest({ panel: p, derived: derive(p), cfg: CONFIG }, p.dates[260]);
  const last = r.rows.at(-1)!;
  assert.ok(last.nav > 500_000 * 1.2, `NAV ${last.nav}`);
  assert.ok(last.exposure > 0.6);
  assert.ok(r.trades.length > 6);
  const charges = r.trades.reduce((n, t) => n + t.charges.total, 0);
  assert.ok(charges > 0 && charges < last.nav * 0.1);
  assert.ok(Math.abs(navAt(r.state, p, p.dates.length - 1) - last.nav) < 1);
  // It buys on day one, so the first value is the opening cash less the cost of getting in (slippage and charges).
  assert.ok(r.rows[0].nav < 500_000 && r.rows[0].nav > 497_000, `first value ${r.rows[0].nav}`);
  // The old way holds only cash on the first evening.
  assert.equal(runBacktest({ panel: p, derived: derive(p), cfg: NEXT_OPEN }, p.dates[260]).rows[0].nav, 500_000);
});

test('asset helper and weekdays are well formed', () => {
  assert.equal(weekdays('2015-01-05', 6).at(-1), '2015-01-12');
  assert.equal(asset(weekdays('2015-01-05', 3), { symbol: 'X' }).close.length, 3);
});
