import { drawdownSeries, performance, type Performance, type Period } from '../src/fund/report.ts';
import type { NavRow } from '../src/types.ts';
import { addDays } from '../src/util.ts';
import { lineChart } from '../../src/ui/chart.ts';
import { h } from '../../src/ui/dom.ts';
import { card, chip } from '../../src/ui/parts.ts';
import { pctAxis, RANGES, spanDays, ticksFor, windowOf, type Range } from './range.ts';
import type { InvestData } from './types.ts';
import { axisRs, dataTable, fmtDate, moveChip, note, num, pct, periodName, plural, rs, signed, signedRs, stats } from './ui.ts';

type Mode = 'live' | 'back';

/** A point on the chart: the fund's value and the index fund's on one day. */
interface Pt {
  date: string;
  fund: number;
  bench: number;
}

interface Source {
  pts: Pt[];
  /** The whole-record figures, where they were worked out from daily values. */
  perf: Performance | null;
  periods: Period[];
  periodLabel: string;
  /** One point a trading day (the live record), not a point a week (the back-test's chart). */
  daily: boolean;
  /** The live fund's opening day. */
  opened?: string;
  startCash: number;
}

const REGIME: Record<string, string> = { 'risk-on': 'Risk-on', neutral: 'Neutral', 'risk-off': 'Risk-off' };
const RANGE_HINT: Record<Range, string> = { '1W': 'The last 7 days', '1M': 'The last month', '1Y': 'The last year', YTD: 'The year so far', All: 'Everything since the start' };
/** Volatility, risk-adjusted return and capture only mean something once there are a few weeks of daily values. */
const ENOUGH_DAYS = 22;

function sourceFor(d: InvestData, mode: Mode): Source | null {
  if (mode === 'back' && d.backtest) {
    const b = d.backtest;
    return { pts: b.nav.dates.map((date, i) => ({ date, fund: b.nav.fund[i], bench: b.nav.bench[i] })), perf: b.performance, periods: b.years, periodLabel: 'Year by year', daily: false, startCash: b.startCash };
  }
  if (!d.fund) return null;
  const f = d.fund;
  // The record begins from the money the fund started with, before its first costs, so both lines start together.
  const start: Pt = { date: addDays(f.startDate, -1), fund: f.startCash, bench: f.startCash };
  return { pts: [start, ...f.rows.map((r) => ({ date: r.date, fund: r.nav, bench: r.bench }))], perf: f.performance, periods: f.months, periodLabel: 'Month by month', daily: true, opened: f.startDate, startCash: f.startCash };
}

const asRows = (pts: Pt[]): NavRow[] => pts.map((p) => ({ date: p.date, nav: p.fund, cash: 0, exposure: 0, bench: p.bench }));

/** The chart and the figures under it, for the live fund or for the back-test, over one window of time. */
function comparison(d: InvestData, mode: Mode, range: Range): HTMLElement {
  const src = sourceFor(d, mode);
  const out = h('div', { className: 'im-stack' });
  if (!src || src.pts.length < 2) {
    out.append(h('p', { className: 'muted empty', text: 'There is nothing to draw yet. Switch to the back-test to see how the same rules did in the past.' }));
    return out;
  }
  const w = windowOf(src.pts.map((p) => p.date), range);
  const pts = src.pts.slice(w.start);
  const dates = pts.map((p) => p.date);
  const base = pts[0];
  // The whole record in rupees (growth of the starting money); a shorter window as percent change from where it began.
  const money = mode === 'back' && range === 'All';
  const fv = pts.map((p) => (money ? p.fund : p.fund / base.fund - 1));
  const bv = pts.map((p) => (money ? p.bench : p.bench / base.bench - 1));
  const all = [...fv, ...bv];
  const span = Math.max(...all) - Math.min(...all);
  const atStart = (i: number) => src.opened != null && w.start === 0 && i === 0;

  out.append(
    lineChart({
      dates,
      values: fv,
      overlay: { values: bv, name: 'Index fund (Nifty 50 BeES, dividends reinvested)', seriesName: 'investMental fund' },
      label: `The fund against an index fund that started with the same money, ${fmtDate(dates[0])} to ${fmtDate(dates.at(-1)!)}`,
      height: 260,
      xTicks: ticksFor(spanDays(dates)),
      yTick: money ? axisRs : pctAxis(span),
      tip: (i) => {
        const p = pts[i];
        if (atStart(i)) return { value: `Start ${rs(src.startCash)}`, label: `The day before ${fmtDate(src.opened!)}`, extra: 'Both begin with the same money, before any costs' };
        const gap = money ? p.fund / p.bench - 1 : fv[i] - bv[i];
        return {
          value: money ? `Fund ${rs(p.fund)}` : `Fund ${pct(fv[i], true, 2)} (${rs(p.fund)})`,
          label: fmtDate(p.date),
          extra: `Index fund ${money ? rs(p.bench) : `${pct(bv[i], true, 2)} (${rs(p.bench)})`} · fund ${pct(Math.abs(gap), false, 2)}${money ? '' : ' points'} ${gap >= 0 ? 'ahead' : 'behind'}`,
        };
      },
    }),
  );
  if (!w.complete) {
    out.append(note(`The record only goes back to ${fmtDate(src.opened ?? dates[0])}, so ${range} shows everything so far (${plural(Math.max(0, pts.length - 1), 'day')}). It fills in as days pass.`));
  } else if (src.daily && pts.length <= 3) {
    out.append(note(`The live fund opened on ${fmtDate(src.opened!)}. The chart grows by a point every trading day; use 1W once a week has passed.`));
  }
  if (mode === 'back') {
    out.append(note('A back-test, not a track record: the same rules replayed over 2012–2026 with a simulated ₹5,00,000. It uses today’s Nifty 200 members, so it flatters the result; the “What it has learned” tab says by how much.'));
  }

  // Figures for the window: from the daily values when there are some, else the saved whole-record ones.
  const useSaved = mode === 'back' && range === 'All';
  const p: Performance | null = useSaved ? src.perf : src.daily && pts.length >= 2 ? performance(asRows(pts)) : null;
  const enough = !!p && (useSaved || pts.length >= ENOUGH_DAYS);
  if (p) {
    const row = (label: string, a: string, b: string, hint?: string) => ({ label, a, b, hint });
    const rows = [
      row('Total return', pct(p.fund.totalReturn, true, 2), pct(p.bench.totalReturn, true, 2)),
      ...(p.fund.cagr != null ? [row('Per year (compound)', pct(p.fund.cagr, true), pct(p.bench.cagr, true), 'Shown once there is a year of history')] : []),
      row('Worst fall from a peak', pct(p.fund.maxDrawdown, false, 2), pct(p.bench.maxDrawdown, false, 2), 'The biggest drop from a high to a later low'),
      ...(enough
        ? [
            row('Ups and downs (a year)', pct(p.fund.volatility), pct(p.bench.volatility), 'Annualised volatility of daily returns'),
            row('Return per unit of risk', num(p.fund.sharpe), num(p.bench.sharpe), 'Sharpe ratio, against a 5% cash rate'),
          ]
        : []),
      ...(src.daily ? [row('Best day', pct(p.fund.bestDay, true, 2), pct(p.bench.bestDay, true, 2)), row('Worst day', pct(p.fund.worstDay, false, 2), pct(p.bench.worstDay, false, 2))] : []),
    ];
    const lead = p.excess * 100;
    out.append(
      h(
        'div',
        { className: 'im-two' },
        dataTable(
          [
            { head: '', cell: (r) => h('span', { title: r.hint, text: r.label }) },
            { head: 'Fund', cell: (r) => h('strong', { text: r.a }), num: true },
            { head: 'Index fund', cell: (r) => r.b, num: true },
          ],
          rows,
          { empty: '', label: 'Fund and index fund compared' },
        ),
        stats([
          { label: 'Ahead of the index fund by', value: signed(p.excess, `${lead > 0 ? '+' : lead < 0 ? '−' : ''}${Math.abs(lead).toFixed(Math.abs(lead) < 10 ? 2 : 0)} points`), hint: 'Total return minus the index fund’s, over this period, in percentage points' },
          ...(enough
            ? [
                { label: 'Beta', value: num(p.beta), hint: 'How much the fund moves for each 1% the index fund moves. Under 1 means calmer.' },
                { label: 'Gains caught when the index rises', value: pct(p.upCapture, false, 0), hint: 'Share of the index fund’s up-day moves the fund captured' },
                { label: 'Losses taken when it falls', value: pct(p.downCapture, false, 0), hint: 'Share of the index fund’s down-day moves the fund took' },
                { label: 'Days it beat the index fund', value: pct(p.hitDays, false, 0) },
              ]
            : []),
          { label: 'Period', value: `${fmtDate(p.start)} to ${fmtDate(p.end)}` },
        ]),
      ),
    );
  } else if (pts.length >= 2) {
    // A window of the back-test's weekly chart: only the plain figures are honest from weekly points.
    const f = pts.at(-1)!.fund / base.fund - 1;
    const b = pts.at(-1)!.bench / base.bench - 1;
    const fd = Math.min(0, ...drawdownSeries(pts.map((x) => x.fund)));
    const bd = Math.min(0, ...drawdownSeries(pts.map((x) => x.bench)));
    out.append(
      dataTable(
        [
          { head: '', cell: (r) => r[0] },
          { head: 'Fund', cell: (r) => h('strong', { text: r[1] }), num: true },
          { head: 'Index fund', cell: (r) => r[2], num: true },
        ],
        [
          ['Total return', pct(f, true), pct(b, true)],
          ['Worst fall from a peak', pct(fd), pct(bd)],
        ],
        { empty: '', label: 'Fund and index fund compared' },
      ),
    );
  }

  if (pts.length >= 3) out.append(drawdowns(pts, dates));
  if (range === 'All' && src.periods.length) out.append(periods(src));
  return out;
}

/** The fall from the latest peak within the window, for both. */
function drawdowns(pts: Pt[], dates: string[]): HTMLElement {
  const fundDd = drawdownSeries(pts.map((p) => p.fund));
  const benchDd = drawdownSeries(pts.map((p) => p.bench));
  const wrap = h('div', { className: 'im-stack' });
  wrap.append(
    h('h4', { className: 'im-sub', text: 'How far below its peak each stood' }),
    lineChart({
      dates,
      values: fundDd,
      overlay: { values: benchDd, name: 'Index fund', seriesName: 'investMental fund' },
      label: 'Fall from the latest peak, fund and index fund',
      height: 150,
      xTicks: ticksFor(spanDays(dates)),
      yTick: pctAxis(Math.abs(Math.min(...fundDd, ...benchDd))),
      tip: (i) => ({ value: `Fund ${pct(fundDd[i], false, 2)}`, label: fmtDate(dates[i]), extra: `Index fund ${pct(benchDd[i], false, 2)}` }),
    }),
  );
  return wrap;
}

function periods(s: Source): HTMLElement {
  return h(
    'div',
    null,
    h('h4', { className: 'im-sub', text: s.periodLabel }),
    dataTable(
      [
        { head: 'Period', cell: (p) => (p.partial ? `${periodName(p.label)} (part)` : periodName(p.label)) },
        { head: 'Fund', cell: (p) => signed(p.fund, pct(p.fund, true)), num: true },
        { head: 'Index fund', cell: (p) => signed(p.bench, pct(p.bench, true)), num: true },
        { head: 'Difference', cell: (p) => signed(p.fund - p.bench, pct(p.fund - p.bench, true)), num: true },
      ],
      [...s.periods].reverse(),
      { empty: '', limit: 8, label: s.periodLabel },
    ),
  );
}

/** If the market fell, roughly what the fund would lose, from the back-test's beta scaled to today's exposure. */
function stress(d: InvestData): HTMLElement | null {
  const f = d.fund;
  const b = d.backtest;
  if (!f || !b?.performance.beta || !b.trades.averageExposure) return null;
  const exposure = f.nav ? 1 - f.cash / f.nav : 0;
  const nowExposure = Math.max(exposure, d.brain?.macro.exposure ?? exposure);
  const beta = b.performance.beta * (nowExposure / b.trades.averageExposure);
  const shocks = [-0.05, -0.1, -0.2, -0.3];
  return card(
    { id: 'invest-stress', title: 'If the market fell', note: `A rough guide, not a forecast. The fund moved ${num(b.performance.beta)}× the index fund in the back-test, when it held ${pct(b.trades.averageExposure, false, 0)} in shares on average; it aims for ${pct(d.brain?.macro.exposure ?? nowExposure, false, 0)} now, so the scaled figure is about ${num(beta)}×. Stops and moves to cash can make a real fall milder or, in a gap, worse.` },
    dataTable(
      [
        { head: 'Nifty falls', cell: (x) => pct(x, true, 0) },
        { head: 'Fund, about', cell: (x) => signed(x * beta, pct(x * beta, true)), num: true },
        { head: 'In rupees', cell: (x) => signed(x * beta, signedRs(x * beta * f.nav)), num: true },
      ],
      shocks,
      { empty: '', label: 'What a market fall would cost the fund' },
    ),
  );
}

export function overviewTab(d: InvestData): HTMLElement {
  const f = d.fund;
  const el = h('div', { className: 'im-stack' });
  if (!f) {
    el.append(card({ id: 'invest-nodata', title: 'No fund data yet' }, h('p', { text: 'The fund has not run yet. Run npm run invest, then reload.' })));
    return el;
  }
  const last = f.rows.at(-1);
  const prev = f.rows.at(-2);
  const sinceStart = f.nav / f.startCash - 1;
  const benchNow = last?.bench ?? f.startCash;
  const benchSince = benchNow / f.startCash - 1;
  const ahead = f.nav - benchNow;
  const day = prev ? f.nav / prev.nav - 1 : 0;
  const m = d.brain?.macro;

  el.append(
    card(
      { id: 'invest-hero', title: 'The fund today', badge: m ? chip(m.regime === 'risk-on' ? 'up' : m.regime === 'risk-off' ? 'down' : 'level', m.regime === 'risk-on' ? 'good' : m.regime === 'risk-off' ? 'bad' : 'neutral', `${REGIME[m.regime] ?? m.regime} · ${pct(d.brain?.exposure.final ? d.brain.exposure.final / 100 : m.exposure, false, 0)} in shares`) : undefined },
      h(
        'div',
        { className: 'im-hero' },
        h('div', null, h('span', { className: 'stat-label', text: `Simulated value on ${fmtDate(f.asOf)}` }), h('div', { className: 'hero-value', text: rs(f.nav) })),
        h('div', null, h('span', { className: 'stat-label', text: 'Since it opened' }), h('div', null, moveChip(sinceStart, pct(sinceStart, true)), ' ', h('span', { className: 'muted', text: `from ${rs(f.startCash)} on ${fmtDate(f.startDate)}` }))),
        h('div', null, h('span', { className: 'stat-label', text: 'Same money in the index fund' }), h('div', null, h('strong', { text: rs(benchNow) }), ' ', moveChip(benchSince, pct(benchSince, true)))),
        h('div', null, h('span', { className: 'stat-label', text: 'Fund vs index fund' }), h('div', null, moveChip(ahead, `${signedRs(ahead)} ${ahead >= 0 ? 'ahead' : 'behind'}`))),
        prev && h('div', null, h('span', { className: 'stat-label', text: 'Last day' }), h('div', null, moveChip(day, pct(day, true, 2)))),
      ),
      h('p', { className: 'card-note im-note', text: `Simulation only: no real money, no broker. ${f.execution === 'session' ? 'Every trade is a pretend one, placed once a day in the afternoon session (about 3:00 pm India time, before the 3:30 pm close) at the live price' : 'Every trade is a pretend one at the next day’s opening price'}, with real Indian charges, so the figures can be compared honestly with an index fund.${f.provisional ? ` Right now the prices are live (as of ${new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(f.pricesAt))} IST), so today’s value is restated with the closing prices tonight.` : ''}` }),
    ),
  );

  // The live record starts the day the fund opened; the back-test is one tap away. Ranges: a week, a month, a year,
  // the year so far, or everything. A range longer than the record shows what there is.
  const holder = h('div');
  const hasBack = !!d.backtest;
  let mode: Mode = 'live';
  let range: Range = 'All';
  const modeButtons = (['live', 'back'] as Mode[]).map((k) =>
    h('button', { type: 'button', 'aria-pressed': String(k === mode), title: k === 'live' ? `The fund as it has run since ${fmtDate(f.startDate)}` : 'The same rules replayed over 2012–2026', text: k === 'live' ? 'Live' : 'Back-test' }),
  );
  const rangeButtons = RANGES.map((r) => h('button', { type: 'button', 'aria-pressed': String(r === range), title: RANGE_HINT[r], text: r }));
  const draw = () => {
    holder.replaceChildren(comparison(d, mode, range));
    modeButtons.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0 ? 'live' : 'back') === mode)));
    rangeButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(RANGES[i] === range)));
  };
  modeButtons.forEach((b, i) =>
    b.addEventListener('click', () => {
      mode = i === 0 ? 'live' : 'back';
      draw();
    }),
  );
  rangeButtons.forEach((b, i) =>
    b.addEventListener('click', () => {
      range = RANGES[i];
      draw();
    }),
  );
  draw();
  el.append(
    card(
      { id: 'invest-compare', title: 'Fund against the index fund', badge: hasBack ? h('div', { className: 'seg seg-sm', role: 'group', 'aria-label': 'Which record to show' }, modeButtons) : undefined },
      h('div', { className: 'seg seg-sm im-ranges', role: 'group', 'aria-label': 'How much time to show' }, rangeButtons),
      holder,
    ),
  );

  const risk = stress(d);
  if (risk) el.append(risk);

  const journal = [...f.journal].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  if (journal.length) {
    el.append(
      card(
        { id: 'invest-journal', title: 'Fund manager’s notes', note: 'Written by the fund each day from its own decisions: what it saw, what it decided and why.' },
        ...journal.map((j) => h('article', { className: 'im-journal' }, h('h4', { text: j.title }), h('ul', null, ...j.bullets.map((b) => h('li', { text: b }))))),
      ),
    );
  }
  return el;
}
