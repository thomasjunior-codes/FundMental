import type { MacroState, NavRow, Panel, Trade } from '../types.ts';
import { inr } from '../util.ts';
import type { Decision } from './strategy.ts';
import type { Skipped } from './ledger.ts';
import type { Overlay } from '../types.ts';
import type { ActiveEvent } from '../brain/newsDesk.ts';
import type { Journal } from './view.ts';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pct = (x: number, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(d)}%`;
const num = (x: number, d = 0) => x.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });

export interface JournalInput {
  panel: Panel;
  t: number;
  row: NavRow;
  prev: NavRow | null;
  decision: Decision;
  trades: Trade[];
  skipped: Skipped[];
  actions: string[];
  macro: MacroState;
  overlay: Overlay;
  /** News in force today; absent on days replayed without news. */
  news?: { active: ActiveEvent[]; stories: number; sentiment: number };
  /** The fund trades in the same session it decides in, so the entry reports fills, not a plan for tomorrow. */
  session?: boolean;
  /** The run started after the 3:30 pm close, so the day's trades were made at the closing price, not during the session. */
  late?: boolean;
}

/** The day's entry in the fund's journal: what the market did, what the fund did and why, and what it plans next. */
export function writeJournal(i: JournalInput): Journal {
  const { panel: p, t, row, prev } = i;
  const d = new Date(`${row.date}T00:00:00Z`);
  const fund = prev ? row.nav / prev.nav - 1 : 0;
  const bench = prev ? row.bench / prev.bench - 1 : 0;
  const title = prev
    ? `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}: fund ${pct(fund)}, index fund ${pct(bench)}`
    : `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}: the fund opens with ${inr(row.nav)}`;
  const m = p.macro;
  const nifty = t > 0 ? m.nifty[t] / m.nifty[t - 1] - 1 : 0;
  const bullets: string[] = [];
  bullets.push(`Market: Nifty ${num(m.nifty[t])} (${pct(nifty)}), India VIX ${m.vix[t].toFixed(1)}, Brent $${m.brent[t].toFixed(1)}, rupee ${m.usdinr[t].toFixed(2)} a dollar, US 10-year ${m.us10y[t].toFixed(2)}%, S&P 500 ${num(m.spx[t])}.`);
  const worst = i.macro.steps.filter((s) => s.pts < 0);
  bullets.push(`Regime: ${i.macro.regime}. The price rules target ${Math.round(i.macro.exposure * 100)}% in equities${worst.length ? ` (${worst.map((s) => `${s.pts}: ${s.label}`).join('; ')})` : ''}; after the learned layers ${Math.round(i.decision.exposure * 100)}%.`);
  if (i.news) {
    const names = i.news.active.slice(0, 5).map((a) => a.label);
    bullets.push(`News: ${i.news.stories} stories read, mood ${i.news.sentiment >= 0 ? '+' : '−'}${Math.abs(i.news.sentiment).toFixed(2)}${names.length ? `; in force: ${names.join(', ')}` : ''}.`);
  }
  for (const n of i.overlay.notes.slice(0, 4)) bullets.push(`Learned: ${n}.`);
  for (const a of i.actions) bullets.push(a + '.');
  const buys = i.trades.filter((x) => x.side === 'BUY');
  const sells = i.trades.filter((x) => x.side === 'SELL');
  if (buys.length) bullets.push(`Bought ${buys.length}: ${buys.slice(0, 6).map((x) => `${x.symbol} ${x.qty} @ ₹${num(x.price, 2)}`).join(', ')}${buys.length > 6 ? ` and ${buys.length - 6} more` : ''} (${inr(buys.reduce((n, x) => n + x.value, 0))}).`);
  for (const s of sells.slice(0, 8)) bullets.push(`Sold ${s.symbol}: ${s.qty} @ ₹${num(s.price, 2)}, ${s.realized! >= 0 ? 'profit' : 'loss'} ${inr(Math.abs(s.realized!))} (${pct(s.realizedPct ?? 0)}) after ${s.heldDays} days. ${s.reason}`);
  if (sells.length > 8) bullets.push(`…and ${sells.length - 8} more sales (see Trades).`);
  for (const s of i.skipped) bullets.push(`Did not ${s.order.side === 'BUY' ? 'buy' : 'sell'} ${s.order.symbol}: ${s.why}.`);
  const orders = i.decision.orders;
  if (i.late) bullets.push('Late: the run started after the 3:30 pm close, so today’s trades were made at the closing price instead of during the session.');
  if (i.session) {
    bullets.push(orders.length ? `Decision (${i.decision.why.toLowerCase()}): ${orders.length} order${orders.length > 1 ? 's' : ''}, placed this session at live prices.` : `Decision: ${i.decision.why.toLowerCase()}; nothing to trade today.`);
  } else if (orders.length) {
    const b = orders.filter((o) => o.side === 'BUY');
    const s = orders.filter((o) => o.side === 'SELL');
    bullets.push(`Plan for the next open (${i.decision.why.toLowerCase()}): ${s.length ? `sell ${s.map((o) => o.symbol).slice(0, 6).join(', ')}${s.length > 6 ? '…' : ''}` : ''}${s.length && b.length ? '; ' : ''}${b.length ? `buy ${b.map((o) => o.symbol).slice(0, 8).join(', ')}${b.length > 8 ? '…' : ''}` : ''}.`);
  } else bullets.push(`Plan: ${i.decision.why.toLowerCase()}; no orders for the next open.`);
  for (const n of i.decision.notes.slice(0, 3)) bullets.push(n + '.');
  return { date: row.date, title, bullets };
}
