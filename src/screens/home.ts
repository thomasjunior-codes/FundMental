import {
  changeOver,
  median,
  moveOver,
  percentileRank,
  repoView,
  rupeeSignal,
  valuationOf,
  vixMood,
  type Mood,
  type Move,
  type RepoTrend,
  type RupeeSignal,
  type Valuation,
} from '../lib/macro.ts';
import { fmtDate, fmtPct, fmtRupees, todayIST } from '../lib/format.ts';
import { below200, nearLows, type Dip, type LowWindow } from '../lib/screen.ts';
import { isExporter, isVehicle } from '../lib/sectors.ts';
import type { Series, Snapshot, Stock } from '../lib/types.ts';
import { lineChart } from '../ui/chart.ts';
import { fiiDiiCard } from './flows.ts';
import { futureProofCard } from './futureproof.ts';
import { picksCard } from './picks.ts';
import { trendsCard } from './trends.ts';
import { h } from '../ui/dom.ts';
import { card, chip, stat, stockRows, type Direction, type Tone } from '../ui/parts.ts';

const inNum = (v: number, digits = 0) => v.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });

function delta(label: string, change: number | null): HTMLElement {
  return h('div', { className: 'delta' }, h('span', { className: 'delta-label', text: label }), h('strong', { text: change == null ? '–' : fmtPct(change, true) }));
}

const deltas = (series: Series) =>
  h('div', { className: 'deltas' }, delta('1 month', changeOver(series, 30)), delta('3 months', changeOver(series, 91)), delta('1 year', changeOver(series, 364)));

const hero = (value: string, unit: string) =>
  h('div', { className: 'hero' }, h('span', { className: 'hero-value', text: value }), h('span', { className: 'hero-unit', text: unit }));

const signal = (lead: string, text: string) => h('p', { className: 'signal' }, h('strong', { text: `${lead} ` }), text);

function seriesChart(series: Series, label: string, opts: { height?: number; digits: number; prefix?: string; suffix?: string }): HTMLElement {
  const fmt = (v: number, d: number) => `${opts.prefix ?? ''}${inNum(v, d)}${opts.suffix ?? ''}`;
  return lineChart({
    dates: series.dates,
    values: series.values,
    label,
    height: opts.height,
    yTick: (v) => fmt(v, v % 1 ? 1 : 0),
    tip: (i) => ({ value: fmt(series.values[i], opts.digits), label: fmtDate(series.dates[i]) }),
  });
}

const last = (values: number[]) => values[values.length - 1];

// ---------- Nifty valuation ----------

const VALUATION: Record<Valuation, { tone: Tone; chip: string }> = {
  cheap: { tone: 'good', chip: 'Cheap' },
  fair: { tone: 'neutral', chip: 'Fairly valued' },
  expensive: { tone: 'bad', chip: 'Expensive' },
};

function niftyValuationCard(snap: Snapshot): HTMLElement {
  const v = snap.macro.niftyValuation;
  const id = 'nifty-pe';
  if (!v) {
    return card(
      { id, title: 'Nifty 50 valuation', className: 'span-2' },
      h('p', { className: 'empty', text: 'The last refresh couldn’t reach niftyindices.com for Nifty’s PE history. It will try again on the next one.' }),
    );
  }
  const pe = last(v.pe);
  const rank = percentileRank(v.pe, pe);
  const zone = VALUATION[valuationOf(rank)];
  const med = median(v.pe);
  const since = fmtDate(v.dates[0]);
  const repo = snap.macro.repo.current;
  const series = { dates: v.dates, values: v.pe };
  return card(
    { id, title: 'Nifty 50 valuation', badge: chip('level', zone.tone, zone.chip), className: 'span-2' },
    hero(`PE ${pe.toFixed(2)}`, `Cheaper than on ${fmtPct(v.pe.filter((x) => x > pe).length / v.pe.length, false, 0)} of trading days since ${since}`),
    h(
      'div',
      { className: 'stats' },
      stat('Price to book', last(v.pb).toFixed(2)),
      stat('Dividend yield', `${last(v.dy).toFixed(2)}%`),
      stat('Earnings yield', `${(100 / pe).toFixed(2)}%`, '1 ÷ PE: what the Nifty earns per ₹100 invested'),
      stat('Median PE', med.toFixed(1), `Since ${since}`),
      stat('Range', `${Math.min(...v.pe).toFixed(1)}–${Math.max(...v.pe).toFixed(1)}`, `Lowest and highest PE since ${since}`),
    ),
    lineChart({
      dates: series.dates,
      values: series.values,
      label: `Nifty 50 PE since ${since}`,
      xTicks: 'years',
      height: 170,
      reference: { value: med, label: `Median ${med.toFixed(1)}` },
      yTick: (x) => String(x),
      tip: (i) => ({ value: `PE ${v.pe[i].toFixed(2)}`, label: fmtDate(v.dates[i]), extra: `PB ${v.pb[i].toFixed(2)} · Yield ${v.dy[i].toFixed(2)}%` }),
    }),
    v.estimatedAfter
      ? h('p', { className: 'card-note', text: `niftyindices.com last reported on ${fmtDate(v.estimatedAfter)}; later days are estimated from the Nifty’s own moves until the next full refresh.` })
      : '',
    h(
      'p',
      { className: 'card-foot' },
      `PE is what investors pay for each rupee of the Nifty’s yearly earnings. The bottom quarter of its range since ${since} counts as cheap, the top quarter as expensive. `,
      `Its earnings yield of ${(100 / pe).toFixed(2)}% compares with a ${repo.toFixed(2)}% repo rate. History starts in April 2021, when NSE moved to consolidated earnings; earlier figures aren’t comparable.`,
    ),
  );
}

// ---------- Nifty trend and breadth ----------

function niftyTrendCard(snap: Snapshot): HTMLElement {
  const t = snap.macro.nifty;
  const id = 'nifty-trend';
  const withAvg = snap.stocks.filter((s) => s.sma200 != null);
  const above = withAvg.filter((s) => s.close >= (s.sma200 as number)).length;
  const share = withAvg.length ? above / withAvg.length : 0;
  const breadth = h(
    'div',
    { className: 'breadth' },
    h('div', { className: 'breadth-head' }, h('span', { text: 'Stocks in the screen above their 200-day average' }), h('strong', { text: `${above} of ${withAvg.length}` })),
    h('div', { className: 'meter', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(share * 100)), 'aria-label': 'Share of the screen above its 200-day average' },
      h('div', { className: 'meter-fill', style: `width:${(share * 100).toFixed(1)}%` }),
    ),
    h('p', { className: 'muted small', text: share >= 0.5 ? `${fmtPct(share, false, 0)}: most of the screen is in an uptrend.` : `${fmtPct(share, false, 0)}: most of the screen is trading below its long-term average.` }),
  );
  if (!t) return card({ id, title: 'Nifty 50 trend' }, h('p', { className: 'empty', text: 'Nifty prices weren’t available in the last refresh.' }), breadth);

  const close = last(t.close);
  const avg = last(t.sma200);
  const gap = close / avg - 1;
  const up = gap >= 0;
  return card(
    { id, title: 'Nifty 50 trend', badge: up ? chip('up', 'good', 'Above 200-day avg') : chip('down', 'bad', 'Below 200-day avg') },
    hero(inNum(close), `${fmtPct(Math.abs(gap))} ${up ? 'above' : 'below'} its 200-day average of ${inNum(avg)}`),
    lineChart({
      dates: t.dates,
      values: t.close,
      label: 'Nifty 50 and its 200-day average over the last year',
      overlay: { values: t.sma200, name: '200-day average', seriesName: 'Nifty 50' },
      yTick: (v) => inNum(v),
      tip: (i) => ({ value: inNum(t.close[i]), label: fmtDate(t.dates[i]), extra: `200-day average ${inNum(t.sma200[i])}` }),
    }),
    breadth,
  );
}

// ---------- India VIX ----------

const VIX: Record<Mood, { tone: Tone; chip: string; text: string }> = {
  calm: { tone: 'good', chip: 'Calm', text: 'Traders expect small moves. Calm markets rarely put sound companies on sale.' },
  normal: { tone: 'neutral', chip: 'Normal', text: 'Ordinary swings expected. Under 13 is calm; over 20 signals fear.' },
  nervous: { tone: 'bad', chip: 'Nervous', text: 'Fear is high. Sell-offs drag down sound companies too, which is when bargains tend to appear.' },
};

function vixCard(snap: Snapshot): HTMLElement {
  const vix = snap.macro.vix;
  const now = last(vix.values);
  const mood = VIX[vixMood(now ?? 15)];
  return card(
    { id: 'vix', title: 'India VIX', badge: chip('level', mood.tone, mood.chip) },
    hero(now == null ? '–' : now.toFixed(2), 'expected Nifty volatility over the next 30 days, % a year'),
    deltas(vix),
    seriesChart(vix, 'India VIX over the last year', { digits: 2 }),
    signal(`${mood.chip}.`, mood.text),
  );
}

// ---------- Crude ----------

const CRUDE: Record<Move, { dir: Direction; tone: Tone; chip: string; lead: string; text: string }> = {
  up: {
    dir: 'up',
    tone: 'bad',
    chip: 'Rising',
    lead: 'Bad for India.',
    text: 'India imports most of its oil, so dearer crude widens the trade deficit, weakens the rupee and lifts inflation. Hurts fuel retailers, airlines, paints and tyres; helps oil producers.',
  },
  down: {
    dir: 'down',
    tone: 'good',
    chip: 'Falling',
    lead: 'Good for India.',
    text: 'Cheaper imports ease inflation and support the rupee. Helps fuel retailers, airlines, paints and tyres; hurts oil producers.',
  },
  steady: {
    dir: 'flat',
    tone: 'neutral',
    chip: 'Steady',
    lead: 'Neutral.',
    text: 'Crude has moved less than 5% this month. India imports most of its oil, so a big rise would hurt the rupee and inflation.',
  },
};

function crudeCard(snap: Snapshot): HTMLElement {
  const brent = snap.macro.brent;
  const c = CRUDE[moveOver(brent, 30, 0.05)];
  const now = last(brent.values);
  return card(
    { id: 'crude', title: 'Brent crude', badge: chip(c.dir, c.tone, c.chip) },
    hero(now == null ? '–' : `$${now.toFixed(2)}`, 'per barrel'),
    deltas(brent),
    seriesChart(brent, 'Brent crude in US dollars per barrel over the last year', { digits: 2, prefix: '$' }),
    signal(c.lead, c.text),
  );
}

// ---------- Rupee ----------

const RUPEE: Record<RupeeSignal, { dir: Direction; tone: Tone; chip: string; lead: string; text: string }> = {
  'dollar-up': {
    dir: 'up',
    tone: 'good',
    chip: 'Dollar strengthening',
    lead: 'Good for exporters.',
    text: 'Each dollar they earn now converts into more rupees. Watch IT services, software, pharma and textiles.',
  },
  'dollar-down': {
    dir: 'down',
    tone: 'bad',
    chip: 'Dollar weakening',
    lead: 'Bad for exporters.',
    text: 'Each dollar they earn now converts into fewer rupees, squeezing their margins.',
  },
  steady: {
    dir: 'flat',
    tone: 'neutral',
    chip: 'Steady',
    lead: 'Neutral.',
    text: 'The dollar has moved less than 0.5% against the rupee this month, so there is no strong push either way for exporters.',
  },
};

function rupeeCard(snap: Snapshot): HTMLElement {
  const fx = snap.macro.usdinr;
  const sig = RUPEE[rupeeSignal(fx)];
  const exporters = snap.stocks.filter(isExporter);
  const now = last(fx.values);
  return card(
    { id: 'rupee', title: 'Rupee vs dollar', badge: chip(sig.dir, sig.tone, sig.chip) },
    hero(now == null ? '–' : fmtRupees(now, true), 'per US dollar'),
    deltas(fx),
    seriesChart(fx, 'Rupees per US dollar over the last year', { digits: 2, prefix: '₹' }),
    signal(sig.lead, sig.text),
    h('h4', { className: 'sub' }, 'Exporters in the screen ', h('span', { className: 'count', text: exporters.length })),
    stockRows(exporters.map((stock) => ({ stock })), { show: 5, empty: 'No exporters pass the screen right now.' }),
  );
}

// ---------- Repo rate ----------

interface Effect {
  icon: string;
  name: string;
  tone: Tone;
  text: string;
}

const REPO: Record<RepoTrend, { dir: Direction; tone: Tone; chip: string; effects: Effect[] }> = {
  down: {
    dir: 'down',
    tone: 'good',
    chip: 'Falling',
    effects: [
      { icon: '🚗', name: 'Vehicles', tone: 'good', text: 'Cheaper car, two-wheeler and tractor loans lift sales, so vehicle stocks tend to gain.' },
      { icon: '📄', name: 'Bonds', tone: 'good', text: 'Bond prices rise as yields fall, so bonds you already hold gain value.' },
      { icon: '🪙', name: 'Gold', tone: 'good', text: 'Gold tends to rise: deposits and bonds pay less, so holding gold costs less.' },
    ],
  },
  up: {
    dir: 'up',
    tone: 'bad',
    chip: 'Rising',
    effects: [
      { icon: '🚗', name: 'Vehicles', tone: 'bad', text: 'Costlier vehicle loans can slow sales, a headwind for vehicle stocks.' },
      { icon: '📄', name: 'Bonds', tone: 'bad', text: 'Bond prices fall as yields rise, so bonds you already hold lose value.' },
      { icon: '🪙', name: 'Gold', tone: 'bad', text: 'Gold tends to soften: deposits and bonds pay more, so holding gold costs more.' },
    ],
  },
  hold: {
    dir: 'flat',
    tone: 'neutral',
    chip: 'On hold',
    effects: [
      { icon: '🚗', name: 'Vehicles', tone: 'neutral', text: 'Loan rates are steady: no fresh push for vehicle sales either way.' },
      { icon: '📄', name: 'Bonds', tone: 'neutral', text: 'Bond prices move on what traders expect RBI to do next.' },
      { icon: '🪙', name: 'Gold', tone: 'neutral', text: 'No push from rates; gold follows the dollar and global demand.' },
    ],
  },
};

const REPO_CHART_FROM = '2022-01-01';

/** The repo rate as a step series from REPO_CHART_FROM to today. */
function repoSeries(history: { date: string; rate: number }[], current: number, today: string): Series {
  const before = history.filter((c) => c.date <= REPO_CHART_FROM).at(-1);
  const changes = history.filter((c) => c.date > REPO_CHART_FROM);
  const points = [...(before ? [{ date: REPO_CHART_FROM, rate: before.rate }] : []), ...changes, { date: today, rate: current }];
  return { dates: points.map((p) => p.date), values: points.map((p) => p.rate) };
}

function repoCard(snap: Snapshot): HTMLElement {
  const { current, history } = snap.macro.repo;
  const today = todayIST();
  const view = repoView(history, current, today);
  const style = REPO[view.trend];
  const series = repoSeries(history, current, today);
  const vehicles = snap.stocks.filter(isVehicle);
  const lastText = view.last
    ? `${view.last.bps > 0 ? 'Raised' : 'Cut'} by ${fmtPct(Math.abs(view.last.bps) / 10_000, false, 2)} on ${fmtDate(view.last.date)}`
    : '';

  return card(
    { id: 'repo', title: 'RBI repo rate', badge: chip(style.dir, style.tone, style.chip) },
    hero(`${current.toFixed(2)}%`, lastText),
    lineChart({
      dates: series.dates,
      values: series.values,
      step: true,
      xTicks: 'years',
      label: `RBI repo rate since ${fmtDate(REPO_CHART_FROM)}`,
      yTick: (v) => `${v}%`,
      tip: (i) => ({
        value: `${series.values[i].toFixed(2)}%`,
        label: i === series.dates.length - 1 ? 'today' : `from ${fmtDate(series.dates[i])}`,
      }),
    }),
    h(
      'ul',
      { className: 'effects' },
      style.effects.map((e) =>
        h(
          'li',
          { className: `effect ${e.tone}` },
          h('span', { className: 'effect-icon', 'aria-hidden': 'true', text: e.icon }),
          h('div', null, h('strong', { text: e.name }), ' ', e.text),
        ),
      ),
    ),
    h('h4', { className: 'sub' }, 'Vehicle stocks in the screen ', h('span', { className: 'count', text: vehicles.length })),
    stockRows(vehicles.map((stock) => ({ stock })), { show: 5, empty: 'No vehicle stocks pass the screen right now.' }),
  );
}

// ---------- Gold ----------

const GOLD: Record<Move, { dir: Direction; chip: string }> = {
  up: { dir: 'up', chip: 'Rising' },
  down: { dir: 'down', chip: 'Falling' },
  steady: { dir: 'flat', chip: 'Steady' },
};

function goldCard(snap: Snapshot): HTMLElement {
  const gold = snap.macro.gold;
  const g = GOLD[moveOver(gold, 91, 0.03)];
  const now = last(gold.values);
  const rates = REPO[repoView(snap.macro.repo.history, snap.macro.repo.current, todayIST()).trend].effects[2];
  return card(
    { id: 'gold', title: 'Gold', badge: chip(g.dir, 'neutral', `${g.chip} over 3 months`) },
    hero(now == null ? '–' : fmtRupees(now), 'per 10 g, international price before Indian duties'),
    deltas(gold),
    seriesChart(gold, 'Gold in rupees per 10 grams over the last year', { digits: 0, prefix: '₹' }),
    signal('Rates and gold.', `${rates.text} Gold also tends to rise when the rupee weakens or markets turn nervous.`),
  );
}

// ---------- 200-day average ----------

const dipRows = (dips: Dip[]) => dips.map((d) => ({ stock: d.stock, metric: fmtPct(d.gap) }));

function dmaCard(stocks: Stock[]): HTMLElement {
  const dips = below200(stocks);
  return card(
    { id: 'below-200', title: 'Below 200-day average', count: dips.length, note: 'Last close under the average close of the last 200 sessions. Furthest below first.' },
    stockRows(dipRows(dips), { metricLabel: 'vs 200 DMA', show: 12, empty: 'Every stock in the screen is above its 200-day average.' }),
  );
}

// ---------- Lows ----------

const WITHIN_CHOICES = [0.01, 0.03, 0.05] as const;
const WITHIN_KEY = 'fm.within';

function savedWithin(): number {
  try {
    const v = Number(localStorage.getItem(WITHIN_KEY));
    if ((WITHIN_CHOICES as readonly number[]).includes(v)) return v;
  } catch {
    /* storage blocked: use the default */
  }
  return 0.03;
}

const LOW_TITLES: Record<LowWindow, { title: string; span: string; note: string }> = {
  52: { title: '52-week lows', span: 'a year', note: '' },
  26: { title: '26-week lows', span: '6 months', note: 'Not already near their 52-week low.' },
  4: { title: '4-week lows', span: '4 weeks', note: 'Fresh dips: not near their 26- or 52-week low.' },
};

function lowCards(stocks: Stock[], within: number): HTMLElement[] {
  const lows = nearLows(stocks, within);
  return ([52, 26, 4] as const).map((w) => {
    const t = LOW_TITLES[w];
    return card(
      { id: `low-${w}`, title: t.title, count: lows[w].length, note: `Closing within ${fmtPct(within, false, 0)} of the lowest price in ${t.span}. ${t.note}` },
      stockRows(dipRows(lows[w]), { metricLabel: 'Above low', empty: `No stock in the screen is this close to its ${w}-week low.` }),
    );
  });
}

function lowsSection(stocks: Stock[]): HTMLElement {
  let within = savedWithin();
  const grid = h('div', { className: 'grid grid-3' }, lowCards(stocks, within));
  const buttons = WITHIN_CHOICES.map((v) => h('button', { type: 'button', 'aria-pressed': String(v === within), text: fmtPct(v, false, 0) }));
  buttons.forEach((b, i) =>
    b.addEventListener('click', () => {
      within = WITHIN_CHOICES[i];
      try {
        localStorage.setItem(WITHIN_KEY, String(within));
      } catch {
        /* not remembered; fine */
      }
      buttons.forEach((o, j) => o.setAttribute('aria-pressed', String(i === j)));
      grid.replaceChildren(...lowCards(stocks, within));
    }),
  );
  return h(
    'section',
    { className: 'section' },
    h(
      'div',
      { className: 'section-head' },
      h('h2', { text: 'Stocks near their lows' }),
      h('div', { className: 'filter' }, h('span', { className: 'filter-label', text: 'Within' }), h('div', { className: 'seg', role: 'group', 'aria-label': 'How close to the low' }, buttons)),
    ),
    grid,
  );
}

export function homeScreen(snap: Snapshot): HTMLElement {
  return h(
    'div',
    { className: 'screen' },
    h('section', { className: 'section' }, h('div', { className: 'grid grid-3' }, picksCard(snap), futureProofCard(snap))),
    h(
      'section',
      { className: 'section' },
      h('div', { className: 'section-head' }, h('h2', { text: 'Market and economy' })),
      h(
        'div',
        { className: 'grid grid-3' },
        niftyValuationCard(snap),
        niftyTrendCard(snap),
        fiiDiiCard(snap),
        vixCard(snap),
        crudeCard(snap),
        goldCard(snap),
        repoCard(snap),
        rupeeCard(snap),
        dmaCard(snap.stocks),
      ),
    ),
    lowsSection(snap.stocks),
    h(
      'section',
      { className: 'section' },
      h('div', { className: 'section-head' }, h('h2', { text: 'On Google this week' })),
      h('div', { className: 'grid grid-3' }, trendsCard(snap)),
    ),
  );
}
