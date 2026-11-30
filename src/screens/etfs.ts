import { CATEGORY_LABEL, LIQUID_MIN } from '../lib/etfs.ts';
import { fmtAge } from '../lib/age.ts';
import { fmtDate, fmtPctNum } from '../lib/format.ts';
import { OTHER, sectorGroups } from '../lib/sectors.ts';
import type { Etf } from '../lib/types.ts';
import { stickyHead } from '../ui/stickyHead.ts';
import { h } from '../ui/dom.ts';
import { groupPieCard } from '../ui/groupPie.ts';
import { card, nseUrl } from '../ui/parts.ts';

type View = 'liquid' | 'thin';
type EtfKey = 'symbol' | 'indexPe' | 'premium' | 'return1y' | 'return30d' | 'return7d' | 'offHigh' | 'vs200' | 'tradedValue' | 'ageYears';
type Dir = 'asc' | 'desc';

export interface EtfState {
  view: View;
  sort: EtfKey;
  dir: Dir;
  q: string;
  /** A category label, OTHER, or '' for all. */
  cat: string;
}

const KEYS: EtfKey[] = ['symbol', 'indexPe', 'premium', 'return1y', 'return30d', 'return7d', 'offHigh', 'vs200', 'tradedValue', 'ageYears'];
/** First click: cheapest index and smallest premium first; best returns and most traded first; nearest the high first. */
const FIRST_DIR: Record<EtfKey, Dir> = {
  symbol: 'asc',
  indexPe: 'asc',
  premium: 'asc',
  return1y: 'desc',
  return30d: 'desc',
  return7d: 'desc',
  offHigh: 'asc',
  vs200: 'desc',
  tradedValue: 'desc',
  ageYears: 'desc',
};

export function parseEtfState(query: URLSearchParams): EtfState {
  const sort = KEYS.find((k) => k === query.get('sort')) ?? 'tradedValue';
  const dir = query.get('dir') === 'asc' || query.get('dir') === 'desc' ? (query.get('dir') as Dir) : FIRST_DIR[sort];
  return { view: query.get('view') === 'thin' ? 'thin' : 'liquid', sort, dir, q: query.get('q') ?? '', cat: query.get('cat') ?? '' };
}

function writeState(st: EtfState): void {
  const q = new URLSearchParams({ sort: st.sort, dir: st.dir });
  if (st.view === 'thin') q.set('view', 'thin');
  if (st.q) q.set('q', st.q);
  if (st.cat) q.set('cat', st.cat);
  history.replaceState(null, '', `#/etfs?${q}`);
}

/** Sorted copy; ETFs missing the figure (no index PE for gold, say) go last either way. */
function sortEtfs(rows: Etf[], key: EtfKey, dir: Dir): Etf[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (key === 'symbol') return a.symbol.localeCompare(b.symbol) * sign;
    const x = a[key] ?? null;
    const y = b[key] ?? null;
    if (x == null || y == null) return x == null && y == null ? a.symbol.localeCompare(b.symbol) : x == null ? 1 : -1;
    return (x - y) * sign || a.symbol.localeCompare(b.symbol);
  });
}

const isLiquid = (e: Etf) => (e.tradedValue ?? 0) >= LIQUID_MIN;
const MINUS = '−';
const signed = (n: number | null) => (n == null ? '–' : `${n > 0 ? '+' : n < 0 ? MINUS : ''}${Math.abs(n).toFixed(1)}`);
/** Rupees a day → ₹ crore: 3.08e9 → "308.6". */
const crore = (n: number | null) => (n == null ? '–' : (n / 1e7).toLocaleString('en-IN', { maximumFractionDigits: n < 1e8 ? 2 : 1 }));
const matches = (e: Etf, q: string) => !q || [e.symbol, e.name, e.fundHouse, e.underlying].some((s) => s.toLowerCase().includes(q));

function etfCell(e: Etf): HTMLElement {
  return h(
    'div',
    { className: 'sym' },
    h('a', { href: nseUrl(e.symbol), target: '_blank', rel: 'noopener', className: 'sym-link', 'data-etf': e.symbol, text: e.symbol }),
    h('span', { className: 'sym-name', text: e.name }),
  );
}

// ---------- How to read it ----------

function aboutCard(etfs: Etf[]): HTMLElement {
  const liquid = etfs.filter(isLiquid).length;
  const item = (title: string, text: string) => h('li', null, h('strong', { text: title }), h('p', { text }));
  return card(
    {
      id: 'etf-about',
      title: 'How to read this page',
      badge: h('span', { className: 'muted small-badge', text: `${liquid} of ${etfs.length} liquid` }),
      startFolded: true,
    },
    h(
      'ul',
      { className: 'rule-list rule-cols' },
      item('Liquid', `Traded ₹${LIQUID_MIN / 1e7} crore or more a day on average over the last 20 sessions. Thinly traded ETFs have wide bid–ask spreads and prices that drift from their value; they're listed separately.`),
      item('Index PE', 'The price-to-earnings of the index an equity ETF follows (from NSE), so you can judge how expensive what it holds is. Not shown for gold, silver, debt, international or BSE indices.'),
      item('Premium', 'How far the price is above (+) or below (−) the fund’s indicative value (iNAV). Within ±0.5% is normal; much more means you pay over the odds or the market maker is away.'),
      item('Returns and trend', '1-year, 30-day and 7-day price returns; how far below its 52-week high; and the last close against its 200-day average. In the app they’re worked out from the latest daily prices every few hours.'),
      item('Age', 'Time since the ETF listed on NSE, which for an ETF is about when the fund started.'),
      item('Not shown', 'Expense ratio, assets under management and tracking error: no free source publishes them for every ETF in a form that can be read daily. Check them on the fund house’s factsheet.'),
    ),
  );
}

// ---------- Table ----------

interface Column {
  key: EtfKey | null;
  label: string;
  className: string;
  title?: string;
}

const COLUMNS: Column[] = [
  { key: 'symbol', label: 'ETF', className: 'col-stock' },
  { key: null, label: 'Fund house', className: 'col-house' },
  { key: null, label: 'Tracks', className: 'col-industry' },
  { key: 'indexPe', label: 'Index PE', className: 'num', title: 'PE of the index the ETF tracks (equity ETFs on NSE indices)' },
  { key: 'premium', label: 'Premium %', className: 'num', title: 'Price above (+) or below (−) the fund’s indicative value (iNAV)' },
  { key: 'return1y', label: '1Y %', className: 'num', title: 'Price return over the last year' },
  { key: 'return30d', label: '30D %', className: 'num', title: 'Price return over the last 30 days' },
  { key: 'return7d', label: '7D %', className: 'num', title: 'Price return over the last 7 days, from the latest daily prices' },
  { key: 'offHigh', label: 'Off high %', className: 'num', title: 'How far below its 52-week high' },
  { key: 'vs200', label: 'vs 200 DMA %', className: 'num', title: 'Last close against the 200-day average' },
  { key: 'tradedValue', label: 'Traded (₹ Cr/day)', className: 'num', title: 'Average daily traded value over the last 20 sessions' },
  { key: 'ageYears', label: 'Age', className: 'num col-age', title: 'How old the fund is: time since it listed on NSE, which for an ETF is about when it launched' },
];

function row(e: Etf): HTMLElement {
  return h(
    'tr',
    null,
    h('td', { className: 'col-stock' }, etfCell(e)),
    h('td', { className: 'col-house', text: e.fundHouse || '–' }),
    h('td', { className: 'col-industry', title: CATEGORY_LABEL[e.category], text: e.underlying }),
    h('td', { className: 'num', text: e.indexPe == null ? '–' : e.indexPe.toFixed(1) }),
    h('td', { className: 'num', text: e.premium == null ? '–' : signed(e.premium) }),
    h('td', { className: 'num', text: signed(e.return1y) }),
    h('td', { className: 'num', text: signed(e.return30d) }),
    h('td', { className: `num chg ${e.return7d == null ? '' : e.return7d > 0 ? 'up' : e.return7d < 0 ? 'down' : ''}`, text: signed(e.return7d ?? null) }),
    h('td', { className: 'num', text: e.offHigh == null ? '–' : fmtPctNum(e.offHigh) }),
    h('td', { className: 'num', text: signed(e.vs200) }),
    h('td', { className: 'num', text: crore(e.tradedValue) }),
    h(
      'td',
      { className: 'num col-age', title: e.listed ? `Listed on NSE ${fmtDate(e.listed)}` : '' },
      h('div', { text: fmtAge(e.ageYears) }),
      e.listed && h('div', { className: 'age-since', text: `Since ${e.listed.slice(0, 4)}` }),
    ),
  );
}

export function etfsScreen(etfs: Etf[], initial: EtfState): HTMLElement {
  if (!etfs.length) {
    return h('div', { className: 'screen' }, h('div', { className: 'card notice' }, h('h2', { text: 'No ETF data' }), h('p', { text: 'NSE’s ETF figures weren’t available in the last refresh; they’ll be back after the next one.' })));
  }
  const st = { ...initial };
  const byView = (v: View) => etfs.filter((e) => (v === 'liquid' ? isLiquid(e) : !isLiquid(e)));
  const groupOf = (e: Etf) => CATEGORY_LABEL[e.category];
  let groups = sectorGroups(byView(st.view), { groupOf, sizeOf: (e) => e.tradedValue ?? 0, noun: 'categories' });
  const table = h('table', { className: 'table etf-table' });
  const scroller = h('div', { className: 'table-scroll' }, table);
  const shown = h('div', { className: 'list-count', 'aria-live': 'polite' });
  const pieHolder = h('div');

  const drawPie = () =>
    pieHolder.replaceChildren(
      groupPieCard({
        id: 'etf-categories',
        title: 'Category split',
        note: `${st.view === 'liquid' ? 'Liquid' : 'Thinly traded'} ETFs. Pick a category to list only its ETFs below.`,
        groups,
        unit: 'ETF',
        size: {
          label: 'Traded value',
          format: (v) => `₹${crore(v)} Cr/day`,
          center: (t) => ({ value: `₹${(t / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`, label: 'crore a day' }),
        },
        label: 'ETFs by category',
        selected: () => st.cat,
        onSelect: (key) => {
          st.cat = key;
          render();
        },
      }),
    );

  const viewButtons = (['liquid', 'thin'] as const).map((v) =>
    h('button', { type: 'button', 'aria-pressed': String(v === st.view) }, v === 'liquid' ? 'Liquid' : 'Thinly traded', h('span', { className: 'count', text: byView(v).length })),
  );
  viewButtons.forEach((b, i) =>
    b.addEventListener('click', () => {
      st.view = i === 0 ? 'liquid' : 'thin';
      st.cat = '';
      viewButtons.forEach((o, j) => o.setAttribute('aria-pressed', String(i === j)));
      groups = sectorGroups(byView(st.view), { groupOf, sizeOf: (e) => e.tradedValue ?? 0, noun: 'categories' });
      drawPie();
      render();
    }),
  );

  function sortButton(key: EtfKey, label: string, title?: string): HTMLElement {
    const on = key === st.sort;
    const btn = h('button', { type: 'button', className: 'sort', title }, label, h('span', { className: 'sort-arrow', 'aria-hidden': 'true', text: on ? (st.dir === 'asc' ? '▲' : '▼') : '' }));
    btn.addEventListener('click', () => {
      st.dir = st.sort === key ? (st.dir === 'asc' ? 'desc' : 'asc') : FIRST_DIR[key];
      st.sort = key;
      render();
    });
    return btn;
  }

  function render(): void {
    writeState(st);
    const q = st.q.trim().toLowerCase();
    const group = groups.find((g) => g.key === st.cat);
    const pool = byView(st.view);
    const rows = sortEtfs(pool.filter((e) => matches(e, q) && (!group || group.sectors.includes(groupOf(e)))), st.sort, st.dir);
    shown.replaceChildren(
      h('span', { className: 'muted', text: q || group ? `${rows.length} of ${pool.length} ETFs` : `${rows.length} ETFs` }),
      group
        ? h('button', { type: 'button', className: 'pill', title: 'Show all categories', onclick: () => { st.cat = ''; render(); } }, group.key === OTHER ? 'Other categories' : group.label, h('span', { 'aria-hidden': 'true', text: ' ✕' }))
        : '',
    );
    const head = h(
      'thead',
      null,
      h(
        'tr',
        null,
        COLUMNS.map((c) =>
          c.key
            ? h('th', { className: c.className, scope: 'col', 'aria-sort': c.key === st.sort ? (st.dir === 'asc' ? 'ascending' : 'descending') : 'none' }, sortButton(c.key, c.label, c.title))
            : h('th', { className: c.className, scope: 'col', text: c.label }),
        ),
      ),
    );
    const body = h('tbody', null, rows.map(row));
    if (!rows.length) body.append(h('tr', null, h('td', { colspan: String(COLUMNS.length), className: 'empty', text: 'No ETF matches that search.' })));
    table.replaceChildren(head, body);
    pieHolder.querySelectorAll('.legend-row').forEach((r) => r.setAttribute('aria-pressed', String(r.getAttribute('data-key') === st.cat)));
    pieHolder.querySelectorAll('.donut-seg').forEach((g) => g.classList.toggle('dim', !!st.cat && g.getAttribute('data-key') !== st.cat));
  }

  const search = h('input', { type: 'search', className: 'search', placeholder: 'Search symbol, name, fund house or index', 'aria-label': 'Search ETFs', value: st.q });
  search.addEventListener('input', () => {
    st.q = search.value;
    render();
  });

  drawPie();
  render();
  return h(
    'div',
    { className: 'screen' },
    h('section', { className: 'section' }, aboutCard(etfs)),
    h('section', { className: 'section' }, pieHolder),
    h(
      'section',
      { className: 'section' },
      h('div', { className: 'section-head' }, h('div', { className: 'seg', role: 'group', 'aria-label': 'Which ETFs' }, viewButtons), search),
      h('div', { className: 'card table-card' }, shown, scroller, stickyHead(scroller, table)),
    ),
  );
}
