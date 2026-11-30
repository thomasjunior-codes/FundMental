import { h } from '../../src/ui/dom.ts';
import { card, chip } from '../../src/ui/parts.ts';
import type { Trade } from '../src/types.ts';
import { DATE_FILTERS, dateWindow, type DateFilter } from './range.ts';
import type { InvestData } from './types.ts';
import { copyButton, csv, dataTable, fmtDate, num, pct, periodName, plural, rs, signed, signedRs, stats, tag } from './ui.ts';

const KINDS: Record<string, string> = { entry: 'New', add: 'Added', trim: 'Trimmed', exit: 'Sold out', stop: 'Stop-loss', 'risk-off': 'Risk-off', news: 'News', rebalance: 'Rebalance' };

const CHARGE_LABELS: [keyof Trade['charges'], string][] = [
  ['brokerage', 'Brokerage'],
  ['stt', 'Securities transaction tax'],
  ['exchange', 'Exchange charges'],
  ['sebi', 'SEBI fee'],
  ['stamp', 'Stamp duty'],
  ['gst', 'GST on charges'],
  ['dp', 'Depository charge on sales'],
];

function tradesCsv(trades: Trade[]): string {
  const head = 'id,date,decided_on,symbol,name,sector,side,shares,price,value,brokerage,stt,exchange,sebi,stamp,gst,depository,total_charges,cash_effect,kind,reason,profit_after_charges,profit_pct,days_held';
  const rows = trades.map((t) =>
    [t.id, t.date, t.decidedOn, t.symbol, t.name, t.sector, t.side, t.qty, t.price, t.value, t.charges.brokerage, t.charges.stt, t.charges.exchange, t.charges.sebi, t.charges.stamp, t.charges.gst, t.charges.dp, t.charges.total, t.cash, t.tag, t.reason, t.realized, t.realizedPct, t.heldDays].map(csv).join(','),
  );
  return [head, ...rows].join('\n');
}

function report(d: InvestData): HTMLElement {
  const f = d.fund!;
  const s = f.tradeStats;
  const unreal = f.positions.reduce((n, p) => n + p.pnl, 0);
  const other = f.nav - f.startCash - s.realized - unreal;
  const charges = new Map(CHARGE_LABELS.map(([k]) => [k, f.trades.reduce((n, t) => n + t.charges[k], 0)]));
  const bridge = [
    { label: 'Money it started with', value: f.startCash, strong: false },
    { label: 'Profit booked on shares sold (after all charges)', value: s.realized, strong: false, signedValue: true },
    { label: 'Profit on shares still held (after buying charges)', value: unreal, strong: false, signedValue: true },
    { label: 'Dividends received and interest on idle cash', value: other, strong: false, signedValue: true },
    { label: 'Fund value now', value: f.nav, strong: true },
  ];
  return card(
    { id: 'invest-report', title: 'Profit and loss report', note: `From ${fmtDate(f.startDate)} to ${fmtDate(f.asOf)}. Every figure is after the brokerage, taxes and fees listed below.` },
    h(
      'div',
      { className: 'im-two' },
      h(
        'div',
        null,
        h('h4', { className: 'im-sub', text: 'Where the money went' }),
        dataTable(
          [
            { head: '', cell: (r) => (r.strong ? h('strong', { text: r.label }) : r.label) },
            { head: '₹', cell: (r) => (r.signedValue ? signed(r.value, signedRs(r.value)) : r.strong ? h('strong', { text: rs(r.value) }) : rs(r.value)), num: true },
          ],
          bridge,
          { empty: '', label: 'From starting money to fund value' },
        ),
        h('h4', { className: 'im-sub', text: 'Charges paid' }),
        dataTable(
          [
            { head: '', cell: (r) => r[0] },
            { head: '₹', cell: (r) => rs(r[1]), num: true },
          ],
          [...CHARGE_LABELS.map(([k, label]) => [label, charges.get(k) ?? 0] as const), ['Total', s.charges] as const],
          { empty: '', label: 'Charges paid' },
        ),
      ),
      h(
        'div',
        null,
        h('h4', { className: 'im-sub', text: 'Sold positions' }),
        stats([
          { label: 'Trades', value: `${s.trades} (${s.buys} buys, ${s.sells} sells)` },
          { label: 'Sales at a profit', value: s.winRate == null ? '–' : `${s.wins} of ${s.wins + s.losses} (${pct(s.winRate, false, 0)})`, hint: 'A sale counts once, after charges' },
          { label: 'Average gain', value: s.avgWin == null ? '–' : signedRs(s.avgWin) },
          { label: 'Average loss', value: s.avgLoss == null ? '–' : signedRs(s.avgLoss) },
          { label: 'Gains per ₹1 lost', value: s.profitFactor == null ? '–' : num(s.profitFactor), hint: 'Total gains divided by total losses. Above 1 means winners outweigh losers.' },
          { label: 'Average time held', value: s.avgHeldDays == null ? '–' : `${s.avgHeldDays} trading days` },
          { label: 'Best sale', value: s.best ? `${s.best.symbol} ${signedRs(s.best.realized ?? 0)}` : '–' },
          { label: 'Worst sale', value: s.worst ? `${s.worst.symbol} ${signedRs(s.worst.realized ?? 0)}` : '–' },
          { label: 'Turnover a year', value: s.turnover == null ? 'after a year' : `${num(s.turnover, 1)}× the fund`, hint: 'Value bought and sold, as a multiple of the fund, per year' },
        ]),
      ),
    ),
  );
}

function monthly(d: InvestData): HTMLElement {
  const f = d.fund!;
  const by = new Map<string, { booked: number; trades: number; charges: number }>();
  for (const t of f.trades) {
    const m = by.get(t.date.slice(0, 7)) ?? { booked: 0, trades: 0, charges: 0 };
    m.booked += t.realized ?? 0;
    m.trades++;
    m.charges += t.charges.total;
    by.set(t.date.slice(0, 7), m);
  }
  const rows = f.months.map((m) => ({ ...m, ...(by.get(m.label) ?? { booked: 0, trades: 0, charges: 0 }) })).reverse();
  return card(
    { id: 'invest-months', title: 'Month by month', note: 'The fund’s return and the index fund’s, with the profit booked on sales and the charges paid that month.' },
    dataTable(
      [
        { head: 'Month', cell: (r) => (r.partial ? `${periodName(r.label)} (part)` : periodName(r.label)) },
        { head: 'Fund', cell: (r) => signed(r.fund, pct(r.fund, true)), num: true },
        { head: 'Index fund', cell: (r) => signed(r.bench, pct(r.bench, true)), num: true },
        { head: 'Difference', cell: (r) => signed(r.fund - r.bench, pct(r.fund - r.bench, true)), num: true },
        { head: 'Profit booked', cell: (r) => signed(r.booked, signedRs(r.booked)), num: true },
        { head: 'Trades', cell: (r) => String(r.trades), num: true },
        { head: 'Charges', cell: (r) => rs(r.charges), num: true },
      ],
      rows,
      { empty: 'The first month ends at the end of the month the fund opened in.', label: 'Monthly results', limit: 12 },
    ),
  );
}

function log(d: InvestData): HTMLElement {
  const f = d.fund!;
  const all = [...f.trades].sort((a, b) => b.id - a.id);
  type Filter = 'all' | 'buy' | 'sell' | 'stop';
  let filter: Filter = 'all';
  let query = '';
  const holder = h('div');
  const labels: [Filter, string][] = [['all', 'All'], ['buy', 'Buys'], ['sell', 'Sells'], ['stop', 'Stops and risk exits']];
  const buttons = labels.map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(k === filter), text: t }));
  const search = h('input', { type: 'search', className: 'search', placeholder: 'Find a stock', 'aria-label': 'Find a stock in the trade log' });
  // Date filter, in the card's top-right corner: presets (the Indian financial year runs April to March) or two dates.
  let dateKind: DateFilter = 'all';
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const from = h('input', { type: 'date', className: 'im-select', 'aria-label': 'From date' });
  const to = h('input', { type: 'date', className: 'im-select', 'aria-label': 'To date' });
  const custom = h('div', { className: 'im-dates', hidden: true }, 'From ', from, ' to ', to);
  const picker = h('select', { className: 'im-select', 'aria-label': 'Show trades from' }, ...DATE_FILTERS.map(([k, label]) => h('option', { value: k, text: label })));
  const inDates = (d: string) => {
    const w = dateKind === 'custom' ? { from: from.value || '0000-00-00', to: to.value || '9999-99-99' } : dateWindow(dateKind, today);
    return !w || (d >= w.from && d <= w.to);
  };
  const visible = () =>
    all.filter((t) => inDates(t.date) && (filter === 'all' ? true : filter === 'buy' ? t.side === 'BUY' : filter === 'sell' ? t.side === 'SELL' : t.tag === 'stop' || t.tag === 'risk-off' || t.tag === 'news') && (!query || `${t.symbol} ${t.name}`.toLowerCase().includes(query)));
  const draw = () => {
    const rows = visible();
    holder.replaceChildren(
      h('p', { className: 'list-count muted', text: `${plural(rows.length, 'trade')}${rows.length !== all.length ? ` of ${all.length}` : ''}` }),
      dataTable<Trade>(
        [
          { head: '#', sort: (t) => t.id, cell: (t) => String(t.id), num: true },
          { head: 'Filled', sort: (t) => t.date, cell: (t) => fmtDate(t.date), hint: 'The day the order was filled. In the afternoon session it is decided and filled the same day; in next-open mode it was decided after the close before' },
          { head: '', cell: (t) => chip(t.side === 'BUY' ? 'up' : 'down', t.side === 'BUY' ? 'good' : 'bad', t.side === 'BUY' ? 'Buy' : 'Sell') },
          { head: 'Stock', sort: (t) => t.symbol, cell: (t) => h('div', { className: 'sym' }, h('div', { className: 'sym-top' }, h('strong', { text: t.symbol })), h('span', { className: 'sym-name', text: t.name })) },
          { head: 'Shares', sort: (t) => t.qty, cell: (t) => t.qty.toLocaleString('en-IN'), num: true },
          { head: 'Price', sort: (t) => t.price, cell: (t) => rs(Math.round(t.price * 100) / 100), num: true },
          { head: 'Value', sort: (t) => t.value, cell: (t) => rs(t.value), num: true },
          { head: 'Charges', sort: (t) => t.charges.total, cell: (t) => h('span', { title: CHARGE_LABELS.map(([k, l]) => `${l}: ${rs(t.charges[k])}`).join('\n'), text: rs(t.charges.total) }), num: true, hint: 'Hover a figure for the breakdown' },
          { head: 'Profit or loss', sort: (t) => t.realized, cell: (t) => (t.realized == null ? '' : h('span', null, signed(t.realized, signedRs(t.realized)), ' ', h('span', { className: 'muted', text: `(${pct(t.realizedPct ?? 0, true)})` }))), num: true, hint: 'On a sale, after all charges' },
          { head: 'Held', sort: (t) => t.heldDays, cell: (t) => (t.heldDays == null ? '' : `${t.heldDays} d`), num: true },
          { head: 'Why', cell: (t) => h('span', { className: 'im-why', title: t.reason }, tag(KINDS[t.tag] ?? t.tag), ' ', t.reason), className: 'im-wide' },
        ],
        rows,
        { empty: all.length ? 'No trades match.' : 'No trades yet. The fund makes its first trades in the next afternoon session.', label: 'Every trade', limit: 40 },
      ),
    );
  };
  buttons.forEach((b, i) =>
    b.addEventListener('click', () => {
      filter = labels[i][0];
      buttons.forEach((x, j) => x.setAttribute('aria-pressed', String(i === j)));
      draw();
    }),
  );
  picker.addEventListener('change', () => {
    dateKind = picker.value as DateFilter;
    custom.hidden = dateKind !== 'custom';
    draw();
  });
  from.addEventListener('change', draw);
  to.addEventListener('change', draw);
  search.addEventListener('input', () => {
    query = search.value.trim().toLowerCase();
    draw();
  });
  draw();
  return card(
    { id: 'invest-log', title: 'Every trade', count: all.length, badge: h('div', { className: 'im-dates' }, picker, custom), note: 'Each trade the fund has made, newest first, with the reason it gave when it decided. Nothing is hidden or edited afterwards.' },
    h('div', { className: 'im-filters' }, h('div', { className: 'seg seg-sm', role: 'group', 'aria-label': 'Which trades to show' }, buttons), search, all.length ? copyButton('Copy as CSV', () => tradesCsv(visible())) : ''),
    holder,
  );
}

export function tradesTab(d: InvestData): HTMLElement {
  const el = h('div', { className: 'im-stack' });
  if (!d.fund) return el;
  el.append(report(d), monthly(d), log(d));
  return el;
}
