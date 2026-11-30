import { fmtAge } from '../lib/age.ts';
import { fmtCrore, fmtDate, fmtDE, fmtPct, fmtPctNum } from '../lib/format.ts';
import {
  ANNOUNCEMENT_DAYS,
  DAYS_GROWTH,
  INVENTORY_DAYS_FLOOR,
  MAX_OTHER_INCOME,
  MIN_CASH_CONVERSION,
  PROMOTER_SELLING,
  RECEIVABLE_DAYS_FLOOR,
} from '../lib/redflags.ts';
import { sortStocks, type SortDir, type SortKey } from '../lib/screen.ts';
import { inGroup, OTHER, sectorGroups, type SectorGroup } from '../lib/sectors.ts';
import type { Excluded, FlagGroup, Snapshot, Stock } from '../lib/types.ts';
import { stickyHead } from '../ui/stickyHead.ts';
import { h, type Child } from '../ui/dom.ts';
import { groupPieCard } from '../ui/groupPie.ts';
import { card, peText, symbolCell } from '../ui/parts.ts';

type View = 'in' | 'out';

export interface ListState {
  view: View;
  sort: SortKey;
  dir: SortDir;
  q: string;
  /** In the screen: a sector name, OTHER, or '' for all. */
  sector: string;
  /** Filtered out: one reason group, or '' for all. */
  reason: FlagGroup | '';
}

const KEYS: SortKey[] = ['symbol', 'score', 'tech', 'pe', 'de', 'roce', 'divYield', 'promoter', 'marketCap', 'chg7d', 'ageYears'];
/** The way a column sorts on its first click: cheapest and least indebted first; best returns, biggest and oldest first. */
const FIRST_DIR: Record<SortKey, SortDir> = {
  symbol: 'asc',
  score: 'desc',
  tech: 'desc',
  pe: 'asc',
  de: 'asc',
  roce: 'desc',
  divYield: 'desc',
  promoter: 'desc',
  marketCap: 'desc',
  chg7d: 'desc',
  ageYears: 'desc',
};

const GROUPS: Record<FlagGroup, { label: string; rule: string }> = {
  promoter: { label: 'Promoter holding', rule: '' },
  pe: {
    label: 'PE over the limit',
    rule: 'The PE is now 20 or more: either Yahoo’s PE didn’t match the company’s reported profit (usually a split or bonus it hadn’t adjusted for) and the corrected one is over the limit, or the share price has risen since the last refresh.',
  },
  cash: {
    label: 'Profits vs cash flow',
    rule: `Operating cash flow under ${MIN_CASH_CONVERSION * 100}% of net profit over the last three years, or other income above ${MAX_OTHER_INCOME * 100}% of pre-tax profit. Skipped for financial companies, whose cash flow swings with money lent or held for clients.`,
  },
  balance: {
    label: 'Balance sheet & working capital',
    rule: `Receivable days up ${DAYS_GROWTH}× in two years to ${RECEIVABLE_DAYS_FLOOR}+ days, or inventory days up ${DAYS_GROWTH}× to ${INVENTORY_DAYS_FLOOR}+ days: sales that may not turn into cash. Skipped for financial companies.`,
  },
  governance: {
    label: 'Governance',
    rule: `In the last ${ANNOUNCEMENT_DAYS / 365} years of NSE announcements: a statutory auditor resigning, a default, fraud or arrest, or a forensic audit. Or promoters cutting their stake by ${PROMOTER_SELLING}+ points in a year (not counting a sell-down from above 75% to meet the minimum public shareholding).`,
  },
  regulatory: {
    label: 'Regulatory',
    rule: 'On one of NSE’s surveillance lists for weak or risky companies: long-term ASM, GSM (which includes companies in insolvency) or ESM.',
  },
};
const GROUP_ORDER: FlagGroup[] = ['promoter', 'pe', 'cash', 'balance', 'governance', 'regulatory'];

export function parseListState(query: URLSearchParams): ListState {
  const view: View = query.get('view') === 'out' ? 'out' : 'in';
  const sort = KEYS.find((k) => k === query.get('sort')) ?? 'marketCap';
  const dir = query.get('dir') === 'asc' || query.get('dir') === 'desc' ? (query.get('dir') as SortDir) : FIRST_DIR[sort];
  const reason = GROUP_ORDER.find((g) => g === query.get('reason')) ?? '';
  return { view, sort, dir, q: query.get('q') ?? '', sector: query.get('sector') ?? '', reason };
}

function writeState(st: ListState): void {
  const q = new URLSearchParams({ sort: st.sort, dir: st.dir });
  if (st.view === 'out') q.set('view', 'out');
  if (st.q) q.set('q', st.q);
  if (st.view === 'in' && st.sector) q.set('sector', st.sector);
  if (st.view === 'out' && st.reason) q.set('reason', st.reason);
  // Replace, so sorting doesn't fill the back button's history.
  history.replaceState(null, '', `#/stocks?${q}`);
}

const matches = (s: { symbol: string; name: string; industry: string }, q: string) =>
  !q || s.symbol.toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || s.industry.toLowerCase().includes(q);

// ---------- How the screen works ----------

function screenCard(snap: Snapshot): HTMLElement {
  const c = snap.counts;
  const k = snap.criteria;
  const steps: [string, number][] = [
    ['NSE equities', c.universe],
    [`PE between 0 and ${k.maxPE}`, c.peOk],
    [`Debt to equity under ${k.maxDE}`, c.deOk],
    [`Promoters hold ${k.minPromoter}–${k.maxPromoter}%`, c.promoterOk],
    ['No red flags', c.passed],
  ];
  const byGroup = new Map<FlagGroup, number>();
  for (const x of snap.excluded) for (const g of new Set(x.flags.map((f) => f.group))) byGroup.set(g, (byGroup.get(g) ?? 0) + 1);

  const rule = (title: string, text: Child, count?: number) =>
    h('li', null, h('strong', null, title, count != null && h('span', { className: 'count', text: count })), h('p', null, text));

  return card(
    {
      id: 'screen-rules',
      title: 'How stocks are picked',
      // Folded, it still says how many get through.
      badge: h('span', { className: 'muted small-badge', text: `${c.passed} of ${c.universe.toLocaleString('en-IN')} pass` }),
      className: 'rules-card',
      startFolded: true,
    },
    h(
      'div',
      { className: 'rules' },
      h(
        'ol',
        { className: 'funnel', 'aria-label': 'Stocks left after each rule' },
        steps.map(([label, n]) =>
          h(
            'li',
            null,
            h('span', { className: 'funnel-label', text: label }),
            h('span', { className: 'funnel-bar' }, h('i', { style: `width:${Math.max(0.5, (n / c.universe) * 100).toFixed(1)}%` })),
            h('strong', { className: 'num', text: n.toLocaleString('en-IN') }),
          ),
        ),
      ),
      h(
        'ul',
        { className: 'rule-list' },
        rule('Red flags', 'A stock is filtered out for any one of these. Counts are stocks flagged; one can have several flags.'),
        (['pe', 'cash', 'balance', 'governance', 'regulatory'] as const).map((g) => rule(GROUPS[g].label, GROUPS[g].rule, byGroup.get(g) ?? 0)),
        rule(
          'Not checked',
          'Related-party transactions: NSE and BSE publish them only as per-company filings, with no free feed to screen, so read them on the company’s NSE page. Promoter pledges: NSE’s pledge feed returns no data. Global sanctions lists: they don’t map to NSE symbols and rarely name Indian listed companies.',
        ),
      ),
    ),
  );
}

// ---------- Sector pie ----------

/** ₹ in lakh crore: 6.01e13 → "₹60.1 L Cr". */
const lakhCrore = (rupees: number) => `₹${(rupees / 1e12).toLocaleString('en-IN', { maximumFractionDigits: 1 })} L Cr`;

function sectorCard(groups: SectorGroup[], selected: () => string, onSelect: (key: string) => void): HTMLElement {
  return groupPieCard({
    id: 'sectors',
    title: 'Sector split',
    note: 'Stocks in the screen. Pick a sector to list only its stocks below.',
    groups,
    unit: 'stock',
    size: { label: 'Market cap', format: lakhCrore, center: (t) => ({ value: lakhCrore(t).replace(' L Cr', ''), label: 'lakh crore' }) },
    label: 'Stocks in the screen by sector',
    selected,
    onSelect,
  });
}

// ---------- Tables ----------

interface Column {
  key: SortKey | null;
  label: string;
  className: string;
  title?: string;
}

const AGE_TITLE = 'How old the company is: years since it was founded or incorporated, or since it listed on NSE when its profile doesn’t give a founding year';
const CHG_TITLE = 'Price change over the last 7 days, from the latest daily prices';

const IN_COLUMNS: Column[] = [
  { key: 'symbol', label: 'Stock', className: 'col-stock' },
  { key: null, label: 'Industry', className: 'col-industry' },
  { key: 'chg7d', label: '7D %', className: 'num', title: CHG_TITLE },
  { key: 'pe', label: 'PE', className: 'num', title: 'Price to earnings, moved with the price each day. * marks a PE that was corrected or looks inflated by a one-off gain (hover it for why)' },
  { key: 'de', label: 'D/E', className: 'num' },
  { key: 'roce', label: 'ROCE %', className: 'num', title: 'Return on capital employed, latest year: operating profit ÷ (total assets − current liabilities)' },
  { key: 'divYield', label: 'Div %', className: 'num', title: 'Dividend yield: dividends paid in the last year (special dividends included) as a percent of the share price' },
  { key: 'promoter', label: 'Promoter %', className: 'num col-promoter', title: 'Promoter and promoter group holding, latest quarter' },
  { key: 'marketCap', label: 'Mcap (₹ Cr)', className: 'num' },
  { key: 'ageYears', label: 'Age', className: 'num col-age', title: AGE_TITLE },
];

const OUT_COLUMNS: Column[] = [
  { key: 'symbol', label: 'Stock', className: 'col-stock' },
  { key: null, label: 'Why it’s filtered out', className: 'col-why' },
  { key: 'chg7d', label: '7D %', className: 'num', title: CHG_TITLE },
  { key: 'pe', label: 'PE', className: 'num' },
  { key: 'de', label: 'D/E', className: 'num' },
  { key: 'promoter', label: 'Promoter %', className: 'num' },
  { key: 'ageYears', label: 'Age', className: 'num col-age', title: AGE_TITLE },
];

/** 7-day move, signed, coloured by direction (with the sign, never colour alone). */
function chgCell(chg: number | null | undefined): HTMLElement {
  return h('td', { className: `num chg ${chg == null ? '' : chg > 0 ? 'up' : chg < 0 ? 'down' : ''}`, text: chg == null ? '–' : fmtPct(chg, true) });
}

/** "58 yrs" over "Est. 1968" or "Listed 2008". */
function ageCell(s: { ageYears?: number | null; founded?: number | null; listed?: string | null }): HTMLElement {
  const since = s.founded ? `Est. ${s.founded}` : s.listed ? `Listed ${s.listed.slice(0, 4)}` : '';
  const title = s.founded ? `Founded or incorporated in ${s.founded}${s.listed ? `; listed on NSE ${fmtDate(s.listed)}` : ''}` : s.listed ? `Listed on NSE ${fmtDate(s.listed)}; founding year not in its profile` : '';
  return h('td', { className: 'num col-age', title }, h('div', { text: fmtAge(s.ageYears) }), since && h('div', { className: 'age-since', text: since }));
}

function inRow(s: Stock): HTMLElement {
  return h(
    'tr',
    null,
    h('td', { className: 'col-stock' }, symbolCell(s)),
    h('td', { className: 'col-industry', text: s.industry }),
    chgCell(s.chg7d),
    h('td', { className: 'num' }, peText(s)),
    h('td', { className: 'num', text: fmtDE(s.de) }),
    h('td', { className: 'num', text: fmtPctNum(s.roce) }),
    h('td', { className: 'num', text: fmtPctNum(s.divYield, 2) }),
    h('td', { className: 'num col-promoter', text: fmtPctNum(s.promoter) }),
    h('td', { className: 'num', text: fmtCrore(s.marketCap) }),
    ageCell(s),
  );
}

function outRow(x: Excluded): HTMLElement {
  return h(
    'tr',
    null,
    h('td', { className: 'col-stock' }, symbolCell(x)),
    h(
      'td',
      { className: 'col-why' },
      h('ul', { className: 'flags' }, x.flags.map((f) => h('li', null, h('span', { className: `flag-tag ${f.group}`, text: GROUPS[f.group].label }), ' ', f.text))),
    ),
    chgCell(x.chg7d),
    h('td', { className: 'num' }, peText(x)),
    h('td', { className: 'num', text: fmtDE(x.de) }),
    h('td', { className: 'num', text: fmtPctNum(x.promoter) }),
    ageCell(x),
  );
}

// ---------- Screen ----------

export function stocksScreen(snap: Snapshot, initial: ListState): HTMLElement {
  const st = { ...initial };
  const groups = sectorGroups(snap.stocks);
  if (st.sector && !groups.some((g) => g.key === st.sector)) st.sector = '';
  const table = h('table', { className: 'table' });
  const scroller = h('div', { className: 'table-scroll' }, table);
  const shown = h('div', { className: 'list-count', 'aria-live': 'polite' });
  const sectors = sectorCard(groups, () => st.sector, (key) => {
    st.sector = key;
    render();
  });

  const viewButtons = (['in', 'out'] as const).map((v) =>
    h('button', { type: 'button', 'aria-pressed': String(v === st.view) }, v === 'in' ? 'In the screen' : 'Filtered out', h('span', { className: 'count', text: v === 'in' ? snap.stocks.length : snap.excluded.length })),
  );
  viewButtons.forEach((b, i) =>
    b.addEventListener('click', () => {
      st.view = i === 0 ? 'in' : 'out';
      // ROCE and dividend aren't in the filtered-out table; fall back to its default order.
      if (st.view === 'out' && st.sort !== 'score' && st.sort !== 'tech' && !OUT_COLUMNS.some((c) => c.key === st.sort)) {
        st.sort = 'marketCap';
        st.dir = FIRST_DIR.marketCap;
      }
      viewButtons.forEach((o, j) => o.setAttribute('aria-pressed', String(i === j)));
      render();
    }),
  );

  function sortButton(key: SortKey, label: string, title?: string): HTMLElement {
    const on = key === st.sort;
    const btn = h('button', { type: 'button', className: 'sort', title }, label, h('span', { className: 'sort-arrow', 'aria-hidden': 'true', text: on ? (st.dir === 'asc' ? '▲' : '▼') : '' }));
    btn.addEventListener('click', () => {
      st.dir = st.sort === key ? (st.dir === 'asc' ? 'desc' : 'asc') : FIRST_DIR[key];
      st.sort = key;
      render();
    });
    return btn;
  }

  function head(columns: Column[]): HTMLElement {
    const ariaSort = (keys: SortKey[]) => (keys.includes(st.sort) ? (st.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    return h(
      'thead',
      null,
      h(
        'tr',
        null,
        columns.map((c) => {
          if (!c.key) return h('th', { className: c.className, scope: 'col', text: c.label });
          // The stock column sorts by name, by the long-term score or by the technical score shown beside each ticker.
          if (c.key === 'symbol') {
            return h(
              'th',
              { className: c.className, scope: 'col', 'aria-sort': ariaSort(['symbol', 'score', 'tech']) },
              h(
                'span',
                { className: 'sort-pair' },
                sortButton('symbol', c.label),
                sortButton('score', 'Score', 'Long-term (fundamental) score out of 10: hover any score for the reasons'),
                sortButton('tech', 'Tech', 'Technical score out of 10 from moving averages, RSI, Bollinger bands, OBV and volume, support and resistance, and the trendline'),
              ),
            );
          }
          return h('th', { className: c.className, scope: 'col', 'aria-sort': ariaSort([c.key]) }, sortButton(c.key, c.label, c.title));
        }),
      ),
    );
  }

  function reasonFilter(): HTMLElement {
    const counts = new Map<FlagGroup, number>();
    for (const x of snap.excluded) for (const g of new Set(x.flags.map((f) => f.group))) counts.set(g, (counts.get(g) ?? 0) + 1);
    const choices: (FlagGroup | '')[] = ['', ...GROUP_ORDER.filter((g) => counts.get(g))];
    return h(
      'div',
      { className: 'chips', role: 'group', 'aria-label': 'Show stocks filtered out for' },
      choices.map((g) => {
        const b = h('button', { type: 'button', className: 'chip-btn', 'aria-pressed': String(st.reason === g) }, g ? GROUPS[g].label : 'All reasons', g && h('span', { className: 'count', text: counts.get(g) ?? 0 }));
        b.addEventListener('click', () => {
          st.reason = g;
          render();
        });
        return b;
      }),
    );
  }

  const reasons = h('div');

  function render(): void {
    writeState(st);
    const q = st.q.trim().toLowerCase();
    sectors.hidden = st.view !== 'in';
    if (st.view === 'in') {
      reasons.replaceChildren();
      const group = groups.find((g) => g.key === st.sector);
      const rows = sortStocks(snap.stocks.filter((s) => matches(s, q) && (!group || inGroup(s, group))), st.sort, st.dir);
      shown.replaceChildren(
        h('span', { className: 'muted', text: q || group ? `${rows.length} of ${snap.stocks.length} stocks` : `${rows.length} stocks` }),
        group
          ? h('button', { type: 'button', className: 'pill', title: 'Show all sectors', onclick: () => { st.sector = ''; render(); } }, group.key === OTHER ? 'Other sectors' : group.label, h('span', { 'aria-hidden': 'true', text: ' ✕' }))
          : '',
      );
      const body = h('tbody', null, rows.map(inRow));
      if (!rows.length) body.append(h('tr', null, h('td', { colspan: String(IN_COLUMNS.length), className: 'empty', text: 'No stock matches that search.' })));
      table.replaceChildren(head(IN_COLUMNS), body);
      // Keep the pie's selection in step when the filter is cleared from the table.
      sectors.querySelectorAll('.legend-row').forEach((r) => r.setAttribute('aria-pressed', String(r.getAttribute('data-key') === st.sector)));
      sectors.querySelectorAll('.donut-seg').forEach((g) => g.classList.toggle('dim', !!st.sector && g.getAttribute('data-key') !== st.sector));
    } else {
      reasons.replaceChildren(reasonFilter());
      const rows = sortStocks(
        snap.excluded.filter((x) => matches(x, q) && (!st.reason || x.flags.some((f) => f.group === st.reason))),
        st.sort,
        st.dir,
      );
      shown.replaceChildren(h('span', { className: 'muted', text: `${rows.length} of ${snap.excluded.length} filtered-out stocks` }));
      const body = h('tbody', null, rows.map(outRow));
      if (!rows.length) body.append(h('tr', null, h('td', { colspan: String(OUT_COLUMNS.length), className: 'empty', text: 'No stock matches that search.' })));
      table.replaceChildren(head(OUT_COLUMNS), body);
    }
  }

  const search = h('input', {
    type: 'search',
    className: 'search',
    placeholder: 'Search symbol, name or industry',
    'aria-label': 'Search stocks',
    value: st.q,
  });
  search.addEventListener('input', () => {
    st.q = search.value;
    render();
  });

  render();
  return h(
    'div',
    { className: 'screen' },
    h('section', { className: 'section' }, screenCard(snap)),
    h('section', { className: 'section' }, sectors),
    h(
      'section',
      { className: 'section' },
      h(
        'div',
        { className: 'section-head' },
        h('div', { className: 'seg', role: 'group', 'aria-label': 'Which stocks' }, viewButtons),
        search,
      ),
      reasons,
      h('div', { className: 'card table-card' }, shown, scroller, stickyHead(scroller, table)),
    ),
  );
}
