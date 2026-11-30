import { fmtDE, fmtPE } from '../lib/format.ts';
import { techBandLabel } from '../lib/technical.ts';
import type { Score, Stock } from '../lib/types.ts';
import { h, s, type Child } from './dom.ts';

/** NSE's quote page for a symbol. */
export const nseUrl = (symbol: string): string => `https://www.nseindia.com/get-quotes/equity?symbol=${encodeURIComponent(symbol)}`;

const BAND_LABEL: Record<Score['band'], string> = { strong: 'Strong', good: 'Good', fair: 'Fair', weak: 'Weak' };
export const bandLabel = (b: Score['band']): string => BAND_LABEL[b];

/** The long-term score out of 10; hover, focus or tap it for the pillars and reasons (see companyTip.ts). */
function scoreBadge(symbol: string, score: Score): HTMLElement {
  return h('button', {
    type: 'button',
    className: `score ${score.band}`,
    'data-score': symbol,
    'aria-label': `Long-term score ${score.total.toFixed(1)} out of 10, ${BAND_LABEL[score.band]}. Show the reasons.`,
    text: score.total.toFixed(1),
  });
}

/** The technical score out of 10, marked T; hover, focus or tap it for the six readings. */
function techBadge(symbol: string, tech: Score): HTMLElement {
  return h(
    'button',
    {
      type: 'button',
      className: `score tscore ${tech.band}`,
      'data-tech': symbol,
      'aria-label': `Technical score ${tech.total.toFixed(1)} out of 10, ${techBandLabel(tech.band)}. Show the readings.`,
    },
    h('span', { className: 'tscore-t', 'aria-hidden': 'true', text: 'T' }),
    tech.total.toFixed(1),
  );
}

/** PE, marked when it was corrected or looks inflated by a one-off gain (the note says which). */
export function peText(s: { pe: number; peNote?: string | null }): HTMLElement {
  return s.peNote
    ? h('span', { className: 'pe-note', title: s.peNote }, fmtPE(s.pe), h('sup', { 'aria-hidden': 'true', text: '*' }))
    : h('span', { text: fmtPE(s.pe) });
}

/**
 * Symbol (links to NSE; hover or tap for what the company does, see companyTip.ts), its long-term score,
 * its technical score, and name.
 */
export function symbolCell(stock: { symbol: string; name: string; score?: Score; tech?: Score | null }): HTMLElement {
  return h(
    'div',
    { className: 'sym' },
    h(
      'div',
      { className: 'sym-top' },
      h('a', { href: nseUrl(stock.symbol), target: '_blank', rel: 'noopener', className: 'sym-link', 'data-sym': stock.symbol, text: stock.symbol }),
      stock.score && scoreBadge(stock.symbol, stock.score),
      stock.tech && techBadge(stock.symbol, stock.tech),
    ),
    h('span', { className: 'sym-name', text: stock.name }),
  );
}

export interface Row {
  stock: Stock;
  /** Text for the optional last column, e.g. "1.2%". */
  metric?: string;
}

/**
 * Symbol, PE and D/E for each stock (plus an optional measure), the first `show` visible
 * and a button to show the rest.
 */
export function stockRows(rows: Row[], opts: { metricLabel?: string; show?: number; empty: string }): HTMLElement {
  const show = opts.show ?? 8;
  if (!rows.length) return h('p', { className: 'empty', text: opts.empty });
  const withMetric = opts.metricLabel != null;
  const list = h(
    'ul',
    { className: `rows${withMetric ? ' has-metric' : ''}` },
    h(
      'li',
      { className: 'row row-head', 'aria-hidden': 'true' },
      h('span', { text: 'Stock' }),
      h('span', { className: 'num', text: 'PE' }),
      h('span', { className: 'num', text: 'D/E' }),
      withMetric && h('span', { className: 'num', text: opts.metricLabel }),
    ),
    rows.map((r, i) =>
      h(
        'li',
        { className: `row${i >= show ? ' extra' : ''}` },
        symbolCell(r.stock),
        h('span', { className: 'num', 'aria-label': `PE ${fmtPE(r.stock.pe)}` }, peText(r.stock)),
        h('span', { className: 'num', 'aria-label': `Debt to equity ${fmtDE(r.stock.de)}`, text: fmtDE(r.stock.de) }),
        withMetric && h('span', { className: 'num metric', 'aria-label': `${opts.metricLabel} ${r.metric}`, text: r.metric ?? '' }),
      ),
    ),
  );
  if (rows.length <= show) return list;
  const more = h('button', { className: 'more', type: 'button', 'aria-expanded': 'false', text: `Show all ${rows.length}` });
  more.addEventListener('click', () => {
    const open = list.classList.toggle('open');
    more.textContent = open ? 'Show fewer' : `Show all ${rows.length}`;
    more.setAttribute('aria-expanded', String(open));
  });
  return h('div', null, list, more);
}

// ---------- Cards ----------

const COLLAPSED_KEY = 'fm.collapsed';

function readCollapsed(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.map(String) : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(ids: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...ids]));
  } catch {
    /* not remembered; fine */
  }
}

const chevron = () =>
  s('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, s('path', { d: 'M6 9l6 6 6-6' }));

export interface CardOptions {
  /** Remembers whether the card is collapsed, per browser. */
  id: string;
  title: string;
  count?: number;
  /** Stays visible when the card is collapsed, so a minimised card still shows its signal. */
  badge?: Child;
  note?: Child;
  className?: string;
  /** Starts folded on every visit, for reference cards opened only when wanted; opening it isn't remembered. */
  startFolded?: boolean;
}

/** A widget with a title, an optional signal badge, and a button to collapse it to its header. */
export function card(opts: CardOptions, ...body: Child[]): HTMLElement {
  const collapsed = opts.startFolded || readCollapsed().has(opts.id);
  const bodyId = `card-${opts.id}`;
  const toggle = h(
    'button',
    { type: 'button', className: 'collapse', 'aria-expanded': String(!collapsed), 'aria-controls': bodyId, title: collapsed ? 'Expand' : 'Collapse', 'aria-label': `${collapsed ? 'Expand' : 'Collapse'} ${opts.title}` },
    chevron(),
  );
  const el = h(
    'section',
    { className: `card ${opts.className ?? ''}${collapsed ? ' collapsed' : ''}` },
    h(
      'header',
      { className: 'card-head' },
      h('h3', null, opts.title, opts.count != null && h('span', { className: 'count', text: opts.count })),
      h('div', { className: 'card-tools' }, opts.badge, toggle),
    ),
    h('div', { className: 'card-body', id: bodyId }, opts.note != null && h('p', { className: 'card-note' }, opts.note), ...body),
  );
  toggle.addEventListener('click', () => {
    const nowCollapsed = el.classList.toggle('collapsed');
    toggle.setAttribute('aria-expanded', String(!nowCollapsed));
    toggle.title = nowCollapsed ? 'Expand' : 'Collapse';
    toggle.setAttribute('aria-label', `${nowCollapsed ? 'Expand' : 'Collapse'} ${opts.title}`);
    if (opts.startFolded) return;
    const ids = readCollapsed();
    if (nowCollapsed) ids.add(opts.id);
    else ids.delete(opts.id);
    writeCollapsed(ids);
  });
  return el;
}

export type Tone = 'good' | 'bad' | 'neutral';
/** Which way something moved; 'level' for a reading that isn't a move (calm, cheap…). */
export type Direction = 'up' | 'down' | 'flat' | 'level';

const ARROWS: Record<Direction, string> = { up: '▲', down: '▼', flat: '■', level: '●' };

/** A status label: an arrow (or dot) and words, coloured by whether that helps. Never colour alone. */
export function chip(dir: Direction, tone: Tone, text: string): HTMLElement {
  return h('span', { className: `chip ${tone}` }, h('span', { className: 'chip-icon', 'aria-hidden': 'true', text: ARROWS[dir] }), text);
}

/** A small labelled figure: "PB  2.84". */
export function stat(label: string, value: string, hint?: string): HTMLElement {
  return h('div', { className: 'stat', title: hint }, h('span', { className: 'stat-label', text: label }), h('strong', { text: value }));
}
