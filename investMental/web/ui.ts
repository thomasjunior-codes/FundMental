// Small pieces the investMental screens share: number formats, a table, bars and a copy button.
import { fmtDate, fmtPct, fmtRupees } from '../../src/lib/format.ts';
import { chip, type Direction, type Tone } from '../../src/ui/parts.ts';
import { h, type Child } from '../../src/ui/dom.ts';

export { fmtDate, fmtRupees };

const MINUS = '−';

/** ₹ with Indian digit grouping: ₹5,00,000. */
export const rs = (n: number): string => (n < 0 ? MINUS : '') + fmtRupees(Math.abs(n));
/** +₹1,234 or −₹1,234. */
export const signedRs = (n: number): string => (Math.round(n) === 0 ? '₹0' : (n > 0 ? '+' : MINUS) + fmtRupees(Math.abs(n)));
/** A fraction as a percent; "–" when missing. */
export const pct = (x: number | null | undefined, signed = false, digits = 1): string => (x == null || !Number.isFinite(x) ? '–' : fmtPct(x, signed, digits));
/** A chart-axis rupee amount: ₹5L, ₹1.2Cr. */
export const axisRs = (v: number): string => (Math.abs(v) >= 1e7 ? `₹${+(v / 1e7).toFixed(1)}Cr` : Math.abs(v) >= 1e5 ? `₹${+(v / 1e5).toFixed(v >= 1e6 ? 0 : 1)}L` : `₹${Math.round(v / 1e3)}k`);
export const num = (x: number | null | undefined, digits = 2): string => (x == null || !Number.isFinite(x) ? '–' : (x < 0 ? MINUS : '') + Math.abs(x).toFixed(digits));

export const toneOf = (x: number | null | undefined, eps = 0): Tone => (x == null || Math.abs(x) <= eps ? 'neutral' : x > 0 ? 'good' : 'bad');
export const dirOf = (x: number | null | undefined, eps = 0): Direction => (x == null || Math.abs(x) <= eps ? 'flat' : x > 0 ? 'up' : 'down');
/** A chip for a signed amount: arrow, tone and the text. */
export const moveChip = (x: number, text: string): HTMLElement => chip(dirOf(x), toneOf(x), text);

/** Text coloured by sign, for table cells. */
export const signed = (x: number, text: string): HTMLElement => h('span', { className: x > 0 ? 'im-pos' : x < 0 ? 'im-neg' : '', text });

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

export interface Col<T> {
  head: string;
  cell: (row: T, index: number) => Child;
  /** Right-aligned figures. */
  num?: boolean;
  /** Shown in a tooltip on the heading. */
  hint?: string;
  className?: string;
  /** Makes the heading a button that sorts the table by this value (numbers high to low first, text A to Z first). */
  sort?: (row: T) => number | string | null | undefined;
}

/** A table that scrolls sideways on a narrow screen, with an optional "show all" for long lists. */
export function dataTable<T>(cols: Col<T>[], rows: T[], o: { empty: string; limit?: number; label: string; className?: string }): HTMLElement {
  if (!rows.length) return h('p', { className: 'empty muted', text: o.empty });
  const limit = o.limit ?? Infinity;
  const body = h('tbody');
  let shown = rows;
  let sortBy = -1;
  let desc = false;
  const heads: HTMLElement[] = [];
  const render = (all: boolean) =>
    body.replaceChildren(
      ...shown.slice(0, all ? shown.length : limit).map((r, i) =>
        h('tr', null, ...cols.map((c) => h('td', { className: `${c.num ? 'num' : ''} ${c.className ?? ''}`.trim() }, c.cell(r, i)))),
      ),
    );
  let all = false;
  const resort = (i: number) => {
    const key = cols[i].sort!;
    desc = sortBy === i ? !desc : !!cols[i].num;
    sortBy = i;
    const val = (r: T) => key(r) ?? (desc ? -Infinity : Infinity);
    shown = [...rows].sort((a, b) => {
      const [x, y] = [val(a), val(b)];
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true });
      return desc ? -c : c;
    });
    heads.forEach((th, j) => {
      th.setAttribute('aria-sort', j === i ? (desc ? 'descending' : 'ascending') : 'none');
      const arrow = th.querySelector('.im-arrow');
      if (arrow) arrow.textContent = j === i ? (desc ? ' ▼' : ' ▲') : '';
    });
    render(all);
  };
  render(false);
  const table = h(
    'table',
    { className: `im-table ${o.className ?? ''}`.trim(), 'aria-label': o.label },
    h('thead', null, h('tr', null, ...cols.map((c, i) => {
          const th = h('th', { className: `${c.num ? 'num' : ''} ${c.className ?? ''}`.trim(), title: c.hint, scope: 'col' });
          if (c.sort) {
            const b = h('button', { type: 'button', className: 'im-sort', title: `Sort by ${c.head.toLowerCase()}` }, c.head, h('span', { className: 'im-arrow', 'aria-hidden': 'true' }));
            b.addEventListener('click', () => resort(i));
            th.append(b);
            th.setAttribute('aria-sort', 'none');
          } else th.textContent = c.head;
          heads[i] = th;
          return th;
        }))),
    body,
  );
  const wrap = h('div', { className: 'im-scroll' }, table);
  if (rows.length <= limit) return wrap;
  const more = h('button', { type: 'button', className: 'more', 'aria-expanded': 'false', text: `Show all ${rows.length.toLocaleString('en-IN')}` });
  let open = false;
  more.addEventListener('click', () => {
    open = !open;
    all = open;
    render(open);
    more.textContent = open ? 'Show fewer' : `Show all ${rows.length.toLocaleString('en-IN')}`;
    more.setAttribute('aria-expanded', String(open));
  });
  return h('div', null, wrap, more);
}

/** A row of labelled figures. */
export function stats(items: { label: string; value: Child; hint?: string }[]): HTMLElement {
  return h(
    'div',
    { className: 'stats' },
    ...items.map((i) => h('div', { className: 'stat', title: i.hint }, h('span', { className: 'stat-label', text: i.label }), h('strong', null, i.value))),
  );
}

/** A horizontal bar for `value` on a scale from −`max` to +`max` (or 0 to `max` if `positive`). */
export function bar(value: number, max: number, o: { positive?: boolean; label: string }): HTMLElement {
  const w = Math.min(1, Math.abs(value) / (max || 1));
  const place = o.positive ? '' : value < 0 ? ';left:auto;right:50%' : ';left:50%';
  const fill = h('i', { className: `im-bar-fill ${value < 0 ? 'neg' : 'pos'}`, style: `width:${(w * (o.positive ? 100 : 50)).toFixed(1)}%${place}` });
  return h('span', { className: `im-bar${o.positive ? '' : ' centered'}`, role: 'img', 'aria-label': o.label }, fill);
}

/** A small tag. */
export const tag = (text: string, title?: string, tone: Tone | '' = ''): HTMLElement => h('span', { className: `im-tag ${tone}`.trim(), title, text });

/** A paragraph of plain text with the usual card-note look. */
export const note = (text: string): HTMLElement => h('p', { className: 'card-note im-note', text });

/** Copies `text`; where the browser (or a sandboxed page) refuses, shows it in a box to copy by hand. */
export function copyButton(label: string, text: () => string): HTMLElement {
  const out = h('div', { className: 'im-copy-out' });
  const btn = h('button', { type: 'button', className: 'pill', text: label });
  btn.addEventListener('click', async () => {
    const value = text();
    try {
      await navigator.clipboard.writeText(value);
      btn.textContent = 'Copied';
      setTimeout(() => (btn.textContent = label), 1800);
      out.replaceChildren();
    } catch {
      const box = h('textarea', { readonly: true, rows: 8, 'aria-label': 'Select all and copy' });
      box.value = value;
      out.replaceChildren(h('p', { className: 'muted', text: 'Copying was blocked here. Select the text below and copy it.' }), box);
      box.focus();
      box.select();
    }
  });
  return h('div', null, btn, out);
}

/** A CSV cell. */
export const csv = (v: string | number | null | undefined): string => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** "2026-11" → "Nov 2026"; a year such as "2026" stays as it is. */
export const periodName = (label: string): string => (/^\d{4}-\d{2}$/.test(label) ? fmtDate(`${label}-01`).replace(/^1 /, '') : label);

/** "27 Nov 2026" or "27 Nov" when the date is in the current year of `ref`. */
export const shortDate = (iso: string, ref: string): string => (iso.slice(0, 4) === ref.slice(0, 4) ? fmtDate(iso).replace(/ \d{4}$/, '') : fmtDate(iso));
