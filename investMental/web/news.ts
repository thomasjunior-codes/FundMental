import { h } from '../../src/ui/dom.ts';
import { card, chip } from '../../src/ui/parts.ts';
import type { InvestData } from './types.ts';
import { dataTable, fmtDate, note, plural, signed, tag } from './ui.ts';

const REGIME_TEXT: Record<string, string> = {
  'risk-on': 'Risk-on: the trend and the mood are with the market, so the fund stays fully invested.',
  neutral: 'Neutral: mixed signals, so the fund holds back part of its money.',
  'risk-off': 'Risk-off: the trend and the mood are against the market, so the fund holds much of its money in cash and gold.',
};

const ago = (iso: string, now: number): string => {
  const mins = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  return mins < 60 ? `${mins} min ago` : mins < 36 * 60 ? `${Math.round(mins / 60)} h ago` : fmtDate(iso);
};

function macro(d: InvestData): HTMLElement | null {
  const b = d.brain;
  if (!b) return null;
  const m = b.macro;
  const e = b.exposure;
  const steps = [{ label: 'Start: fully invested', pts: 100, base: true }, ...m.steps.map((s) => ({ ...s, base: false }))];
  const layered = [
    { label: 'Price and market rules', pts: e.rules },
    { label: 'What past events taught (the playbook)', pts: e.playbook },
    { label: 'The macro forecast', pts: e.forecast },
    { label: 'What today’s news adds', pts: e.live },
  ];
  return card(
    { id: 'invest-macro', title: 'The big picture', badge: chip(m.regime === 'risk-on' ? 'up' : m.regime === 'risk-off' ? 'down' : 'level', m.regime === 'risk-on' ? 'good' : m.regime === 'risk-off' ? 'bad' : 'neutral', m.regime === 'risk-on' ? 'Risk-on' : m.regime === 'risk-off' ? 'Risk-off' : 'Neutral'), note: REGIME_TEXT[m.regime] },
    h(
      'div',
      { className: 'im-two' },
      dataTable(
        [
          { head: 'Reading', cell: (r) => r.label },
          { head: 'Now', cell: (r) => h('strong', { text: r.shown }), num: true },
          { head: 'What it means', cell: (r) => chip(r.tone === 'good' ? 'up' : r.tone === 'bad' ? 'down' : 'level', r.tone, r.read), className: 'im-wide' },
        ],
        m.readings,
        { empty: '', label: 'Macro readings' },
      ),
      h(
        'div',
        null,
        h('h4', { className: 'im-sub', text: 'How the share of money in equities was set' }),
        h(
          'ol',
          { className: 'im-steps' },
          ...steps.map((s) => h('li', null, h('span', { text: s.label }), signed(s.base ? 0 : s.pts, s.base ? `${s.pts}%` : `${s.pts > 0 ? '+' : '−'}${Math.abs(s.pts)} pts`))),
          h('li', { className: 'total' }, h('span', { text: 'Target from the price rules' }), h('strong', { text: `${e.rules}%` })),
        ),
        h('h4', { className: 'im-sub', text: 'Then the learned layers move it' }),
        h(
          'ol',
          { className: 'im-steps' },
          ...layered.slice(1).map((s) => h('li', null, h('span', { text: s.label }), signed(s.pts, s.pts === 0 ? '0 pts' : `${s.pts > 0 ? '+' : '−'}${Math.abs(s.pts)} pts`))),
          h('li', { className: 'total' }, h('span', { text: 'Equity target today' }), h('strong', { text: `${+e.final.toFixed(1)}%` })),
        ),
      ),
    ),
  );
}

function newsDesk(d: InvestData): HTMLElement | null {
  const b = d.brain;
  if (!b) return null;
  const n = b.news;
  const events = b.brain.active;
  const now = Date.parse(b.generatedAt);
  const labels = new Map<string, string>([...b.newsOnly.map((x) => [x.type, x.label] as const), ...b.brain.playbook.map((x) => [x.type, x.label] as const)]);
  const body: (HTMLElement | string)[] = [];
  body.push(
    h(
      'div',
      { className: 'im-two' },
      h(
        'div',
        null,
        h('h4', { className: 'im-sub', text: 'Events in force today' }),
        events.length || n?.active.length
          ? h(
              'ul',
              { className: 'im-events' },
              ...events.map((e) => h('li', null, tag(e.from === 'news' ? 'news' : e.from === 'both' ? 'prices + news' : 'prices', undefined, ''), ' ', h('strong', { text: e.label }), ' ', h('span', { className: 'muted', text: `strength ${Math.round(e.weight * 100)}%` }))),
              ...(n?.active ?? []).filter((a) => !events.some((e) => e.type === a.type)).map((a) => h('li', null, tag('news'), ' ', h('strong', { text: a.label }), ' ', h('span', { className: 'muted', text: `${plural(a.stories, 'story', 'stories')} from ${plural(a.sources, 'publisher')}: “${a.example}”` }))),
            )
          : h('p', { className: 'muted', text: 'Nothing notable is in force: no unusual move in oil, the rupee, US markets or yields, and no policy decision in the news.' }),
        note('An event counts when prices show it (oil up 8% in a week, a 4% fall on Wall Street…) or when at least two stories from two publishers, or one official RBI or Fed notice, report it. A single headline can be wrong, so it never counts alone.'),
      ),
      h(
        'div',
        null,
        h('h4', { className: 'im-sub', text: 'Companies it will not hold' }),
        Object.keys(b.brain.overlay.avoid).length
          ? h('ul', { className: 'im-events' }, ...Object.entries(b.brain.overlay.avoid).map(([sym, why]) => h('li', null, h('strong', { text: sym }), ' ', h('span', { className: 'muted', text: why }))))
          : h('p', { className: 'muted', text: 'None. A serious headline (fraud, insolvency, a SEBI ban, an auditor quitting) or a FundMental red flag puts a stock here: it is not bought, and sold if held.' }),
      ),
    ),
  );
  if (!n) {
    body.push(h('p', { className: 'muted', text: 'The news was not read in the latest run, so today’s decisions used prices alone. It is read again at the next run.' }));
  } else {
    body.push(
      h('p', { className: 'muted', text: `${plural(n.feedsOk, 'news source')} answered; ${plural(n.headlines, 'headline')} grouped into ${plural(n.stories, 'story', 'stories')}. The mood of market headlines was ${n.sentiment > 0.1 ? 'positive' : n.sentiment < -0.1 ? 'negative' : 'mixed'} (${n.sentiment > 0 ? '+' : ''}${n.sentiment.toFixed(2)} on a scale of −1 to +1).${n.feedsFailed.length ? ` Did not answer: ${n.feedsFailed.join(', ')}.` : ''}` }),
      h(
        'ul',
        { className: 'im-news' },
        ...n.feed.map((s) =>
          h(
            'li',
            null,
            h('span', { className: `im-mood ${s.sentiment > 0.2 ? 'up' : s.sentiment < -0.2 ? 'down' : ''}`, title: `Mood ${s.sentiment.toFixed(2)}`, 'aria-label': s.sentiment > 0.2 ? 'positive' : s.sentiment < -0.2 ? 'negative' : 'neutral', text: s.sentiment > 0.2 ? '▲' : s.sentiment < -0.2 ? '▼' : '●' }),
            h(
              'div',
              null,
              h('span', { className: 'im-headline', text: s.title }),
              h('span', { className: 'im-meta' }, `${s.sources.slice(0, 3).join(', ')}${s.copies > 1 ? ` · ${s.copies} reports` : ''}${s.published ? ` · ${ago(s.published, now)}` : ''}`),
              h('span', { className: 'im-tags' }, ...s.events.map((e) => tag(labels.get(e) ?? e.replace(/-/g, ' '), 'Market event the headline reports')), ...s.sectors.slice(0, 2).map((x) => tag(x, 'Industry named', 'neutral')), ...s.symbols.slice(0, 3).map((x) => tag(x, 'Company named'))),
            ),
          ),
        ),
      ),
    );
  }
  return card(
    { id: 'invest-news', title: 'News desk', count: n?.feed.length, note: 'The fund reads business news from major publishers, the RBI and the Fed. Headlines are sorted into events by fixed rules, so the same headline always reads the same way.' },
    ...body,
  );
}

export function newsTab(d: InvestData): HTMLElement {
  const el = h('div', { className: 'im-stack' });
  const m = macro(d);
  if (m) el.append(m);
  const nd = newsDesk(d);
  if (nd) el.append(nd);
  if (!m && !nd) el.append(card({ id: 'invest-news-none', title: 'No data yet' }, h('p', { text: 'The fund has not run yet. Run npm run invest, then reload.' })));
  return el;
}
