import { fpiTrend, movers, type Mover } from '../lib/flows.ts';
import { fmtDate } from '../lib/format.ts';
import type { FlowDay, Snapshot } from '../lib/types.ts';
import { barChart, sharedDomain } from '../ui/bars.ts';
import { h } from '../ui/dom.ts';
import { card, chip, stat, stockRows } from '../ui/parts.ts';

const MINUS = '−';
const MONTH = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const LONG_MONTH = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const utc = (iso: string) => new Date(`${iso.length === 7 ? `${iso}-01` : iso}T00:00:00Z`);

/** ₹ crore, signed: 1165.9 → "+₹1,166 Cr"; a lakh crore and up in lakh crore: −312402 → "−₹3.12 L Cr". */
export function fmtFlow(cr: number, signed = true): string {
  const sign = !signed ? '' : cr > 0 ? '+' : cr < 0 ? MINUS : '';
  const a = Math.abs(cr);
  const body = a >= 100_000 ? `${(a / 100_000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} L Cr` : `${a.toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
  return `${sign}₹${body}`;
}

/** Axis ticks in thousand crore: −60000 → "−60K". */
const tick = (v: number) => (v === 0 ? '0' : `${v < 0 ? MINUS : ''}${Math.abs(v) / 1000}K`);
const did = (cr: number) => (cr >= 0 ? 'bought' : 'sold');

const MOVERS: { kind: Mover; label: string; metric: string }[] = [
  { kind: 'fii-cut', label: 'FIIs cut', metric: 'FII change' },
  { kind: 'fii-added', label: 'FIIs added', metric: 'FII change' },
  { kind: 'dii-added', label: 'DIIs added', metric: 'DII change' },
  { kind: 'dii-cut', label: 'DIIs cut', metric: 'DII change' },
];

const pts = (x: number) => `${x > 0 ? '+' : x < 0 ? MINUS : ''}${Math.abs(x).toFixed(2)} pts`;

function moversPanel(snap: Snapshot, initial: Mover): HTMLElement {
  let kind = initial;
  const list = h('div');
  const draw = () => {
    const m = MOVERS.find((x) => x.kind === kind)!;
    const field = kind.startsWith('fii') ? 'fiiChange' : 'diiChange';
    const rows = movers(snap.stocks, kind).map((stock) => ({ stock, metric: pts(stock[field] as number) }));
    list.replaceChildren(stockRows(rows, { metricLabel: m.metric, show: 10, empty: `No stock in the screen saw ${m.label.toLowerCase()} their stake last quarter.` }));
  };
  const buttons = MOVERS.map((m) => h('button', { type: 'button', 'aria-pressed': String(m.kind === kind), text: m.label }));
  buttons.forEach((b, i) =>
    b.addEventListener('click', () => {
      kind = MOVERS[i].kind;
      buttons.forEach((o, j) => o.setAttribute('aria-pressed', String(i === j)));
      draw();
    }),
  );
  draw();
  return h(
    'div',
    { className: 'flows-movers' },
    h('h4', { className: 'sub sub-first', text: 'In your screen: top 10 by stake change' }),
    h('div', { className: 'seg seg-sm seg-wrap', role: 'group', 'aria-label': 'Which stake change' }, buttons),
    list,
    h('p', { className: 'card-foot', text: 'Change in foreign (FII) and domestic (DII) institutional holding between each company’s last two quarterly shareholding filings, in percentage points.' }),
  );
}

function dailyCharts(daily: FlowDay[]): HTMLElement {
  const days = daily.slice(-30);
  if (days.length < 5) {
    return h(
      'p',
      { className: 'empty' },
      `Daily FII and DII charts appear once a week of days is saved. NSE publishes only the latest day, so the history is built up one refresh at a time, starting ${days[0] ? fmtDate(days[0].date) : 'from the next refresh'}.`,
    );
  }
  const domain = sharedDomain(days.map((d) => d.fii), days.map((d) => d.dii));
  const one = (who: 'fii' | 'dii', name: string) =>
    h(
      'div',
      null,
      h('h5', { className: 'mini-title', text: `${name}, daily` }),
      barChart({
        labels: days.map((d) => DAY.format(utc(d.date))),
        values: days.map((d) => d[who]),
        domain,
        height: 120,
        label: `${name} net buying per day, last ${days.length} sessions`,
        yTick: tick,
        tip: (i) => ({ value: fmtFlow(days[i][who]), label: fmtDate(days[i].date) }),
      }),
    );
  return h('div', { className: 'flows-daily' }, one('fii', 'FIIs'), one('dii', 'DIIs'));
}

/** FII and DII money flows: the trend, what it tends to mean, and the stocks in the screen they moved most. */
export function fiiDiiCard(snap: Snapshot): HTMLElement {
  // A data file from before this widget existed has no flows; show the card empty rather than break the page.
  const { monthly, daily } = snap.flows ?? { monthly: null, daily: [] };
  const latest = daily.at(-1);
  const trend = monthly ? fpiTrend(monthly) : null;
  const selling = trend ? trend.direction === 'selling' : (latest?.fii ?? 0) < 0;
  const thisYear = monthly?.filter((m) => m.month.startsWith(String(new Date().getUTCFullYear()))) ?? [];
  const current = monthly?.at(-1);

  const story: string[] = [];
  if (trend) {
    story.push(
      selling
        ? `FIIs have been selling: a net ${fmtFlow(trend.last3, false)} over the last three months, and they sold in ${trend.sellingMonths} of the last ${trend.months} months.`
        : `FIIs have been buying: a net ${fmtFlow(trend.last3, false)} over the last three months, and they bought in ${trend.months - trend.sellingMonths} of the last ${trend.months} months.`,
    );
  }
  if (latest) {
    const opposite = Math.sign(latest.fii) !== Math.sign(latest.dii);
    story.push(`On ${fmtDate(latest.date)}, FIIs ${did(latest.fii)} ${fmtFlow(latest.fii, false)} and DIIs ${did(latest.dii)} ${fmtFlow(latest.dii, false)}${opposite ? ', taking the other side' : ''}.`);
  }
  story.push(
    selling
      ? 'Heavy FII selling weighs most on the large, liquid stocks they own most; steady DII buying (mutual-fund SIPs, insurers) cushions the fall. Stocks FIIs are cutting can stay under pressure until the selling eases.'
      : 'FII buying tends to lift the large, liquid stocks they favour first; stocks they are adding to often lead while the buying lasts.',
  );

  const kinds: Mover = selling ? 'fii-cut' : 'fii-added';
  return card(
    {
      id: 'fii-dii',
      title: 'FII / DII flows',
      badge: selling ? chip('down', 'bad', 'FIIs selling') : chip('up', 'good', 'FIIs buying'),
      className: 'span-3',
    },
    h(
      'div',
      { className: 'flows' },
      h(
        'div',
        { className: 'flows-main' },
        h(
          'div',
          { className: 'stats' },
          latest && stat(`FIIs on ${DAY.format(utc(latest.date))}`, fmtFlow(latest.fii), 'NSE provisional cash-market figure'),
          latest && stat(`DIIs on ${DAY.format(utc(latest.date))}`, fmtFlow(latest.dii), 'NSE provisional cash-market figure'),
          current && stat(`FPIs, ${current.partial ? `${LONG_MONTH.format(utc(current.month))} so far` : LONG_MONTH.format(utc(current.month))}`, fmtFlow(current.fpi), 'NSDL: net FPI investment in equity'),
          thisYear.length > 0 && stat(`FPIs, ${thisYear[0].month.slice(0, 4)} so far`, fmtFlow(thisYear.reduce((n, m) => n + m.fpi, 0)), 'NSDL: net FPI investment in equity'),
        ),
        h('p', { className: 'signal' }, h('strong', { text: selling ? 'Outflow. ' : 'Inflow. ' }), story.join(' ')),
        h('div', { className: 'legend' }, h('span', null, h('i', { className: 'swatch bar-in-swatch' }), 'Net buying'), h('span', null, h('i', { className: 'swatch bar-out-swatch' }), 'Net selling')),
        monthly
          ? h(
              'div',
              null,
              h('h5', { className: 'mini-title', text: 'FPIs, monthly (NSDL)' }),
              barChart({
                labels: monthly.map((m) => MONTH.format(utc(m.month))),
                values: monthly.map((m) => m.fpi),
                partial: (i) => !!monthly[i].partial,
                label: `Net FPI investment in Indian equity per month, last ${monthly.length} months`,
                yTick: tick,
                tip: (i) => ({ value: fmtFlow(monthly[i].fpi), label: LONG_MONTH.format(utc(monthly[i].month)), extra: monthly[i].partial ? 'Month so far' : undefined }),
              }),
            )
          : h('p', { className: 'empty', text: 'NSDL’s monthly FPI figures weren’t available in the last refresh.' }),
        dailyCharts(daily),
      ),
      moversPanel(snap, kinds),
    ),
  );
}
