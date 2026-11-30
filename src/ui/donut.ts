import { fmtPct } from '../lib/format.ts';
import { h, s } from './dom.ts';

export interface Slice {
  key: string;
  label: string;
  value: number;
  /** A CSS colour, e.g. 'var(--cat-1)'. Fixed per entity, never by rank. */
  color: string;
  /** Shown in the tooltip and legend title, e.g. the sectors folded into Other. */
  detail?: string;
}

export interface DonutOptions {
  slices: Slice[];
  /** The value as text, e.g. "110 stocks". */
  format: (value: number) => string;
  center: { value: string; label: string };
  /** The selected slice key, read from the owner so a selection cleared elsewhere stays in step. */
  selected: () => string | null;
  /** Called with a slice key, or null to clear. */
  onSelect: (key: string | null) => void;
  label: string;
}

const SIZE = 200;
const R = 92;
const R_IN = 60;

function point(radius: number, angle: number): string {
  return `${(SIZE / 2 + radius * Math.sin(angle)).toFixed(2)},${(SIZE / 2 - radius * Math.cos(angle)).toFixed(2)}`;
}

/** A ring segment from angle a0 to a1 (radians, clockwise from 12 o'clock). */
function arc(a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${point(R, a0)}A${R},${R} 0 ${large} 1 ${point(R, a1)}L${point(R_IN, a1)}A${R_IN},${R_IN} 0 ${large} 0 ${point(R_IN, a0)}Z`;
}

/**
 * A part-to-whole ring (at most six slices) with a legend that doubles as its table:
 * every slice's value and share is written out, and clicking a slice or its legend row selects it.
 */
export function donut(o: DonutOptions): HTMLElement {
  const total = o.slices.reduce((sum, sl) => sum + sl.value, 0) || 1;
  const tip = h('div', { className: 'chart-tip donut-tip' });
  const segs: SVGElement[] = [];
  let a = 0;
  for (const sl of o.slices) {
    const span = (sl.value / total) * Math.PI * 2;
    // A full ring can't be one arc; split it in two.
    const d = span >= Math.PI * 2 - 1e-6 ? `${arc(0, Math.PI)}${arc(Math.PI, Math.PI * 2)}` : arc(a, a + span);
    const seg = s('path', { d, className: 'donut-seg', style: `fill:${sl.color}`, 'data-key': sl.key });
    segs.push(seg);
    a += span;
  }

  const svg = s(
    'svg',
    { viewBox: `0 0 ${SIZE} ${SIZE}`, width: SIZE, height: SIZE, role: 'img', 'aria-label': o.label },
    segs,
    s('text', { x: SIZE / 2, y: SIZE / 2 - 2, 'text-anchor': 'middle', className: 'donut-value' }, o.center.value),
    s('text', { x: SIZE / 2, y: SIZE / 2 + 18, 'text-anchor': 'middle', className: 'donut-label' }, o.center.label),
  );
  const ring = h('div', { className: 'donut-ring' }, svg, tip);

  const rows = o.slices.map((sl) =>
    h(
      'button',
      { type: 'button', className: 'legend-row', title: sl.detail ?? '', 'data-key': sl.key },
      h('i', { className: 'swatch', style: `background:${sl.color}` }),
      h('span', { className: 'legend-name', text: sl.label }),
      h('span', { className: 'num', text: o.format(sl.value) }),
      h('span', { className: 'num legend-share', text: fmtPct(sl.value / total, false, 0) }),
    ),
  );

  const setSelected = (key: string | null) => {
    segs.forEach((g) => g.classList.toggle('dim', key != null && g.getAttribute('data-key') !== key));
    rows.forEach((r) => r.setAttribute('aria-pressed', String(r.getAttribute('data-key') === key)));
  };
  setSelected(o.selected());
  const choose = (key: string) => {
    const next = o.selected() === key ? null : key;
    setSelected(next);
    o.onSelect(next);
  };
  rows.forEach((r) => r.addEventListener('click', () => choose(r.getAttribute('data-key')!)));

  o.slices.forEach((sl, i) => {
    const seg = segs[i];
    seg.addEventListener('click', () => choose(sl.key));
    seg.addEventListener('pointermove', (e) => {
      tip.replaceChildren(
        h('strong', { text: `${o.format(sl.value)} · ${fmtPct(sl.value / total, false, 0)}` }),
        h('span', { text: sl.label }),
        sl.detail ? h('span', { className: 'donut-detail', text: sl.detail }) : '',
      );
      tip.classList.add('on');
      const box = ring.getBoundingClientRect();
      const x = e.clientX - box.left + 14;
      const y = e.clientY - box.top + 14;
      tip.style.transform = `translate(${Math.min(x, box.width - tip.offsetWidth)}px, ${y}px)`;
      seg.classList.add('hover');
    });
    seg.addEventListener('pointerleave', () => {
      tip.classList.remove('on');
      seg.classList.remove('hover');
    });
  });

  return h('div', { className: 'donut' }, ring, h('div', { className: 'legend-table', role: 'group', 'aria-label': `${o.label}: choose one to filter the table` }, rows));
}
