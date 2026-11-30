import { h } from '../../src/ui/dom.ts';
import { card } from '../../src/ui/parts.ts';
import { brainTab } from './brain.ts';
import { loadInvest } from './load.ts';
import { newsTab } from './news.ts';
import { overviewTab } from './overview.ts';
import { portfolioTab } from './portfolio.ts';
import { tradesTab } from './trades.ts';
import { isUnlocked, lock, unlockCard } from './unlock.ts';
import type { InvestData } from './types.ts';
import { fmtDate, rs } from './ui.ts';

const TABS = ['overview', 'portfolio', 'trades', 'news', 'brain'] as const;
type Tab = (typeof TABS)[number];
const LABEL: Record<Tab, string> = { overview: 'Overview', portfolio: 'Portfolio', trades: 'Trades and P&L', news: 'News and macro', brain: 'What it has learned' };

/** A day this many calendar days old and the page says the fund hasn't run lately. */
const STALE_DAYS = 5;

const tabOf = (q: URLSearchParams): Tab => (TABS as readonly string[]).includes(q.get('tab') ?? '') ? (q.get('tab') as Tab) : 'overview';

function body(tab: Tab, d: InvestData): HTMLElement {
  return tab === 'portfolio' ? portfolioTab(d) : tab === 'trades' ? tradesTab(d) : tab === 'news' ? newsTab(d) : tab === 'brain' ? brainTab(d) : overviewTab(d);
}

function render(root: HTMLElement, d: InvestData & { locked: boolean }, first: Tab, again: (tab: Tab) => void): void {
  const f = d.fund;
  let tab = first;
  const content = h('div', { className: 'im-content' });
  // Locked: the data is encrypted and this device has no key yet. Show the sign-in above whatever a backup left here.
  const gate = d.locked ? unlockCard(() => again(tab)) : null;
  const lockBtn = !d.locked && isUnlocked() ? h('button', { type: 'button', className: 'pill im-lock', title: 'Forget the key on this device', text: 'Lock' }) : null;
  lockBtn?.addEventListener('click', () => {
    lock();
    location.reload();
  });
  const counts: Partial<Record<Tab, number>> = { portfolio: f?.positions.length, trades: f?.trades.length, news: d.brain?.news?.feed.length };
  const buttons = TABS.map((t) =>
    h('button', { type: 'button', className: 'im-tab', 'data-tab': t }, LABEL[t], counts[t] ? h('span', { className: 'count', text: counts[t] }) : ''),
  );
  const draw = () => {
    buttons.forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    content.replaceChildren(...(gate ? [gate] : []), ...(f || tab === 'brain' ? [body(tab, d)] : gate ? [] : [noData()]));
    try {
      history.replaceState(null, '', tab === 'overview' ? '#/invest' : `#/invest?tab=${tab}`);
    } catch {
      /* some embedded pages block it; the tab still works */
    }
  };
  buttons.forEach((b) =>
    b.addEventListener('click', () => {
      tab = b.dataset.tab as Tab;
      draw();
      window.scrollTo({ top: 0 });
    }),
  );

  const stale = f ? Date.now() - Date.parse(f.asOf) > STALE_DAYS * 86_400_000 : false;
  root.replaceChildren(
    h(
      'header',
      { className: 'im-banner' },
      h('div', null, h('h2', { text: 'investMental' }), h('p', { className: 'muted', text: 'A simulated fund manager. It runs a pretend ₹5,00,000 in Nifty 200 stocks and a gold ETF, tries to beat a Nifty 50 index fund, reads the news and the macro picture, and logs every trade. No real money is involved.' })),
      f &&
        h(
          'p',
          { className: `asof${stale ? ' stale' : ''}` },
          stale ? 'Out of date: ' : 'As of ',
          h('strong', { text: fmtDate(f.asOf) }),
          ` · ${rs(f.nav)} · opened ${fmtDate(f.startDate)} `,
          lockBtn,
        ),
      !f && lockBtn,
    ),
    h('nav', { className: 'im-tabs', 'aria-label': 'investMental pages' }, buttons),
    content,
    h('p', { className: 'muted im-foot', text: 'Simulation for learning, not investment advice. Past and back-tested results do not predict future returns. The fund trades by itself each weekday afternoon; this page shows the state it last published. To keep a copy of everything it has learned, use “Back up or restore your data” at the bottom of the page.' }),
  );
  draw();
}

function noData(): HTMLElement {
  return card({ id: 'invest-empty', title: 'The fund has not run yet' }, h('p', { text: 'Run npm run invest to open the fund and make its first decisions, then reload. After that it runs by itself after every trading day.' }));
}

/** The investMental page: loads the engine's files, then shows the tab in the address (`?tab=trades`). */
export function investScreen(query: URLSearchParams): HTMLElement {
  const root = h('section', { className: 'screen im' }, h('p', { className: 'boot', text: 'Loading the fund…' }));
  const start = (tab: Tab) => {
    root.replaceChildren(h('p', { className: 'boot', text: 'Loading the fund…' }));
    loadInvest()
      .then((d) => (d.fund || d.backtest || d.locked ? render(root, d, tab, start) : root.replaceChildren(noData())))
      .catch((e: Error) => root.replaceChildren(card({ id: 'invest-error', title: 'Could not load the fund' }, h('p', { text: e.message }))));
  };
  start(tabOf(query));
  return root;
}
