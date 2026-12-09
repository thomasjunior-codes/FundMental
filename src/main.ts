import './styles/tokens.css';
import './styles/app.css';
import '../investMental/web/invest.css';
import { backupPanel } from '../investMental/web/backup.ts';
import { guideScreen } from './screens/guide.ts';
import { investScreen } from '../investMental/web/screen.ts';
import { loadSnapshotData, LockedError } from './data.ts';
import { isUnlocked, lock } from './lib/vault.ts';
import { lockScreen, padlock } from './ui/lock.ts';
import { canUpdate, isDue, runUpdate, savedUpdate } from './live.ts';
import { initNative, isApp } from './native.ts';
import { initDpad } from './ui/dpad.ts';
import { fmtDate, todayIST } from './lib/format.ts';
import { loadHoldings, syncPortfolioFile } from './lib/portfolio.ts';
import { prepareSnapshot } from './lib/prepare.ts';
import type { Progress } from './lib/update.ts';
import type { Snapshot } from './lib/types.ts';
import { homeScreen } from './screens/home.ts';
import { etfsScreen, parseEtfState } from './screens/etfs.ts';
import { PORTFOLIO_EVENT, portfolioScreen } from './screens/portfolio.ts';
import { parseListState, stocksScreen } from './screens/stocks.ts';
import { initCompanyTips, setTipData } from './ui/companyTip.ts';
import { h } from './ui/dom.ts';
import { themeSwitch } from './ui/theme.ts';

/** Prices older than this (calendar days) and the header says the data is out of date. */
const STALE_DAYS = 4;

type Page = 'home' | 'stocks' | 'etfs' | 'portfolio' | 'invest' | 'readme';

function parseHash(): { name: Page; query: URLSearchParams } {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { name: path === 'stocks' || path === 'etfs' || path === 'portfolio' || path === 'invest' || path === 'readme' ? path : 'home', query: new URLSearchParams(query) };
}

/** The raw data file the page shows (before prepareSnapshot), and the prepared copy. */
let raw: Snapshot;
let snap: Snapshot;
let main: HTMLElement;
let nav: HTMLAnchorElement[] = [];
let status: HTMLElement;
let current = '';

const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

function statusLine(progress?: Progress, error?: string): void {
  if (!status) return;
  const stale = Date.now() - Date.parse(snap.asOf) > STALE_DAYS * 86_400_000;
  const parts: (Node | string)[] = [];
  if (progress) {
    parts.push(h('span', { className: 'spin', 'aria-hidden': 'true' }), `Updating prices ${Math.round((progress.done / progress.total) * 100)}%`);
  } else {
    parts.push(stale ? 'Out of date: ' : 'Prices as of ', h('strong', { text: fmtDate(snap.asOf) }));
    if (snap.liveAt) parts.push(h('span', { className: 'asof-time', text: ` · checked ${timeFmt.format(new Date(snap.liveAt))}` }));
    if (error) parts.push(h('span', { className: 'asof-err', title: error, text: ' · update failed' }));
  }
  status.className = `asof${!progress && stale ? ' stale' : ''}`;
  status.replaceChildren(...parts);
  refreshBtn?.toggleAttribute('disabled', !!progress);
}

let refreshBtn: HTMLButtonElement | null = null;

function shell(s: Snapshot | null): void {
  nav = [
    h('a', { href: '#/', 'data-route': 'home', text: 'Dashboard' }),
    h('a', { href: '#/stocks', 'data-route': 'stocks' }, 'Stocks', s && h('span', { className: 'count', text: s.stocks.length })),
    h('a', { href: '#/etfs', 'data-route': 'etfs' }, 'ETFs', s?.etfs?.length ? h('span', { className: 'count', text: s.etfs.length }) : ''),
    h('a', { href: '#/portfolio', 'data-route': 'portfolio' }, 'Portfolio', s && h('span', { className: 'count pf-count', text: loadHoldings().length || '' })),
    h('a', { href: '#/invest', 'data-route': 'invest', text: 'investMental' }),
    h('a', { href: '#/readme', 'data-route': 'readme', text: 'Guide' }),
  ];
  main = h('main', { className: 'wrap', id: 'main' });
  status = h('p', { className: 'asof', 'aria-live': 'polite' });
  refreshBtn = canUpdate && s ? h('button', { type: 'button', className: 'refresh', title: 'Get the latest prices', 'aria-label': 'Get the latest prices', text: '↻' }) : null;
  refreshBtn?.addEventListener('click', () => update(true));
  // Only where the app is locked by a login (the published site and the APK, not a development server).
  const lockBtn = isUnlocked() ? h('button', { type: 'button', className: 'refresh', title: 'Lock the app', 'aria-label': 'Lock the app' }, padlock()) : null;
  lockBtn?.addEventListener('click', () => {
    lock();
    location.reload();
  });
  document.body.replaceChildren(
    h(
      'header',
      { className: 'top' },
      h(
        'div',
        { className: 'wrap top-in' },
        h(
          'div',
          { className: 'brand' },
          h('span', { className: 'brand-name', text: 'FundMental' }),
          s &&
            h('span', {
              className: 'brand-rule',
              text: `NSE · PE < ${s.criteria.maxPE} · D/E < ${s.criteria.maxDE} · Promoters ${s.criteria.minPromoter}–${s.criteria.maxPromoter}% · No red flags`,
            }),
        ),
        h('nav', { className: 'tabs', 'aria-label': 'Pages' }, nav),
        h('div', { className: 'top-end' }, s && status, refreshBtn, lockBtn, themeSwitch()),
      ),
    ),
    main,
    h(
      'footer',
      { className: 'wrap foot' },
      h('div', { className: 'foot-backup' }, backupPanel()),
      s &&
        h(
          'p',
          null,
          `${s.counts.passed} of ${s.counts.universe} NSE equities pass. ${s.counts.deMissing} with a low PE were left out because no debt figure was available. `,
          h('a', { href: '#/stocks?view=out', text: 'See what was filtered out and why' }),
          '.',
        ),
      s &&
        h(
          'p',
          null,
          `Company filings, promoter holdings and red flags from the refresh of ${fmtDate(s.generatedAt)}. `,
          canUpdate ? 'Prices, PE, lows, averages, technical scores and market charts are updated by the app every few hours from Yahoo Finance.' : '',
        ),
      h(
        'p',
        null,
        'Data: NSE (stock and ETF lists, ETF iNAV and index valuations, shareholding, announcements, surveillance lists, FII/DII flows), NSDL (FPI flows), Google Trends (searches), Yahoo Finance (PE, debt to equity, market cap, annual statements, company profiles, prices, dividends, Nifty, India VIX, crude, rupee, gold), niftyindices.com (Nifty PE, PB and dividend yield), RBI (repo rate). For information only; not investment advice.',
      ),
      h('p', { className: 'muted', text: `FundMental ${__APP_VERSION__}, built ${__BUILT_ON__}.` }),
    ),
  );
  if (s) statusLine();
  trackHeader();
}

let headerWatch: ResizeObserver | null = null;

/** Keeps --head-h at the sticky header's height, so column headings stick just below it whatever it wraps to. */
function trackHeader(): void {
  const top = document.querySelector<HTMLElement>('header.top');
  if (!top) return;
  const set = () => document.documentElement.style.setProperty('--head-h', `${Math.round(top.getBoundingClientRect().height)}px`);
  set();
  headerWatch?.disconnect();
  headerWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(set) : null;
  headerWatch?.observe(top);
}

function route(): void {
  const { name, query } = parseHash();
  for (const a of nav) a.toggleAttribute('aria-current', a.dataset.route === name);
  // Sorting rewrites the stocks and ETFs hash in place; only a change of page redraws. (investMental changes its own
  // tab with replaceState, which doesn't fire this, so any hash change to its page is a request to start over.)
  if (name === current && name !== 'invest') return;
  current = name;
  draw(name, query);
  window.scrollTo(0, 0);
}

function draw(name: Page, query: URLSearchParams): void {
  main.replaceChildren(
    name === 'stocks'
      ? stocksScreen(snap, parseListState(query))
      : name === 'etfs'
        ? etfsScreen(snap.etfs ?? [], parseEtfState(query))
        : name === 'portfolio'
          ? portfolioScreen(snap)
          : name === 'readme'
            ? guideScreen()
            : name === 'invest'
              ? investScreen(query)
            : homeScreen(snap),
  );
}

/** Shows a new data file in place: same page, same scroll position. */
function show(next: Snapshot): void {
  raw = next;
  snap = prepareSnapshot(next, todayIST());
  setTipData([...snap.stocks, ...snap.excluded], snap.etfs ?? []);
  const y = window.scrollY;
  shell(snap);
  const { name, query } = parseHash();
  current = name;
  for (const a of nav) a.toggleAttribute('aria-current', a.dataset.route === name);
  draw(name, query);
  window.scrollTo(0, y);
}

let lastError = '';

async function update(force = false): Promise<void> {
  if (!canUpdate) return;
  if (!force && !isDue(savedUpdate(raw))) return;
  statusLine({ done: 0, total: 1, stage: 'macro' });
  try {
    const base = raw;
    const next = await runUpdate(
      base,
      (p) => statusLine(p),
      (partial) => {
        show(partial);
        statusLine({ done: 1, total: 2, stage: 'others' });
      },
    );
    lastError = '';
    show(next);
  } catch (e) {
    lastError = (e as Error).message;
    statusLine(undefined, lastError);
  }
}

async function start(): Promise<void> {
  try {
    const loaded = await loadSnapshotData();
    raw = savedUpdate(loaded)?.snap ?? loaded;
  } catch (e) {
    // Locked: nothing of the app is shown, not even its header, until the login opens it.
    if (e instanceof LockedError) {
      document.body.replaceChildren(lockScreen(() => void start()));
      return;
    }
    shell(null);
    main.append(h('div', { className: 'card notice' }, h('h2', { text: 'No data' }), h('p', { text: (e as Error).message })));
    return;
  }
  await syncPortfolioFile();
  snap = prepareSnapshot(raw, todayIST());
  shell(snap);
  if (isApp) initDpad();
  initCompanyTips([...snap.stocks, ...snap.excluded], snap.etfs ?? []);
  window.addEventListener('hashchange', route);
  // The Portfolio tab shows how many holdings there are.
  window.addEventListener(PORTFOLIO_EVENT, (e) => {
    const n = (e as CustomEvent<number>).detail;
    for (const c of document.querySelectorAll('.pf-count')) c.textContent = n ? String(n) : '';
  });
  route();
  update();
  // Coming back to the app later in the day picks up the latest prices.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && update());
}

initNative();
start();
