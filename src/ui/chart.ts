import { fmtMonth } from '../lib/format.ts';
import { h, s } from './dom.ts';

export interface LineChartOptions {
  /** YYYY-MM-DD, ascending, same length as `values`. */
  dates: string[];
  values: number[];
  /** What the chart shows, for screen readers. */
  label: string;
  /** Hold each value until the next date (a rate that changes in steps) instead of joining the points. */
  step?: boolean;
  height?: number;
  /** Y-axis tick text. */
  yTick: (v: number) => string;
  /** Tooltip for point `i`: the value leads, then a label, then an optional extra line. */
  tip: (i: number) => { value: string; label: string; extra?: string };
  /** X-axis labels: days for a few weeks, month names, or years for long spans. Labels thin out to fit the width. */
  xTicks?: 'days' | 'months' | 'years';
  /** A second line on the same scale (e.g. a moving average). Both lines then get a legend. */
  overlay?: { values: number[]; name: string; seriesName: string };
  /** A horizontal reference line, labelled at its right end (e.g. a median). */
  reference?: { value: number; label: string };
}

const PAD = { r: 12, t: 10, b: 22 };
/** Average width of an 11px tabular digit, to size the y-axis gutter to its labels. */
const CHAR_W = 6.4;
/** Room a year label ("2019") and a day label ("30 Nov") need on the x-axis, with a gap, in pixels. */
const YEAR_W = 46;
const DAY_W = 58;
const DAY_FMT = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** A tidy step (1, 2, 2.5 or 5 × 10ⁿ) giving about `count` intervals over the span. */
function niceStep(span: number, count: number): number {
  const raw = span / count || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) ?? 10 * mag;
}

const utc = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z');

/**
 * A line (or step) chart with a hairline grid, a 10% area wash under the main line, an end dot,
 * an optional second line and reference line, and a crosshair tooltip on hover, touch and arrow keys.
 * Redraws at its own width.
 */
export function lineChart(o: LineChartOptions): HTMLElement {
  const height = o.height ?? 150;
  const n = o.values.length;
  const ts = o.dates.map(utc);
  const tip = h('div', { className: 'chart-tip', 'aria-live': 'polite' });
  const plot = h('div', { className: 'chart', tabindex: '0', 'aria-label': o.label, style: `height:${height}px` });
  const legend =
    o.overlay &&
    h(
      'div',
      { className: 'legend' },
      h('span', null, h('i', { className: 'key key-1' }), o.overlay.seriesName),
      h('span', null, h('i', { className: 'key key-2' }), o.overlay.name),
    );
  const wrap = legend ? h('div', null, legend, plot) : plot;
  if (n < 2) {
    plot.append(h('p', { className: 'muted chart-empty', text: 'Not enough data to draw this yet.' }));
    return wrap;
  }

  const all = [...o.values, ...(o.overlay?.values ?? []), ...(o.reference ? [o.reference.value] : [])];
  const lo0 = Math.min(...all);
  const hi0 = Math.max(...all);
  const step = niceStep(hi0 - lo0 || Math.abs(hi0) * 0.1 || 1, 3);
  const lo = Math.floor(lo0 / step) * step;
  const hi = Math.max(Math.ceil(hi0 / step) * step, lo + step);
  const yTicks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) yTicks.push(Number(v.toFixed(6)));
  const padL = Math.ceil(Math.max(...yTicks.map((v) => o.yTick(v).length)) * CHAR_W) + 10;

  let width = 0;
  let cross: SVGElement | null = null;
  let dot: SVGElement | null = null;
  let active = -1;

  const x = (t: number) => padL + ((t - ts[0]) / (ts[n - 1] - ts[0])) * (width - padL - PAD.r);
  const y = (v: number) => PAD.t + ((hi - v) / (hi - lo)) * (height - PAD.t - PAD.b);

  function xTickTimes(): { t: number; text: string }[] {
    const first = new Date(ts[0]);
    const out: { t: number; text: string }[] = [];
    if (o.xTicks === 'years') {
      for (let yr = first.getUTCFullYear() + 1; Date.UTC(yr, 0, 1) <= ts[n - 1]; yr++) out.push({ t: Date.UTC(yr, 0, 1), text: String(yr) });
      // On a narrow screen every year would run into the next: keep the latest and every few before it.
      const every = Math.max(1, Math.ceil(out.length / Math.max(2, Math.floor((width - padL) / YEAR_W))));
      return out.filter((_, i) => (out.length - 1 - i) % every === 0);
    }
    if (o.xTicks === 'days') {
      const day = 86_400_000;
      const days = Math.max(1, Math.round((ts[n - 1] - ts[0]) / day));
      const every = Math.max(1, Math.ceil(days / Math.max(2, Math.floor((width - padL) / DAY_W))));
      for (let i = 0; i <= days; i += every) out.push({ t: ts[0] + i * day, text: DAY_FMT.format(new Date(ts[0] + i * day)) });
      return out;
    }
    const months: number[] = [];
    for (let d = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1); d <= ts[n - 1]; ) {
      months.push(d);
      const dd = new Date(d);
      d = Date.UTC(dd.getUTCFullYear(), dd.getUTCMonth() + 1, 1);
    }
    const every = Math.max(1, Math.ceil(months.length / Math.max(2, Math.floor((width - padL) / 70))));
    return months.filter((_, i) => i % every === 0).map((t) => ({ t, text: fmtMonth(t) }));
  }

  function path(values: number[]): string {
    let d = `M${x(ts[0])},${y(values[0])}`;
    for (let i = 1; i < values.length; i++) d += o.step ? `H${x(ts[i])}V${y(values[i])}` : `L${x(ts[i])},${y(values[i])}`;
    return d;
  }

  function draw(): void {
    const line = path(o.values);
    const base = y(lo);
    const ref = o.reference;
    cross = s('line', { className: 'chart-cross', y1: PAD.t, y2: base, visibility: 'hidden' });
    dot = s('circle', { className: 'chart-dot', r: 4, visibility: 'hidden' });
    const svg = s(
      'svg',
      { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' },
      yTicks.map((v) =>
        s('g', null,
          s('line', { className: v === lo ? 'chart-axis' : 'chart-grid', x1: padL, x2: width - PAD.r, y1: y(v), y2: y(v) }),
          s('text', { className: 'chart-label', x: padL - 8, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, o.yTick(v)),
        ),
      ),
      xTickTimes().map(({ t, text }) => s('text', { className: 'chart-label', x: x(t), y: height - 6, 'text-anchor': 'middle' }, text)),
      s('path', { className: 'chart-area', d: `${line}V${base}H${x(ts[0])}Z` }),
      ref &&
        s('g', null,
          s('line', { className: 'chart-ref', x1: padL, x2: width - PAD.r, y1: y(ref.value), y2: y(ref.value) }),
          s('text', { className: 'chart-label chart-ref-label', x: width - PAD.r, y: y(ref.value) - 5, 'text-anchor': 'end' }, ref.label),
        ),
      o.overlay && s('path', { className: 'chart-line chart-line-2', d: path(o.overlay.values) }),
      s('path', { className: 'chart-line', d: line }),
      s('circle', { className: 'chart-dot', cx: x(ts[n - 1]), cy: y(o.values[n - 1]), r: 4 }),
      cross,
      dot,
    );
    plot.replaceChildren(svg, tip);
    if (active >= 0) show(active);
  }

  /** Index of the point at time `t`: the nearest one, or for a step chart the one in force. */
  function indexAt(t: number): number {
    let a = 0;
    let b = n - 1;
    while (a < b) {
      const mid = (a + b + 1) >> 1;
      if (ts[mid] <= t) a = mid;
      else b = mid - 1;
    }
    if (!o.step && a < n - 1 && t - ts[a] > ts[a + 1] - t) a++;
    return a;
  }

  function show(i: number, atX?: number): void {
    active = i;
    if (!cross || !dot) return;
    const cx = atX ?? x(ts[i]);
    cross.setAttribute('x1', String(cx));
    cross.setAttribute('x2', String(cx));
    dot.setAttribute('cx', String(cx));
    dot.setAttribute('cy', String(y(o.values[i])));
    cross.setAttribute('visibility', 'visible');
    dot.setAttribute('visibility', 'visible');
    const { value, label, extra } = o.tip(i);
    tip.replaceChildren(h('strong', { text: value }), h('span', { text: label }), extra ? h('span', { text: extra }) : '');
    tip.classList.add('on');
    const tw = tip.offsetWidth;
    const left = cx + 12 + tw > width ? cx - 12 - tw : cx + 12;
    tip.style.transform = `translate(${Math.max(0, left)}px, 0)`;
  }

  function hide(): void {
    active = -1;
    cross?.setAttribute('visibility', 'hidden');
    dot?.setAttribute('visibility', 'hidden');
    tip.classList.remove('on');
  }

  plot.addEventListener('pointermove', (e) => {
    const px = e.clientX - plot.getBoundingClientRect().left;
    const clamped = Math.min(Math.max(px, padL), width - PAD.r);
    const t = ts[0] + ((clamped - padL) / (width - padL - PAD.r)) * (ts[n - 1] - ts[0]);
    show(indexAt(t), o.step ? clamped : undefined);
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
  return wrap;
}
