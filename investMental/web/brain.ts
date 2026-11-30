import { FEATURES } from '../src/brain/forecast.ts';
import { h } from '../../src/ui/dom.ts';
import { card, chip } from '../../src/ui/parts.ts';
import type { InvestData } from './types.ts';
import { bar, dataTable, fmtDate, note, num, pct, plural, signed, stats, tag } from './ui.ts';

function intro(): HTMLElement {
  return card(
    { id: 'invest-brain-how', title: 'How it learns', startFolded: true },
    h(
      'ol',
      { className: 'im-how' },
      h('li', null, h('strong', { text: 'The playbook. ' }), 'Over 15 years of prices it finds the days when something happened (oil jumped, the rupee slid, Wall Street fell, the RBI changed its rate, a Budget, an election result…) and measures what the Nifty and each industry did over the next day, week and month. Each lesson is shrunk when there are few examples and counted only if it is statistically clear, then used to nudge how much it holds in shares and which industries it favours.'),
      h('li', null, h('strong', { text: 'The macro forecast. ' }), 'It describes today by nine readings (trend, volatility, the rupee, oil, US yields, the dollar, Wall Street…), finds the past days that looked most alike, and looks at what the market did next. It is tested on days it had never seen. It only moves the fund if it has beaten chance in those tests; until then it is shown but ignored.'),
      h('li', null, h('strong', { text: 'The news. ' }), 'Each run it reads the day’s headlines, notes which events they report and how the market did afterwards, and keeps that log. As cases build up, the fund learns from the news itself in the same way. It starts empty and fills in with time.'),
      h('li', null, h('strong', { text: 'No hindsight. ' }), 'Every lesson on a given day uses only what had happened by then. A test in the code changes all future prices and checks that nothing in the past moves.'),
    ),
  );
}

function playbook(d: InvestData): HTMLElement | null {
  const b = d.brain?.brain;
  if (!b) return null;
  const active = new Set(b.active.map((a) => a.type));
  const rows = [...b.playbook].sort((a, b2) => Number(active.has(b2.type)) - Number(active.has(a.type)) || Math.abs(b2.effect) - Math.abs(a.effect) || b2.n - a.n);
  return card(
    {
      id: 'invest-playbook',
      title: 'What past events did to the market',
      count: rows.length,
      note: `The Nifty’s ordinary 20-day return so far is ${pct(b.baseline20, true)}; “Vs normal” is how much better or worse than that the month after each event was. “It acts on” is the part it trusts after allowing for small samples and chance.`,
    },
    dataTable(
      [
        { head: 'Event', cell: (s) => h('div', null, h('strong', { text: s.label }), active.has(s.type) ? ' ' : '', active.has(s.type) ? tag('in force', undefined, 'good') : '', h('div', { className: 'muted im-small', text: s.meaning })), className: 'im-event' },
        { head: 'Cases', cell: (s) => String(s.n), num: true, hint: 'Times it has happened, with the following month fully known' },
        { head: 'Next day', cell: (s) => (s.mean1 == null ? '–' : signed(s.mean1, pct(s.mean1, true, 2))), num: true },
        { head: 'Next week', cell: (s) => (s.mean5 == null ? '–' : signed(s.mean5, pct(s.mean5, true))), num: true },
        { head: 'Next month', cell: (s) => (s.mean20 == null ? '–' : signed(s.mean20, pct(s.mean20, true))), num: true },
        { head: 'Vs normal', cell: (s) => (s.excess20 == null ? '–' : signed(s.excess20, pct(s.excess20, true))), num: true },
        { head: 'Up months', cell: (s) => (s.hit20 == null ? '–' : pct(s.hit20, false, 0)), num: true, hint: 'Share of cases followed by a rising month' },
        { head: 'Clear?', cell: (s) => (s.t20 == null ? '–' : h('span', { title: 'A t-statistic: 2 or more means the result is unlikely to be luck', text: `t ${num(s.t20, 1)}` })), num: true },
        { head: 'It acts on', cell: (s) => (!s.usable ? tag('too few cases') : Math.abs(s.effect) < 0.0005 ? tag('too weak') : signed(s.effect, pct(s.effect, true))), num: true },
        { head: 'Industries that reacted most', cell: (s) => (s.sectors.length ? s.sectors.slice(0, 2).map((x) => `${x.label} ${pct(x.excess, true)}`).join(', ') : '–'), className: 'im-dim im-wide' },
      ],
      rows,
      { empty: 'No events found yet.', label: 'What past events did to the market' },
    ),
  );
}

function forecast(d: InvestData): HTMLElement | null {
  const f = d.brain?.brain.forecast;
  if (!f) return null;
  const p = f.prediction;
  const k = f.skill;
  const maxQ = Math.max(0.01, ...k.quartiles.map(Math.abs));
  const verdict =
    k.trust > 0
      ? chip('up', 'good', `Trusted at ${Math.round(k.trust * 100)}%`)
      : chip('level', 'neutral', 'Not trusted yet');
  return card(
    {
      id: 'invest-forecast',
      title: 'Where the market may go next',
      badge: verdict,
      note: `Looking at the ${p.k} past days that looked most like today. ${k.trust > 0 ? `It has predicted unseen days better than chance, so it moves the fund by ${f.pts} points.` : 'It has not yet predicted unseen days better than chance, so it is shown here but does not move the fund.'}`,
    },
    h(
      'div',
      { className: 'im-two' },
      h(
        'div',
        null,
        stats([
          { label: 'Next month rose after', value: `${pct(p.pUp21, false, 0)} of look-alike days`, hint: 'Look-alike days are those with the most similar readings, one per fortnight at most' },
          { label: 'Usually', value: pct(p.baseUp21, false, 0), hint: 'The share of all past months that rose' },
          { label: 'Average next month', value: signed(p.mean21, pct(p.mean21, true)) },
          { label: 'Average next 3 months', value: signed(p.mean63, pct(p.mean63, true)) },
        ]),
        h('h4', { className: 'im-sub', text: 'Closest look-alike days' }),
        dataTable(
          [
            { head: 'Day', cell: (a) => fmtDate(a.date) },
            { head: 'Likeness', cell: (a) => num(a.distance, 1), num: true, hint: 'Distance in standard deviations: smaller is closer' },
            { head: 'Next month', cell: (a) => signed(a.fwd21, pct(a.fwd21, true)), num: true },
            { head: 'Next 3 months', cell: (a) => signed(a.fwd63, pct(a.fwd63, true)), num: true },
          ],
          p.analogs,
          { empty: '', label: 'Closest look-alike days' },
        ),
      ),
      h(
        'div',
        null,
        h('h4', { className: 'im-sub', text: 'What today looks like (against the usual)' }),
        h(
          'ul',
          { className: 'im-z' },
          ...FEATURES.map((ft, i) => h('li', null, h('span', { text: ft.label }), bar(p.z[i] ?? 0, 3, { label: `${ft.label}: ${num(p.z[i] ?? 0, 1)} standard deviations from usual` }), h('em', { text: `${(p.z[i] ?? 0) > 0 ? '+' : ''}${num(p.z[i] ?? 0, 1)}` }))),
        ),
        h('h4', { className: 'im-sub', text: 'Has it been right on days it had not seen?' }),
        k.n < 30
          ? h('p', { className: 'muted', text: `Only ${k.n} tests so far; it needs 30 before it is judged.` })
          : h(
              'div',
              null,
              stats([
                { label: 'Tests', value: k.n.toLocaleString('en-IN') },
                { label: 'Rank correlation', value: num(k.ic, 2), hint: 'How well its ranking of days matched what followed. 0 is chance; it needs 0.05 or more.' },
                { label: 'Sure it is not luck', value: `${num(k.z, 1)} σ`, hint: 'It needs 1.5 or more' },
                { label: 'Right on direction', value: pct(k.hit, false, 0), hint: 'The share of its up-or-down calls that were right' },
                { label: 'Always saying “up”', value: pct(k.baseHit, false, 0), hint: 'What a forecast that never changed its mind would have scored' },
              ]),
              h('p', { className: 'muted im-small', text: 'Average month that followed, from its lowest quarter of forecasts to its highest:' }),
              h('ul', { className: 'im-z' }, ...k.quartiles.map((q, i) => h('li', null, h('span', { text: ['Lowest', 'Second', 'Third', 'Highest'][i] }), bar(q, maxQ, { label: `${['Lowest', 'Second', 'Third', 'Highest'][i]} quarter of forecasts: ${pct(q, true)}` }), h('em', { text: pct(q, true) })))),
              note('If the forecast had skill, those four bars would climb from left to right. Until they do, it stays on the sidelines.'),
            ),
      ),
    ),
  );
}

function live(d: InvestData): HTMLElement | null {
  const b = d.brain;
  if (!b) return null;
  const s = b.sentimentSkill;
  return card(
    { id: 'invest-live', title: 'Learning from the news as it happens', count: b.live.length, note: 'Each day’s news is logged. When an event shows up in the news, the market’s next 5 and 20 days are measured once they exist. This starts empty and grows daily; it only moves the fund once an event has enough cases and a clear effect.' },
    b.live.length
      ? dataTable(
          [
            { head: 'Event in the news', cell: (l) => l.label },
            { head: 'First seen', cell: (l) => (l.firstSeen ? fmtDate(l.firstSeen) : '–') },
            { head: 'Occasions', cell: (l) => String(l.n), num: true },
            { head: 'Next week', cell: (l) => (l.mean5 == null ? 'waiting' : signed(l.mean5, pct(l.mean5, true))), num: true },
            { head: 'Next month', cell: (l) => (l.mean20 == null ? 'waiting' : signed(l.mean20, pct(l.mean20, true))), num: true },
            { head: 'It acts on', cell: (l) => (l.usable ? signed(l.effect, pct(l.effect, true)) : tag('too few cases')), num: true },
          ],
          b.live,
          { empty: '', label: 'Events learned from the news' },
        )
      : h('p', { className: 'muted', text: 'Nothing logged yet. The first lessons appear after the first events have been followed by a full week.' }),
    h('p', { className: 'muted im-small', text: s.corr == null ? `News mood against the next week: ${s.n} days logged; it is judged once there are 30.` : `News mood against the Nifty’s next week: correlation ${num(s.corr, 2)} over ${plural(s.n, 'day')}. Shown for interest; it does not move the fund.` }),
  );
}

function backtest(d: InvestData): HTMLElement | null {
  const b = d.backtest;
  if (!b) return null;
  const p = b.performance;
  const live = b.variants[0];
  const maxC = Math.max(...b.variants.map((v) => v.cagr));
  const learned = b.variants.find((v) => v.label.startsWith('Price rules only'));
  const noState = b.variants.find((v) => v.label.startsWith('No market-state'));
  const harsh = b.variants.find((v) => v.label.startsWith('Harsher fills'));
  const lo = Math.min(...b.variants.map((v) => v.cagr));
  const hi = Math.max(...b.variants.map((v) => v.cagr));
  return card(
    { id: 'invest-backtest', title: 'The back-test, and how far to trust it', note: `The same rules replayed from ${fmtDate(b.from)} to ${fmtDate(b.to)} with ₹${b.startCash.toLocaleString('en-IN')}, charges and all. It is evidence the rules are sensible, not a promise.` },
    stats([
      { label: 'Fund', value: `${pct(p.fund.cagr, true)} a year`, hint: 'Compound annual growth' },
      { label: 'Index fund', value: `${pct(p.bench.cagr, true)} a year` },
      { label: 'Worst fall', value: `${pct(p.fund.maxDrawdown)} vs ${pct(p.bench.maxDrawdown)}` },
      { label: 'Return per unit of risk', value: `${num(p.fund.sharpe)} vs ${num(p.bench.sharpe)}` },
      { label: 'Trades', value: `${b.trades.trades.toLocaleString('en-IN')} over ${num(p.years, 0)} years` },
      { label: 'Charges paid', value: `₹${Math.round(b.trades.charges).toLocaleString('en-IN')}` },
    ]),
    h('h4', { className: 'im-sub', text: 'Is the edge skill or luck?' }),
    h(
      'ul',
      { className: 'im-checks' },
      h('li', null, h('strong', { text: `Random picks from the same stocks: ${pct(b.placebo.mean, true)} a year ` }), `(${b.placebo.runs} runs, from ${pct(b.placebo.min, true)} to ${pct(b.placebo.max, true)}). The fund’s stock selection added about ${num((p.fund.cagr! - b.placebo.mean) * 100, 1)} points a year over picking blindly.`),
      h('li', null, h('strong', { text: `Holding every Nifty 200 stock equally: ${pct(b.bias.equalWeightCagr, true)} a year. ` }), 'That figure is inflated because today’s Nifty 200 contains only the survivors and winners. It shows how much hindsight alone is worth in this test, and the fund’s own number carries some of it too.'),
      learned &&
        h('li', null, h('strong', { text: Math.abs(live.cagr - learned.cagr) < 0.005 ? 'The learned layers made no measurable difference. ' : 'The learned layers changed the result. ' }), `With them it made ${pct(live.cagr, true)} a year; with the price rules alone, ${pct(learned.cagr, true)}. The back-test has no news, so only the playbook and forecast are in it.`),
      harsh &&
        h('li', null, h('strong', { text: 'Trading costs matter a lot. ' }), `The fund trades often (${b.trades.trades.toLocaleString('en-IN')} trades in ${num(p.years, 0)} years). With 0.5% slippage on every trade instead of 0.2% it made ${pct(harsh.cagr, true)} a year, ${harsh.cagr - p.bench.cagr! < 0.02 ? 'barely ahead of' : 'ahead of'} the index fund’s ${pct(p.bench.cagr, true)}. Real fills in these large, liquid stocks should be close to the 0.2% used, but the live record will show it.`),
      noState &&
        h('li', null, h('strong', { text: 'The market-state rules are insurance, and insurance costs something. ' }), `Always fully invested it made ${pct(noState.cagr, true)} a year with a worst fall of ${pct(noState.maxDrawdown)}; with the rules, ${pct(live.cagr, true)} and ${pct(live.maxDrawdown)}. They are kept because a fund that is out of the market is calmer when the next crash comes, not because they won here.`),
    ),
    h('h4', { className: 'im-sub', text: 'What if one rule were different?' }),
    dataTable(
      [
        { head: 'Version', cell: (v) => v.label },
        { head: 'Per year', cell: (v) => h('span', { className: 'im-barcell' }, bar(v.cagr, maxC, { positive: true, label: `${pct(v.cagr, true)} a year` }), h('span', { text: pct(v.cagr, true) })) },
        { head: 'Worst fall', cell: (v) => pct(v.maxDrawdown), num: true },
        { head: 'Risk-adjusted', cell: (v) => num(v.sharpe), num: true },
        { head: 'Trades', cell: (v) => v.trades.toLocaleString('en-IN'), num: true },
      ],
      b.variants,
      { empty: '', label: 'Variants of the strategy' },
    ),
    note(`Results swing with these choices, from ${pct(lo, false, 0)} to ${pct(hi, false, 0)} a year, which is itself a warning: do not read the headline figure as precise.`),
    h('h4', { className: 'im-sub', text: 'Limits of this test' }),
    h('ul', { className: 'im-checks' }, ...b.caveats.map((c) => h('li', { text: c }))),
  );
}

export function brainTab(d: InvestData): HTMLElement {
  const el = h('div', { className: 'im-stack' });
  for (const c of [intro(), playbook(d), forecast(d), live(d), backtest(d)]) if (c) el.append(c);
  return el;
}
