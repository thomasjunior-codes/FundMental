import type { Snapshot, TrendItem } from '../lib/types.ts';
import { h } from '../ui/dom.ts';
import { card, nseUrl, symbolCell } from '../ui/parts.ts';

const SHOW = 10;
const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const day = (iso: string) => DAY.format(new Date(`${iso}T00:00:00Z`));

/** The stock a search is about, with a tag saying where it stands against the screen. */
function who(item: TrendItem, snap: Snapshot): HTMLElement {
  const tag = (cls: string, text: string) => h('span', { className: `tag ${cls}`, text });
  if (!item.symbol) {
    const query = item.query.charAt(0).toUpperCase() + item.query.slice(1);
    return h('div', { className: 'trend-who' }, h('div', { className: 'sym' }, h('span', { className: 'trend-query', text: query }), h('span', { className: 'sym-name', text: 'No NSE listing' })), tag('none', 'Not on NSE'));
  }
  const inScreen = snap.stocks.find((s) => s.symbol === item.symbol);
  const out = inScreen ? undefined : snap.excluded.find((x) => x.symbol === item.symbol);
  if (inScreen || out) {
    return h('div', { className: 'trend-who' }, symbolCell((inScreen ?? out)!), inScreen ? tag('in', 'In your screen') : tag('out', 'Filtered out'));
  }
  // Outside the screen (PE 20+, or debt over the limit): no figures to show, so a plain link to NSE.
  return h(
    'div',
    { className: 'trend-who' },
    h(
      'div',
      { className: 'sym' },
      h('a', { href: nseUrl(item.symbol), target: '_blank', rel: 'noopener', className: 'trend-link', text: item.symbol }),
      h('span', { className: 'sym-name', text: item.name ?? '' }),
    ),
    tag('none', 'Outside the screen'),
  );
}

function list(items: TrendItem[], snap: Snapshot, kind: 'top' | 'rising'): HTMLElement {
  if (!items.length) return h('p', { className: 'empty', text: 'Nothing this week.' });
  return h(
    'ol',
    { className: 'trend-list' },
    items.slice(0, SHOW).map((t, i) =>
      h(
        'li',
        { title: `Searched as “${t.query}”` },
        h('span', { className: 'trend-rank', text: i + 1 }),
        who(t, snap),
        kind === 'top'
          ? h(
              'span',
              { className: 'trend-bar', 'aria-label': `Search interest ${t.value} of 100` },
              h('span', { className: 'trend-track' }, h('i', { style: `width:${Math.max(2, t.value)}%` })),
              h('strong', { className: 'num', text: t.value }),
            )
          : h('strong', { className: `trend-rise${t.breakout ? ' breakout' : ''}`, text: t.breakout ? 'Breakout' : `+${t.value.toLocaleString('en-IN')}%` }),
      ),
    ),
  );
}

/** The week's most searched and fastest-rising stocks on Google in India, from Google Trends. */
export function trendsCard(snap: Snapshot): HTMLElement {
  const t = snap.trends;
  if (!t) {
    return card({ id: 'google-trends', title: 'Google searches this week', className: 'span-3' }, h('p', { className: 'empty', text: 'Google Trends didn’t answer in the last refresh; it will try again on the next one.' }));
  }
  const ageDays = (Date.now() - Date.parse(`${t.to}T18:30:00Z`)) / 86_400_000;
  const stale = ageDays > 2
    ? h('p', { className: 'card-note stale-note', text: `These are the searches for ${day(t.from)} – ${day(t.to)}: Google Trends hasn’t answered since (it limits unofficial use). The app asks again with each daily update.` })
    : '';
  const inScreen = t.top.slice(0, SHOW).filter((x) => x.symbol && snap.stocks.some((s) => s.symbol === x.symbol)).length;
  return card(
    {
      id: 'google-trends',
      title: 'Google searches this week',
      badge: h('span', { className: 'muted small-badge', text: `${day(t.from)} – ${day(t.to)}` }),
      note: `Searches in India for “${t.keyword}” on Google over the past seven days, by company. ${inScreen} of the ten most searched ${inScreen === 1 ? 'is' : 'are'} in your screen. Heavy searching often follows news or a big price move, so it signals attention, not quality.`,
      className: 'span-3',
    },
    stale,
    h(
      'div',
      { className: 'trend-cols' },
      h('div', null, h('h4', { className: 'sub sub-first', text: 'Most searched' }), h('p', { className: 'card-foot trend-key', text: 'Search interest, the top search = 100' }), list(t.top, snap, 'top')),
      h('div', null, h('h4', { className: 'sub sub-first', text: 'Rising fastest' }), h('p', { className: 'card-foot trend-key', text: 'Rise on the week before' }), list(t.rising, snap, 'rising')),
    ),
    h('p', { className: 'card-foot', text: 'Source: Google Trends, related searches. Indices like Nifty and Sensex are left out.' }),
  );
}
