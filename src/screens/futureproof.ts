import { FUTURE_WEIGHTS, MIN_FUTURE, MIN_VALUE, topValueFuture } from '../lib/futureproof.ts';
import type { Snapshot } from '../lib/types.ts';
import { h } from '../ui/dom.ts';
import { card, peText, symbolCell } from '../ui/parts.ts';

/** A 0–10 figure with a thin bar, for the two scores side by side. */
function meter(label: string, v: number, hint: string): HTMLElement {
  return h(
    'div',
    { className: 'fp-meter', title: hint },
    h('span', { className: 'fp-meter-label', text: label }),
    h('span', { className: 'fp-meter-track', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '10', 'aria-valuenow': v.toFixed(1), 'aria-label': `${label} ${v.toFixed(1)} out of 10` }, h('i', { style: `width:${(v * 10).toFixed(0)}%` })),
    h('strong', { className: 'num', text: v.toFixed(1) }),
  );
}

/** Top valuation and future-proof shares: the stocks in the screen that are both fairly priced and built to last. */
export function futureProofCard(snap: Snapshot): HTMLElement {
  const { picks, loosened } = topValueFuture(snap.stocks, 8);
  const pct = (w: number) => Math.round(w * 100);
  const note =
    `From the ${snap.stocks.length} stocks that pass the screen. Valuation is the long-term score’s price pillar (PE, Graham’s PE × P/B, dividend yield). ` +
    `Future-proof blends quality & moat (${pct(FUTURE_WEIGHTS.quality)}%), growth (${pct(FUTURE_WEIGHTS.growth)}%), financial strength (${pct(FUTURE_WEIGHTS.strength)}%), cash quality (${pct(FUTURE_WEIGHTS.cash)}%) and shareholders (${pct(FUTURE_WEIGHTS.owners)}%). ` +
    `A stock needs both: they’re combined so the weaker one pulls the rank down. Qualifying: valuation ${MIN_VALUE}+ and future-proof ${MIN_FUTURE}+${loosened ? ' (loosened by one point because fewer than four met it)' : ''}.`;
  const list = picks.length
    ? h(
        'ol',
        { className: 'picks fp-list' },
        picks.map((p, i) =>
          h(
            'li',
            { className: 'pick' },
            h('span', { className: 'pick-rank', 'aria-hidden': 'true', text: String(i + 1) }),
            h(
              'div',
              { className: 'pick-main' },
              symbolCell(p.stock),
              h('div', { className: 'fp-meters' }, meter('Valuation', p.value, 'How attractively priced it is: PE, PE × P/B, dividend yield'), meter('Future-proof', p.future, 'Returns, growth, balance sheet, cash and ownership')),
              h('div', { className: 'pick-why' }, p.reasons.map((r) => h('span', { className: 'tag', text: r }))),
            ),
            h('div', { className: 'pick-figs' }, h('strong', { className: 'fp-total', title: 'Combined score', text: p.total.toFixed(1) }), h('span', { className: 'muted small' }, 'PE ', peText(p.stock))),
          ),
        ),
      )
    : h('p', { className: 'empty', text: 'No stock in the screen scores well on both valuation and future-proofing right now.' });
  return card(
    { id: 'value-future', title: 'Top valuation & future-proof shares', badge: h('span', { className: 'muted small-badge', text: `${picks.length} of ${snap.stocks.length}` }), className: 'span-3 picks-card', note },
    list,
    h('p', { className: 'card-foot', text: 'Rules applied to reported figures, not a view on management or competitive position. A shortlist to research, not a recommendation to buy.' }),
  );
}
