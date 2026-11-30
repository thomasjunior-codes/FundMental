import { h, s } from './dom.ts';

export interface BarChartOptions {
  /** Category per bar (a month, a day), for the x axis. */
  labels: string[];
  values: number[];
  /** What the chart shows, for screen readers. */
  label: string;
  height?: number;
  yTick: (v: number) => string;
  /** Tooltip for bar `i`: the value leads, then a label, then an optional extra line. */
  tip: (i: number) => { value: string; label: string; extra?: string };
  /** A shared [low, high] so side-by-side charts read on one scale; otherwise from the values. */
  domain?: [number, number];
  /** Bars still filling in (a month in progress) are drawn lighter. */
  partial?: (i: number) => boolean;
}

const PAD = { r: 8, t: 10, b: 22 };
const CHAR_W = 6.4;
const MAX_BAR = 24;
const RADIUS = 4;

function niceStep(span: number, count: number): number {
  const raw = span / count || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) ?? 10 * mag;
}

/** The [low, high] a set of bar charts should share: zero plus every value. */
export const sharedDomain = (...sets: number[][]): [number, number] => {
  const all = sets.flat();
  return [Math.min(0, ...all), Math.max(0, ...all)];
};

/** A bar from the zero line to `y1`, rounded at the data end only. */
function barPath(x0: number, x1: number, y0: number, y1: number): string {
  const up = y1 < y0;
  const r = Math.min(RADIUS, (x1 - x0) / 2, Math.abs(y0 - y1));
  const e = up ? y1 + r : y1 - r;
  return `M${x0},${y0}V${e}Q${x0},${y1} ${x0 + r},${y1}H${x1 - r}Q${x1},${y1} ${x1},${e}V${y0}Z`;
}

/**
 * Bars above and below a zero line, coloured by sign (blue in, red out), with a per-bar tooltip on
 * hover, touch and arrow keys. Redraws at its own width.
 */
export function barChart(o: BarChartOptions): HTMLElement {
  const height = o.height ?? 150;
  const n = o.values.length;
  const tip = h('div', { className: 'chart-tip', 'aria-live': 'polite' });
  const plot = h('div', { className: 'chart bars', tabindex: '0', 'aria-label': o.label, style: `height:${height}px` });
  if (!n) {
    plot.append(h('p', { className: 'muted chart-empty', text: 'No figures yet.' }));
    return plot;
  }

  const [lo0, hi0] = o.domain ?? sharedDomain(o.values);
  const step = niceStep(hi0 - lo0 || 1, 4);
  const lo = Math.floor(lo0 / step) * step;
  const hi = Math.max(Math.ceil(hi0 / step) * step, lo + step);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(6)));
  const padL = Math.ceil(Math.max(...ticks.map((v) => o.yTick(v).length)) * CHAR_W) + 10;

  let width = 0;
  let active = -1;
  let shade: SVGElement | null = null;
  const y = (v: number) => PAD.t + ((hi - v) / (hi - lo)) * (height - PAD.t - PAD.b);
  const slot = () => (width - padL - PAD.r) / n;

  function draw(): void {
    const w = slot();
    const barW = Math.max(2, Math.min(MAX_BAR, w - 2));
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((width - padL) / 52))));
    shade = s('rect', { className: 'bar-shade', y: PAD.t, height: height - PAD.t - PAD.b, width: w, visibility: 'hidden' });
    const svg = s(
      'svg',
      { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' },
      ticks.map((v) =>
        s('g', null,
          s('line', { className: v === 0 ? 'chart-axis' : 'chart-grid', x1: padL, x2: width - PAD.r, y1: y(v), y2: y(v) }),
          s('text', { className: 'chart-label', x: padL - 8, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, o.yTick(v)),
        ),
      ),
      shade,
      o.values.map((v, i) => {
        const cx = padL + w * (i + 0.5);
        const cls = `bar ${v >= 0 ? 'bar-in' : 'bar-out'}${o.partial?.(i) ? ' bar-partial' : ''}`;
        return v === 0 ? null : s('path', { className: cls, d: barPath(cx - barW / 2, cx + barW / 2, y(0), y(v)) });
      }),
      o.labels.map((t, i) =>
        (n - 1 - i) % every === 0 ? s('text', { className: 'chart-label', x: padL + w * (i + 0.5), y: height - 6, 'text-anchor': 'middle' }, t) : null,
      ),
    );
    plot.replaceChildren(svg, tip);
    if (active >= 0) show(active);
  }

  function show(i: number): void {
    active = i;
    if (!shade) return;
    const w = slot();
    shade.setAttribute('x', String(padL + w * i));
    shade.setAttribute('width', String(w));
    shade.setAttribute('visibility', 'visible');
    const { value, label, extra } = o.tip(i);
    tip.replaceChildren(h('strong', { text: value }), h('span', { text: label }), extra ? h('span', { text: extra }) : '');
    tip.classList.add('on');
    const cx = padL + w * (i + 0.5);
    const tw = tip.offsetWidth;
    const left = cx + 14 + tw > width ? cx - 14 - tw : cx + 14;
    tip.style.transform = `translate(${Math.max(0, left)}px, 0)`;
  }

  function hide(): void {
    active = -1;
    shade?.setAttribute('visibility', 'hidden');
    tip.classList.remove('on');
  }

  plot.addEventListener('pointermove', (e) => {
    const px = e.clientX - plot.getBoundingClientRect().left;
    if (px < padL || px > width - PAD.r) return hide();
    show(Math.min(n - 1, Math.max(0, Math.floor((px - padL) / slot()))));
  });
  plot.addEventListener('pointerleave', hide);
  plot.addEventListener('blur', hide);
  plot.addEventListener('keydown', (e) => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, Home: -n, End: n };
    if (!(e.key in moves)) return;
    e.preventDefault();
    show(Math.min(n - 1, Math.max(0, (active < 0 ? n - 1 : active) + moves[e.key])));
  });

  new ResizeObserver(() => {
    const w = Math.round(plot.clientWidth);
    if (w > 0 && w !== width) {
      width = w;
      draw();
    }
  }).observe(plot);
  return plot;
}
