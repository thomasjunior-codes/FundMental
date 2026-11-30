import { fmtDate, fmtPct } from '../lib/format.ts';
import { MIN_FUND, MIN_TECH, topPicks, weekLabel, WEIGHTS } from '../lib/picks.ts';
import type { Snapshot } from '../lib/types.ts';
import { h } from '../ui/dom.ts';
import { card, peText, symbolCell } from '../ui/parts.ts';

/** Top picks this week: the screen's stocks that are strongest on business quality and on the chart right now. */
export function picksCard(snap: Snapshot): HTMLElement {
  const { picks, withTech } = topPicks(snap.stocks, 8);
  const week = weekLabel(snap.asOf);
  const note = withTech
    ? `Ranked on the long-term score (${WEIGHTS.fund * 100}%), the technical score (${WEIGHTS.tech * 100}%) and the move over the 7 days to ${fmtDate(snap.asOf)} (${WEIGHTS.week * 100}%). Only stocks scoring ${MIN_FUND}+ long-term and ${MIN_TECH}+ technical make the list.`
    : 'Technical scores appear once the app has read the latest daily prices; until then this ranks on the long-term score and the 200-day trend.';
  const list = picks.length
    ? h(
        'ol',
        { className: 'picks' },
        picks.map((p, i) =>
          h(
            'li',
            { className: 'pick' },
            h('span', { className: 'pick-rank', 'aria-hidden': 'true', text: String(i + 1) }),
            h('div', { className: 'pick-main' }, symbolCell(p.stock), h('div', { className: 'pick-why' }, p.reasons.map((r) => h('span', { className: 'tag', text: r })))),
            h(
              'div',
              { className: 'pick-figs' },
              p.stock.chg7d != null &&
                h('span', { className: `chg ${p.stock.chg7d > 0 ? 'up' : p.stock.chg7d < 0 ? 'down' : ''}`, title: 'Last 7 days' }, fmtPct(p.stock.chg7d, true), h('small', { text: ' 7D' })),
              h('span', { className: 'muted small' }, 'PE ', peText(p.stock)),
            ),
          ),
        ),
      )
    : h('p', { className: 'empty', text: 'No stock in the screen is strong on both scores this week.' });
  return card(
    { id: 'top-picks', title: 'Top picks this week', badge: h('span', { className: 'muted small-badge', text: week }), className: 'span-3 picks-card', note },
    list,
    h('p', { className: 'card-foot', text: 'A shortlist to research further, not a recommendation to buy. Scores are rules applied to reported figures and prices.' }),
  );
}
