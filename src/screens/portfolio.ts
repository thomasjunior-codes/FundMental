import { loadEquities, loadQuotes } from '../data.ts';
import { fmtDate, fmtPct, fmtRupees } from '../lib/format.ts';
import {
  addBuy,
  buildReference,
  cleanSymbol,
  editHolding,
  exportJson,
  fmtMoney,
  insights,
  loadHoldings,
  mergeImport,
  noReference,
  parseImport,
  positive,
  removeHolding,
  resolve,
  saveHoldings,
  hasPortfolioFile,
  searchSecurities,
  totals,
  type Holding,
  type Insight,
  type Match,
  type Position,
  type Reference,
} from '../lib/portfolio.ts';
import { sectorGroups } from '../lib/sectors.ts';
import type { Snapshot } from '../lib/types.ts';
import { h } from '../ui/dom.ts';
import { groupPieCard } from '../ui/groupPie.ts';
import { card, chip, peText, stat, symbolCell } from '../ui/parts.ts';

/** Tells the header that the number of holdings changed. */
export const PORTFOLIO_EVENT = 'fm:portfolio';

const KIND_LABEL: Record<Match['kind'], string> = { screen: 'In screen', filtered: 'Filtered out', equity: 'NSE stock', etf: 'ETF' };
const signed = (n: number, text: string) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${text}`;
const tone = (n: number | null) => (n == null ? '' : n > 0 ? 'up' : n < 0 ? 'down' : '');

// ---------- The add form ----------

interface FormApi {
  el: HTMLElement;
}

function addForm(snap: Snapshot, getRef: () => Reference, onAdd: (h: Holding) => string): FormApi {
  const q = h('input', {
    type: 'text',
    id: 'pf-q',
    className: 'search pf-q',
    placeholder: 'TCS, Infosys, NIFTYBEES…',
    autocomplete: 'off',
    autocapitalize: 'characters',
    spellcheck: 'false',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': 'pf-suggest',
  });
  const qty = h('input', { type: 'text', id: 'pf-qty', className: 'search', inputmode: 'decimal', placeholder: 'e.g. 25', autocomplete: 'off' });
  const avg = h('input', { type: 'text', id: 'pf-avg', className: 'search', inputmode: 'decimal', placeholder: 'e.g. 3,450.50', autocomplete: 'off' });
  const list = h('ul', { className: 'pf-suggest', id: 'pf-suggest', role: 'listbox', hidden: true });
  const msg = h('p', { className: 'pf-msg', 'aria-live': 'polite' });
  let matches: Match[] = [];
  let active = -1;

  const closeList = () => {
    list.hidden = true;
    q.setAttribute('aria-expanded', 'false');
    active = -1;
  };
  const choose = (m: Match) => {
    q.value = m.symbol;
    closeList();
    qty.focus();
  };
  const drawList = () => {
    matches = searchSecurities(q.value, snap, getRef());
    list.replaceChildren(
      ...matches.map((m, i) => {
        const li = h(
          'li',
          { role: 'option', id: `pf-opt-${i}`, 'aria-selected': String(i === active), className: i === active ? 'on' : '' },
          h('span', { className: 'pf-opt-sym', text: m.symbol }),
          h('span', { className: 'pf-opt-name', text: m.name }),
          h('span', { className: `tag ${m.kind === 'screen' ? 'in' : ''}`, text: KIND_LABEL[m.kind] }),
        );
        // mousedown, not click: the input's blur would close the list before a click lands.
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          choose(m);
        });
        return li;
      }),
    );
    list.hidden = !matches.length;
    q.setAttribute('aria-expanded', String(matches.length > 0));
  };
  q.addEventListener('input', () => {
    active = -1;
    drawList();
  });
  q.addEventListener('focus', () => q.value && drawList());
  q.addEventListener('blur', closeList);
  q.addEventListener('keydown', (e) => {
    if (!matches.length || list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
      drawList();
      q.setAttribute('aria-activedescendant', `pf-opt-${active}`);
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      choose(matches[active]);
    } else if (e.key === 'Escape') closeList();
  });

  const field = (label: string, input: HTMLElement, optional: boolean, extra?: HTMLElement) =>
    h('div', { className: `pf-field${extra ? ' pf-field-sec' : ''}` }, h('label', { for: input.id }, label, optional && h('small', { text: ' optional' })), input, extra);

  const form = h(
    'form',
    { className: 'pf-form', novalidate: true },
    field('Security', q, false, list),
    field('Quantity', qty, true),
    field('Average buy price ₹', avg, true),
    h('button', { type: 'submit', className: 'pf-add', text: 'Add' }),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = q.value.trim();
    const cleaned = cleanSymbol(typed);
    const found = searchSecurities(typed, snap, getRef(), 1)[0];
    // The exact symbol if there is one; otherwise the best match for what was typed ("Infosys" → INFY); otherwise the text as a symbol.
    const symbol = found ? found.symbol : cleaned;
    if (!symbol) {
      msg.className = 'pf-msg bad';
      msg.textContent = 'Type an NSE symbol or a company name, then pick it from the list.';
      return;
    }
    const quantity = positive(qty.value);
    const avgPrice = positive(avg.value);
    if (qty.value.trim() && quantity == null) return void Object.assign(msg, { className: 'pf-msg bad', textContent: 'Quantity should be a number above zero, or left blank.' });
    if (avg.value.trim() && avgPrice == null) return void Object.assign(msg, { className: 'pf-msg bad', textContent: 'Average price should be a number above zero, or left blank.' });
    msg.className = 'pf-msg';
    msg.textContent = onAdd({ symbol, quantity, avgPrice });
    q.value = qty.value = avg.value = '';
    closeList();
    q.focus();
  });
  return { el: h('div', null, form, msg) };
}

// ---------- Summary, insights, table ----------

function summaryCard(rows: Position[], ref: Reference, loading: boolean): HTMLElement {
  const t = totals(rows);
  const dated = rows.map((r) => r.priceDate).filter((d): d is string => !!d).sort();
  const asOf = dated.at(-1);
  const inScreen = rows.filter((r) => r.kind === 'screen').length;
  const equities = rows.filter((r) => r.kind !== 'etf').length;
  const stats = [
    stat('Holdings', String(rows.length), `${rows.filter((r) => r.kind === 'etf').length} ETFs`),
    stat('In the screen', equities ? `${inScreen} of ${equities}` : '–', 'Stocks that pass PE, debt, promoter and red-flag rules'),
  ];
  if (t.valued) {
    stats.push(stat('Current value', fmtMoney(t.value), `${t.valued} of ${rows.length} holdings have a quantity and a price`));
    if (t.dayChange) stats.push(stat('Today', signed(t.dayChange, fmtMoney(Math.abs(t.dayChange))), 'Move in the last session'));
  }
  if (t.withCost) {
    stats.push(stat('Invested', fmtMoney(t.invested), `Holdings with a quantity and an average price (${t.withCost})`));
    stats.push(stat('Profit / loss', `${signed(t.pnl, fmtMoney(Math.abs(t.pnl)))}${t.pnlPct != null ? ` (${fmtPct(t.pnlPct, true)})` : ''}`));
  }
  return card(
    { id: 'pf-summary', title: 'Your portfolio', className: 'span-3', badge: asOf ? h('span', { className: 'muted small-badge', text: `Prices as of ${fmtDate(asOf)}` }) : undefined },
    h('div', { className: 'stats pf-stats' }, stats),
    loading ? h('p', { className: 'card-note', text: 'Loading prices for stocks outside the screen…' }) : '',
    !loading && !ref.quotes.size ? h('p', { className: 'card-note', text: 'Prices for stocks outside the screen weren’t available in this data file, so only the screen’s stocks and ETFs are valued.' }) : '',
  );
}

function insightsCard(items: Insight[]): HTMLElement {
  const mark = (t: Insight['tone']) => (t === 'good' ? chip('up', 'good', 'Good') : t === 'bad' ? chip('down', 'bad', 'Watch') : chip('level', 'neutral', 'Note'));
  return card(
    { id: 'pf-insights', title: 'Insights', className: 'span-2', badge: h('span', { className: 'muted small-badge', text: `${items.length}` }) },
    items.length
      ? h(
          'ul',
          { className: 'pf-insights' },
          items.map((i) =>
            h('li', { className: `pf-insight ${i.tone}` }, h('div', { className: 'pf-insight-head' }, mark(i.tone), h('strong', { text: i.title })), h('p', { text: i.text })),
          ),
        )
      : h('p', { className: 'empty', text: 'Add a security to see insights.' }),
    h('p', { className: 'card-foot', text: 'Rules applied to reported figures and prices, for information only. Not investment advice.' }),
  );
}

function allocationCard(rows: Position[]): HTMLElement {
  const groups = sectorGroups(rows, {
    groupOf: (r) => r.sector ?? (r.kind === 'equity' ? 'Outside the screen' : r.kind === 'unknown' ? 'Unknown' : 'Unclassified'),
    sizeOf: (r) => r.value ?? 0,
    noun: 'groups',
  });
  return groupPieCard({
    id: 'pf-allocation',
    title: 'Where it’s invested',
    note: 'By sector for stocks in the data file, by category for ETFs. Switch to Value to size slices by what each is worth.',
    groups,
    unit: 'holding',
    size: { label: 'Value', format: fmtMoney, center: (t) => ({ value: fmtMoney(t), label: 'value' }) },
    label: 'Holdings by sector',
    selected: () => '',
    onSelect: () => undefined,
  });
}

function statusCell(r: Position): HTMLElement {
  switch (r.kind) {
    case 'screen':
      return h('div', null, chip('level', 'good', 'In screen'));
    case 'filtered': {
      const why = (r.out?.flags ?? []).map((f) => f.text).join(' ');
      return h('div', { title: why }, chip('level', 'bad', 'Filtered out'), r.out?.flags[0] && h('div', { className: 'pf-why', text: r.out.flags[0].text }));
    }
    case 'etf':
      return h('div', null, chip('level', 'neutral', r.sector ?? 'ETF'));
    case 'equity':
      return h('div', null, chip('level', 'neutral', 'Outside screen'), r.pe != null && h('div', { className: 'pf-why', text: `PE ${r.pe.toFixed(1)}${r.pe >= 20 ? ' (over 20)' : ''}` }));
    default:
      return h('div', null, chip('level', 'neutral', 'Not on NSE list'));
  }
}

function numInput(id: string, value: number | undefined, label: string): HTMLInputElement {
  return h('input', { type: 'text', className: 'search pf-edit', inputmode: 'decimal', 'aria-label': label, value: value == null ? '' : String(value), id }) as HTMLInputElement;
}

function holdingsCard(rows: Position[], edit: { symbol: string | null; start: (s: string) => void; save: (s: string, q?: number, a?: number) => void; cancel: () => void; remove: (s: string) => void }): HTMLElement {
  const body = rows.map((r) => {
    const sym = r.holding.symbol;
    const editing = edit.symbol === sym;
    const q = numInput(`pf-eq-${sym}`, r.holding.quantity, `Quantity of ${sym}`);
    const a = numInput(`pf-ea-${sym}`, r.holding.avgPrice, `Average price of ${sym}`);
    const save = () => edit.save(sym, positive(q.value), positive(a.value));
    for (const input of [q, a]) input.addEventListener('keydown', (e) => (e.key === 'Enter' ? save() : e.key === 'Escape' ? edit.cancel() : undefined));
    const btn = (text: string, label: string, fn: () => void, cls = '') => {
      const b = h('button', { type: 'button', className: `pf-btn ${cls}`, 'aria-label': `${label} ${sym}`, text });
      b.addEventListener('click', fn);
      return b;
    };
    return h(
      'tr',
      null,
      h('td', { className: 'col-stock' }, symbolCell({ symbol: sym, name: r.name, score: (r.stock ?? r.out)?.score, tech: (r.stock ?? r.out)?.tech })),
      h('td', { className: 'pf-status' }, statusCell(r)),
      h('td', { className: 'num' }, editing ? q : r.holding.quantity != null ? r.holding.quantity.toLocaleString('en-IN') : '–'),
      h('td', { className: 'num' }, editing ? a : r.holding.avgPrice != null ? fmtRupees(r.holding.avgPrice, true) : '–'),
      h(
        'td',
        { className: 'num' },
        r.price != null ? h('div', { text: fmtRupees(r.price, true) }) : h('div', { text: '–' }),
        r.chg1d != null && h('div', { className: `chg ${tone(r.chg1d)} small`, text: fmtPct(r.chg1d, true) }),
      ),
      h('td', { className: 'num', text: r.value != null ? fmtMoney(r.value) : '–' }),
      h(
        'td',
        { className: `num chg ${tone(r.pnl)}` },
        r.pnl != null ? h('div', { text: signed(r.pnl, fmtMoney(Math.abs(r.pnl))) }) : h('div', { text: '–' }),
        r.pnlPct != null && h('div', { className: 'small', text: fmtPct(r.pnlPct, true) }),
      ),
      h('td', { className: 'num', text: r.weight != null ? fmtPct(r.weight, false, 1) : '–' }),
      h('td', { className: 'num' }, r.stock || r.out ? peText((r.stock ?? r.out)!) : r.pe != null ? r.pe.toFixed(1) : '–'),
      h(
        'td',
        { className: 'pf-actions' },
        editing ? [btn('Save', 'Save', save, 'primary'), btn('Cancel', 'Cancel editing', edit.cancel)] : [btn('Edit', 'Edit', () => edit.start(sym)), btn('Remove', 'Remove', () => edit.remove(sym))],
      ),
    );
  });
  const head = ['Security', 'Status', 'Qty', 'Avg price', 'Price', 'Value', 'P&L', 'Weight', 'PE', ''];
  return card(
    { id: 'pf-holdings', title: 'Holdings', count: rows.length, className: 'span-3', note: 'Quantity and average price are optional: without them a holding still gets its status, score and chart checks. Click Edit to add them later.' },
    h(
      'div',
      { className: 'pf-scroll' },
      h(
        'table',
        { className: 'table pf-table' },
        h('thead', null, h('tr', null, head.map((c, i) => h('th', { scope: 'col', className: i >= 2 && i <= 8 ? 'num' : i === 0 ? 'col-stock' : '', text: c })))),
        h('tbody', null, body),
      ),
    ),
  );
}

function toolsCard(getList: () => Holding[], onImport: (items: Holding[]) => string, onClear: () => void): HTMLElement {
  const area = h('textarea', { className: 'search pf-area', rows: 5, 'aria-label': 'Portfolio data', placeholder: 'Paste SYMBOL, quantity, average price per line, or a JSON export, then choose Import.', spellcheck: 'false' }) as HTMLTextAreaElement;
  const file = h('input', { type: 'file', accept: '.json,.csv,.txt,text/plain,application/json', className: 'pf-file', 'aria-label': 'Choose a file to import' }) as HTMLInputElement;
  const msg = h('p', { className: 'pf-msg', 'aria-live': 'polite' });
  const btn = (text: string, fn: () => void, cls = '') => {
    const b = h('button', { type: 'button', className: `pf-btn ${cls}`, text });
    b.addEventListener('click', fn);
    return b;
  };
  const exportBtn = btn('Export', () => {
    const json = exportJson(getList());
    area.value = json;
    area.select();
    msg.className = 'pf-msg';
    msg.textContent = 'Copy this to keep a backup, or paste it into another browser. A download was also started.';
    try {
      const a = h('a', { href: URL.createObjectURL(new Blob([json], { type: 'application/json' })), download: 'fundmental-portfolio.json' });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch {
      /* downloads can be blocked (an embedded page, say): the text above is the backup */
    }
  });
  const run = (text: string) => {
    const items = parseImport(text);
    msg.className = items.length ? 'pf-msg' : 'pf-msg bad';
    msg.textContent = items.length ? onImport(items) : 'No holdings found. Use one security per line, like “TCS, 25, 3450”.';
    if (items.length) area.value = '';
  };
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (f) run(await f.text());
    file.value = '';
  });
  let sure = false;
  const clear = btn('Clear all', () => {
    if (!sure) {
      sure = true;
      clear.textContent = 'Click again to clear everything';
      setTimeout(() => {
        sure = false;
        clear.textContent = 'Clear all';
      }, 4000);
      return;
    }
    onClear();
  }, 'danger');
  return card(
    { id: 'pf-tools', title: 'Import, export and backup', className: 'span-3', startFolded: true, note: hasPortfolioFile() ? 'Your portfolio is saved in data/portfolio.json in the project folder (git-ignored, so it stays private), and in this browser. Nothing is uploaded.' : 'Your portfolio is saved in this browser only; nothing is uploaded. Export it to keep a backup or move it to another device. Run the app with npm run dev to save it to a file in the project folder instead.' },
    area,
    h('div', { className: 'pf-tools' }, btn('Import', () => run(area.value), 'primary'), exportBtn, h('label', { className: 'pf-btn' }, 'Import a file', file), clear),
    msg,
  );
}

// ---------- Screen ----------

export function portfolioScreen(snap: Snapshot): HTMLElement {
  let holdings = loadHoldings();
  let ref = noReference();
  let loading = true;
  let editing: string | null = null;
  const results = h('div', { className: 'pf-results' });

  const commit = (next: Holding[]) => {
    holdings = next;
    saveHoldings(holdings);
    window.dispatchEvent(new CustomEvent(PORTFOLIO_EVENT, { detail: holdings.length }));
    draw();
  };

  const draw = () => {
    if (!holdings.length) {
      results.replaceChildren(
        card(
          { id: 'pf-empty', title: 'Nothing here yet', className: 'span-3' },
          h('p', { className: 'empty', text: 'Add your first security above: a symbol is all it takes. Quantity and average price can come later, or never. With them you also get value, profit and loss and weights.' }),
          h('p', { className: 'card-foot', text: 'You’ll see where each holding stands against the screen, its long-term and technical scores, chart checks, how concentrated the portfolio is, and valuation against the Nifty.' }),
        ),
        toolsCard(() => holdings, importItems, () => commit([])),
      );
      return;
    }
    const rows = resolve(holdings, snap, ref);
    results.replaceChildren(
      h(
        'div',
        { className: 'grid grid-3' },
        summaryCard(rows, ref, loading),
        insightsCard(insights(rows, snap)),
        allocationCard(rows),
        holdingsCard(rows, {
          symbol: editing,
          start: (s) => {
            editing = s;
            draw();
            document.getElementById(`pf-eq-${s}`)?.focus();
          },
          save: (s, q, a) => {
            editing = null;
            commit(editHolding(holdings, s, { quantity: q, avgPrice: a }));
          },
          cancel: () => {
            editing = null;
            draw();
          },
          remove: (s) => {
            editing = null;
            commit(removeHolding(holdings, s));
          },
        }),
        toolsCard(() => holdings, importItems, () => commit([])),
      ),
    );
  };

  function importItems(items: Holding[]): string {
    const before = holdings.length;
    commit(mergeImport(holdings, items));
    return `Imported ${items.length} ${items.length === 1 ? 'holding' : 'holdings'} (${holdings.length - before} new).`;
  }

  const form = addForm(
    snap,
    () => ref,
    (add) => {
      const had = holdings.some((x) => x.symbol === add.symbol);
      commit(addBuy(holdings, add));
      return had ? `${add.symbol} was already in your portfolio; its figures are updated.` : `Added ${add.symbol}${add.quantity == null && add.avgPrice == null ? '. Add a quantity and price any time with Edit.' : '.'}`;
    },
  );

  Promise.all([loadEquities(), loadQuotes()])
    .then(([equities, quotes]) => {
      ref = buildReference(equities, quotes);
    })
    .catch(() => undefined)
    .finally(() => {
      loading = false;
      draw();
    });
  draw();

  return h(
    'div',
    { className: 'screen portfolio' },
    h(
      'section',
      { className: 'section' },
      h('div', { className: 'section-head' }, h('h2', { text: 'Portfolio' })),
      h(
        'div',
        { className: 'grid grid-3' },
        card(
          { id: 'pf-add', title: 'Add a security', className: 'span-3', note: 'Any stock or ETF listed on NSE. A security is all that’s needed; add quantity and average price if you like and you also get value, profit and loss, and weights.' },
          form.el,
        ),
      ),
    ),
    h('section', { className: 'section' }, results),
  );
}
