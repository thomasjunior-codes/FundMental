import { OTHER, type SectorGroup } from '../lib/sectors.ts';
import { h } from './dom.ts';
import { donut } from './donut.ts';
import { card } from './parts.ts';

/** Slots 1–5 for the top five groups in count order; Other is gray. */
const COLORS = ['var(--cat-1)', 'var(--cat-2)', 'var(--cat-3)', 'var(--cat-4)', 'var(--cat-5)'];

export interface GroupPieOptions {
  /** Card id, also the key the chosen measure is remembered under. */
  id: string;
  title: string;
  note: string;
  groups: SectorGroup[];
  /** What a count is of: "stock" → "12 stocks". */
  unit: string;
  /** Label for the second measure (Market cap, Traded value), its formatter, and its total for the centre. */
  size: { label: string; format: (v: number) => string; center: (total: number) => { value: string; label: string } };
  /** For screen readers: "Stocks in the screen by sector". */
  label: string;
  selected: () => string;
  onSelect: (key: string) => void;
}

/** A pie of groups (top five plus Other) by count or by size, whose slices filter the table below it. */
export function groupPieCard(o: GroupPieOptions): HTMLElement {
  const key = `fm.${o.id}.measure`;
  let bySize = false;
  try {
    // Stocks used one key before ETFs had a pie too.
    bySize = (localStorage.getItem(key) ?? localStorage.getItem(o.id === 'sectors' ? 'fm.sectorMeasure' : '')) === 'marketCap';
  } catch {
    /* default to counts */
  }
  const total = { count: o.groups.reduce((n, g) => n + g.count, 0), size: o.groups.reduce((n, g) => n + g.marketCap, 0) };
  const holder = h('div');
  const plural = (n: number) => `${n} ${o.unit}${n === 1 ? '' : 's'}`;
  const draw = () =>
    holder.replaceChildren(
      donut({
        label: `${o.label}, by ${bySize ? o.size.label.toLowerCase() : `number of ${o.unit}s`}`,
        slices: o.groups.map((g, i) => ({
          key: g.key,
          label: g.label,
          value: bySize ? g.marketCap : g.count,
          color: g.key === OTHER ? 'var(--cat-other)' : COLORS[i],
          detail: g.key === OTHER ? g.sectors.join(', ') : undefined,
        })),
        format: (v) => (bySize ? o.size.format(v) : plural(v)),
        center: bySize ? o.size.center(total.size) : { value: String(total.count), label: `${o.unit}s` },
        selected: () => o.selected() || null,
        onSelect: (k) => o.onSelect(k ?? ''),
      }),
    );
  const buttons = [false, true].map((size) =>
    h('button', { type: 'button', 'aria-pressed': String(size === bySize), text: size ? o.size.label : `${o.unit[0].toUpperCase()}${o.unit.slice(1)}s` }),
  );
  buttons.forEach((b, i) =>
    b.addEventListener('click', () => {
      bySize = i === 1;
      try {
        localStorage.setItem(key, bySize ? 'marketCap' : 'count');
      } catch {
        /* not remembered; fine */
      }
      buttons.forEach((x, j) => x.setAttribute('aria-pressed', String(i === j)));
      draw();
    }),
  );
  draw();
  return card(
    {
      id: o.id,
      title: o.title,
      badge: h('div', { className: 'seg seg-sm', role: 'group', 'aria-label': 'Size slices by' }, buttons),
      note: o.note,
      className: 'sector-card',
    },
    holder,
  );
}
