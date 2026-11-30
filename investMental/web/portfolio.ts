import { h } from '../../src/ui/dom.ts';
import { donut, type Slice } from '../../src/ui/donut.ts';
import { card, chip, nseUrl } from '../../src/ui/parts.ts';
import type { PositionView } from '../src/fund/view.ts';
import type { InvestData } from './types.ts';
import { axisRs, dataTable, fmtDate, num, pct, plural, rs, signed, signedRs, stats, tag } from './ui.ts';

const COLORS = ['var(--cat-1)', 'var(--cat-2)', 'var(--cat-3)', 'var(--cat-4)', 'var(--cat-5)'];
const link = (symbol: string, name: string) =>
  h('div', { className: 'sym' }, h('div', { className: 'sym-top' }, h('a', { href: nseUrl(symbol), target: '_blank', rel: 'noopener', className: 'sym-link', text: symbol })), h('span', { className: 'sym-name', text: name }));

/** Top five slices by value, the rest as Other. */
function slices(rows: { key: string; value: number }[]): Slice[] {
  const sorted = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const top = sorted.slice(0, 5).map((r, i) => ({ key: r.key, label: r.key, value: r.value, color: COLORS[i] }));
  const rest = sorted.slice(5);
  const all: Slice[] = top;
  if (rest.length) all.push({ key: 'Other', label: 'Other', value: rest.reduce((n, r) => n + r.value, 0), color: 'var(--cat-other)', detail: rest.map((r) => r.key).join(', ') });
  return all;
}

function holdings(d: InvestData): HTMLElement {
  const f = d.fund!;
  const positions = f.positions;
  const body = h('div');
  let selected: string | null = null;
  const sectorKeys = new Map<string, string>();
  const table = (rows: PositionView[]) =>
    dataTable<PositionView>(
      [
        { head: 'Stock', sort: (p) => p.symbol, cell: (p) => link(p.symbol, p.name) },
        { head: 'Industry', sort: (p) => p.sector, cell: (p) => p.sector, className: 'im-dim' },
        { head: 'Shares', sort: (p) => p.qty, cell: (p) => p.qty.toLocaleString('en-IN'), num: true },
        { head: 'Avg cost', sort: (p) => p.avgCost, cell: (p) => rs(p.avgCost), num: true, hint: 'Average price paid including the buying charges' },
        { head: 'Price', sort: (p) => p.price, cell: (p) => rs(p.price), num: true },
        { head: 'Value', sort: (p) => p.value, cell: (p) => rs(p.value), num: true },
        { head: 'Share of fund', sort: (p) => p.weight, cell: (p) => pct(p.weight), num: true },
        { head: 'Profit or loss', sort: (p) => p.pnl, cell: (p) => h('span', null, signed(p.pnl, signedRs(p.pnl)), ' ', h('span', { className: 'muted', text: `(${pct(p.pnlPct, true)})` })), num: true, hint: 'Against what it cost, charges included' },
        { head: 'Today', sort: (p) => p.dayChange, cell: (p) => signed(p.dayChange, pct(p.dayChange, true, 2)), num: true },
        { head: 'Held', sort: (p) => p.heldDays, cell: (p) => `${p.heldDays} d`, num: true, hint: 'Trading days since it was bought' },
        { head: 'Sells at', sort: (p) => p.stop, cell: (p) => (p.stop ? rs(p.stop) : '–'), num: true, hint: 'The stop-loss price today: it rises as the stock does' },
        { head: 'Rank', sort: (p) => p.rank ?? 999, cell: (p) => (p.rank ? `#${p.rank}` : tag('out', 'No longer qualifies', 'bad')), num: true, hint: 'Today’s rank among the stocks the fund may buy' },
        { head: 'Why it was bought', cell: (p) => h('span', { className: 'im-why', title: p.thesis, text: p.thesis }), className: 'im-wide' },
      ],
      rows,
      { empty: f.execution === 'session' ? 'The fund holds no shares yet. It makes its first trades in the next afternoon session.' : 'The fund holds no shares yet. Its first orders are waiting for the next market open (see Next orders).', label: 'Holdings' },
    );
  const draw = () => body.replaceChildren(table(selected ? positions.filter((p) => (sectorKeys.get(p.sector) ?? 'Other') === selected) : positions));

  const bySector = new Map<string, number>();
  for (const p of positions) bySector.set(p.sector, (bySector.get(p.sector) ?? 0) + p.value);
  if (f.cash > 0) bySector.set('Cash', f.cash);
  const sl = slices([...bySector].map(([key, value]) => ({ key, value })));
  const top = new Set(sl.map((x) => x.key));
  for (const p of positions) sectorKeys.set(p.sector, top.has(p.sector) ? p.sector : 'Other');
  draw();
  return card(
    { id: 'invest-holdings', title: 'What the fund holds', count: positions.length, note: 'Choose a slice to list only that industry. Cash earns 5% a year while it waits.' },
    f.nav
      ? donut({
          label: 'The fund by industry, with cash',
          slices: sl,
          format: (v) => rs(v),
          center: { value: axisRs(f.nav), label: 'the fund' },
          selected: () => selected,
          onSelect: (k) => {
            selected = k;
            draw();
          },
        })
      : '',
    body,
  );
}

export function portfolioTab(d: InvestData): HTMLElement {
  const f = d.fund;
  const el = h('div', { className: 'im-stack' });
  if (!f) return el;
  const invested = f.positions.reduce((n, p) => n + p.value, 0);
  const unreal = f.positions.reduce((n, p) => n + p.pnl, 0);
  const dayMove = f.positions.reduce((n, p) => n + (p.value - p.value / (1 + p.dayChange)), 0);
  el.append(
    card(
      { id: 'invest-summary', title: 'Where the money is' },
      stats([
        { label: 'Fund value', value: rs(f.nav) },
        { label: 'In shares', value: `${rs(invested)} (${pct(f.nav ? invested / f.nav : 0, false, 0)})` },
        { label: 'In cash', value: `${rs(f.cash)} (${pct(f.nav ? f.cash / f.nav : 0, false, 0)})` },
        { label: 'Holdings', value: String(f.positions.length) },
        { label: 'Unrealised profit', value: signed(unreal, signedRs(unreal)), hint: 'Gains on shares still held, after buying charges' },
        { label: 'Booked profit so far', value: signed(f.tradeStats.realized, signedRs(f.tradeStats.realized)), hint: 'From shares already sold, after all charges' },
        { label: 'Last day', value: signed(dayMove, signedRs(dayMove)) },
      ]),
    ),
    holdings(d),
  );

  const session = f.execution === 'session';
  if (session) {
    const today = f.trades.filter((t) => t.date === f.decision.date).sort((a, b) => (a.side === b.side ? b.value - a.value : a.side === 'SELL' ? -1 : 1));
    el.append(
      card(
        {
          id: 'invest-today',
          title: `Trades on ${fmtDate(f.decision.date)}`,
          count: today.length,
          note: `${f.decision.why}. The fund decides once a day in the afternoon session and trades straight away at the live price, plus 0.2% slippage, before the 3:30 pm close. ${f.provisional ? 'Prices are live, so today’s figures are restated with the closing prices tonight. ' : ''}The next review is about 3:00 pm India time on the next trading day.`,
        },
        dataTable(
          [
            { head: '', cell: (t) => chip(t.side === 'BUY' ? 'up' : 'down', t.side === 'BUY' ? 'good' : 'bad', t.side === 'BUY' ? 'Buy' : 'Sell') },
            { head: 'Stock', sort: (t) => t.symbol, cell: (t) => link(t.symbol, t.name) },
            { head: 'Shares', sort: (t) => t.qty, cell: (t) => t.qty.toLocaleString('en-IN'), num: true },
            { head: 'Price', sort: (t) => t.price, cell: (t) => rs(Math.round(t.price * 100) / 100), num: true },
            { head: 'Value', sort: (t) => t.value, cell: (t) => rs(t.value), num: true },
            { head: 'Kind', sort: (t) => t.tag, cell: (t) => tag(t.tag) },
            { head: 'Why', cell: (t) => h('span', { className: 'im-why', title: t.reason, text: t.reason }), className: 'im-wide' },
          ],
          today,
          { empty: 'No trades on this day: nothing needed changing.', label: 'Trades on the latest day', limit: 15 },
        ),
      ),
    );
  }
  if (!session || f.pending.length || f.skipped.length) {
    el.append(waiting(f, session));
  }

  const held = new Set(f.positions.map((p) => p.symbol));
  const chosen = new Set(f.decision.selected);
  el.append(
    card(
      { id: 'invest-watch', title: 'Best-ranked stocks today', count: f.watchlist.length, note: `${plural(f.decision.eligible, 'stock')} qualified today: liquid enough and above their 200-day average. The score blends 12-month and 6-month momentum (each skipping the latest month) with a tilt towards steadier stocks.` },
      dataTable(
        [
          { head: 'Rank', sort: (c) => c.rank, cell: (c) => `#${c.rank}`, num: true },
          { head: 'Stock', sort: (c) => c.symbol, cell: (c) => link(c.symbol, c.name) },
          { head: 'Industry', sort: (c) => c.sector, cell: (c) => c.sector, className: 'im-dim' },
          { head: 'Score', sort: (c) => c.score, cell: (c) => num(c.score), num: true, hint: 'In standard deviations above the average eligible stock' },
          { head: '12-month', sort: (c) => c.mom121, cell: (c) => signed(c.mom121, pct(c.mom121, true, 0)), num: true, hint: 'Return from 12 months ago to a month ago' },
          { head: '6-month', sort: (c) => c.mom61, cell: (c) => signed(c.mom61, pct(c.mom61, true, 0)), num: true },
          { head: 'Ups and downs', sort: (c) => c.vol60, cell: (c) => pct(c.vol60, false, 0), num: true, hint: 'Annualised volatility over 60 days' },
          { head: 'Price', sort: (c) => c.price, cell: (c) => rs(c.price), num: true },
          { head: '', cell: (c) => (held.has(c.symbol) ? tag('held', undefined, 'good') : chosen.has(c.symbol) ? tag('chosen') : ''), className: 'im-dim' },
        ],
        f.watchlist,
        { empty: 'No ranking yet.', label: 'Best-ranked stocks', limit: 12 },
      ),
    ),
    card(
      { id: 'invest-rules', title: 'The rules it follows', startFolded: true, note: 'Fixed in advance and applied the same way every day. The fund cannot bend them to flatter a result.' },
      h('dl', { className: 'im-rules' }, ...f.rules.flatMap((r) => [h('dt', { text: r.label }), h('dd', { text: r.value })])),
    ),
  );
  return el;
}

/** Orders that did not fill and are kept for another try (session), or the orders waiting for the next open (old way). */
function waiting(f: NonNullable<InvestData['fund']>, session: boolean): HTMLElement {
  return card(
    {
      id: 'invest-pending',
      title: session ? 'Orders still waiting' : 'Next orders',
      count: f.pending.length,
      note: session
        ? 'A stock that did not trade is tried again the next day, up to three times.'
        : `Decided after the close on ${fmtDate(f.decision.date)}, to be filled at the next market open at the opening price, plus 0.1% for slippage. ${f.decision.why}.`,
    },
    dataTable(
      [
        { head: '', cell: (o) => chip(o.side === 'BUY' ? 'up' : 'down', o.side === 'BUY' ? 'good' : 'bad', o.side === 'BUY' ? 'Buy' : 'Sell') },
        { head: 'Stock', cell: (o) => link(o.symbol, o.name) },
        { head: 'Shares', cell: (o) => o.qty.toLocaleString('en-IN'), num: true },
        { head: 'About', cell: (o) => rs(o.estValue), num: true, hint: 'At the last close' },
        { head: 'Kind', cell: (o) => tag(o.tag) },
        { head: 'Why', cell: (o) => h('span', { className: 'im-why', title: o.reason, text: o.reason }), className: 'im-wide' },
      ],
      f.pending,
      { empty: session ? 'No orders waiting.' : 'No orders waiting. The next review is at the next close.', label: 'Orders waiting' },
    ),
    f.skipped.length
      ? h('div', { className: 'im-skipped' }, h('h4', { className: 'im-sub', text: session ? 'Not filled at the last run' : 'Skipped at the last open' }), h('ul', null, ...f.skipped.map((s) => h('li', { text: `${s.side === 'BUY' ? 'Buy' : 'Sell'} ${s.symbol}: ${s.why}` }))))
      : '',
  );
}
