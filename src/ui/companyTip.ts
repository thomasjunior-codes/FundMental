import { loadAbout } from '../data.ts';
import { CATEGORY_LABEL } from '../lib/etfs.ts';
import { fmtAge } from '../lib/age.ts';
import { fmtCrore, fmtDate, fmtDE, fmtPct, fmtPctNum, fmtPE } from '../lib/format.ts';
import { techBandLabel } from '../lib/technical.ts';
import type { AboutMap, Etf, Excluded, Stock } from '../lib/types.ts';
import { h } from './dom.ts';
import { bandLabel, nseUrl } from './parts.ts';

/**
 * Tooltips beside a stock: what the company does (on its symbol, `a[data-sym]`) and why it has its long-term score
 * (on the score badge, `button[data-score]`), see symbolCell. They open on hover after a short pause, on keyboard
 * focus, or on tap. On a touch screen the first tap on a symbol explains it and a second opens NSE; a tap on a score
 * opens and closes its reasons.
 */

const SHOW_MS = 250;
const HIDE_MS = 150;
const GAP = 8;
const EDGE = 12;

let stocks = new Map<string, Stock | Excluded>();
let about: AboutMap | null = null;
let tip: HTMLElement;
let anchor: HTMLElement | null = null;
let showTimer = 0;
let hideTimer = 0;
let lastPointer = 'mouse';

const anchorOf = (t: EventTarget | null): HTMLElement | null =>
  t instanceof Element ? t.closest<HTMLElement>('a[data-sym], a[data-etf], button[data-score], button[data-tech]') : null;

let etfs = new Map<string, Etf>();
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function etfTip(sym: string): Node[] {
  const e = etfs.get(sym);
  if (!e) return [h('p', { text: sym })];
  const lines: string[] = [];
  lines.push(`Price ${rupees(e.price)}${e.inav ? ` · iNAV ${rupees(e.inav)}` : ''}${e.premium != null ? ` (${e.premium > 0 ? '+' : ''}${e.premium.toFixed(2)}%)` : ''}`);
  if (e.indexPe != null) lines.push(`Index PE ${e.indexPe.toFixed(1)}${e.indexPb ? ` · PB ${e.indexPb.toFixed(2)}` : ''}${e.indexDy ? ` · Dividend yield ${e.indexDy.toFixed(2)}%` : ''}`);
  if (e.tradedValue != null) lines.push(`Trades ₹${(e.tradedValue / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 1 })} Cr a day`);
  if (e.listed) lines.push(`Listed on NSE ${fmtDate(e.listed)} (${fmtAge(e.ageYears)} ago)`);
  return [
    h('div', { className: 'co-head' }, h('strong', { text: e.name }), h('span', { className: 'co-sym', text: sym })),
    h('div', { className: 'co-ind', text: [e.fundHouse, CATEGORY_LABEL[e.category]].filter(Boolean).join(' · ') }),
    h('p', { className: 'co-about', text: `Tracks ${e.underlying}.` }),
    ...lines.map((text) => h('div', { className: 'co-stats', text })),
    lastPointer !== 'mouse' ? h('a', { className: 'co-link', href: nseUrl(sym), target: '_blank', rel: 'noopener', text: 'Open on NSE ↗' }) : '',
  ].filter((n): n is Exclude<typeof n, string> => n !== '');
}

function companyTip(sym: string): Node[] {
  const s = stocks.get(sym);
  const text = about ? about[sym] || 'No description available.' : 'Loading…';
  return [
    h('div', { className: 'co-head' }, h('strong', { text: s?.name ?? sym }), h('span', { className: 'co-sym', text: sym })),
    s?.industry ? h('div', { className: 'co-ind', text: [s.industry, s.sector].filter(Boolean).join(' · ') }) : '',
    h('p', { className: 'co-about', text }),
    s ? h('div', { className: 'co-stats', text: `PE ${fmtPE(s.pe)} · D/E ${fmtDE(s.de)} · Mcap ₹${fmtCrore(s.marketCap)} Cr` }) : '',
    s?.peNote ? h('p', { className: 'co-note', text: s.peNote }) : '',
    s && (s.founded || s.listed)
      ? h('div', { className: 'co-stats', text: [s.founded ? `Founded ${s.founded}` : '', s.listed ? `listed on NSE ${fmtDate(s.listed)}` : ''].filter(Boolean).join(' · ').replace(/^l/, 'L') })
      : '',
    s && s.chg7d != null ? h('div', { className: 'co-stats', text: `Last 7 days ${fmtPct(s.chg7d, true)}${s.chg1d != null ? ` · last session ${fmtPct(s.chg1d, true)}` : ''}` }) : '',
    s && 'roce' in s
      ? h('div', { className: 'co-stats', text: `ROCE ${fmtPctNum(s.roce)}% · Dividend ${fmtPctNum(s.divYield, 2)}% · Promoters ${fmtPctNum(s.promoter)}%` })
      : '',
    s && 'fii' in s && s.fii != null
      ? h('div', { className: 'co-stats', text: `FIIs ${fmtPctNum(s.fii)}% · DIIs ${fmtPctNum(s.dii)}% (latest quarterly filing)` })
      : '',
    s && 'flags' in s ? h('ul', { className: 'co-flags' }, s.flags.map((f) => h('li', { text: f.text }))) : '',
    lastPointer !== 'mouse' ? h('a', { className: 'co-link', href: nseUrl(sym), target: '_blank', rel: 'noopener', text: 'Open on NSE ↗' }) : '',
  ].filter((n): n is Exclude<typeof n, string> => n !== '');
}

function scoreTip(sym: string): Node[] {
  const s = stocks.get(sym);
  const score = s?.score;
  if (!score) return [h('p', { text: 'No score for this stock.' })];
  return [
    h(
      'div',
      { className: 'sc-head' },
      h('div', null, h('strong', { text: 'Long-term score' }), h('div', { className: 'co-ind', text: `${s.name} · ${sym} · 5–10 year view` })),
      h('div', { className: `sc-total ${score.band}` }, h('strong', { text: score.total.toFixed(1) }), h('span', { text: `/10 ${bandLabel(score.band)}` })),
    ),
    h(
      'ul',
      { className: 'sc-pillars' },
      score.pillars.map((p) =>
        h(
          'li',
          null,
          h(
            'div',
            { className: 'sc-row' },
            h('span', { className: 'sc-name' }, p.name, h('small', { text: ` ${Math.round(p.weight * 100)}%` })),
            h('span', { className: 'sc-meter', 'aria-hidden': 'true' }, h('i', { style: `width:${(p.score ?? 0) * 10}%` })),
            h('strong', { className: 'sc-num', text: p.score == null ? '–' : p.score.toFixed(1) }),
          ),
          h('p', { text: p.why }),
        ),
      ),
    ),
    h('p', { className: 'sc-foot', text: 'Rules-based, from reported figures, on Graham and Buffett’s tests; pillars without figures are left out of the average. It can’t judge management or competition. Not investment advice.' }),
  ];
}

function techTip(sym: string): Node[] {
  const s = stocks.get(sym);
  const tech = s?.tech;
  if (!tech) return [h('p', { text: 'No technical score yet: it needs about three months of daily prices, read by the app’s price update.' })];
  return [
    h(
      'div',
      { className: 'sc-head' },
      h('div', null, h('strong', { text: 'Technical score' }), h('div', { className: 'co-ind', text: `${s.name} · ${sym} · price trend and momentum now${s.priceDate ? `, to ${fmtDate(s.priceDate)}` : ''}` })),
      h('div', { className: `sc-total ${tech.band}` }, h('strong', { text: tech.total.toFixed(1) }), h('span', { text: `/10 ${techBandLabel(tech.band)}` })),
    ),
    h(
      'ul',
      { className: 'sc-pillars' },
      tech.pillars.map((p) =>
        h(
          'li',
          null,
          h(
            'div',
            { className: 'sc-row' },
            h('span', { className: 'sc-name' }, p.name, h('small', { text: ` ${Math.round(p.weight * 100)}%` })),
            h('span', { className: 'sc-meter', 'aria-hidden': 'true' }, h('i', { style: `width:${(p.score ?? 0) * 10}%` })),
            h('strong', { className: 'sc-num', text: p.score == null ? '–' : p.score.toFixed(1) }),
          ),
          h('p', { text: p.why }),
        ),
      ),
    ),
    h('p', { className: 'sc-foot', text: 'From the last year of daily prices and volumes. It reads the chart, not the business: pair it with the long-term score. Not investment advice.' }),
  ];
}

function place(a: HTMLElement): void {
  const r = a.getBoundingClientRect();
  const w = tip.offsetWidth;
  const ht = tip.offsetHeight;
  const left = Math.min(Math.max(r.left, EDGE), window.innerWidth - w - EDGE);
  const below = r.bottom + GAP;
  const top = below + ht > window.innerHeight - EDGE && r.top - GAP - ht > EDGE ? r.top - GAP - ht : below;
  tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(EDGE, top))}px)`;
}

function show(a: HTMLElement): void {
  clearTimeout(hideTimer);
  // The page is redrawn when the app's price update lands, which takes the tooltip out of the document with it.
  if (!tip.isConnected) document.body.append(tip);
  if (anchor && anchor !== a) anchor.removeAttribute('aria-describedby');
  anchor = a;
  const isScore = a.dataset.score != null || a.dataset.tech != null;
  tip.classList.toggle('score-tip', isScore);
  tip.replaceChildren(
    ...(a.dataset.tech != null
      ? techTip(a.dataset.tech)
      : a.dataset.score != null
        ? scoreTip(a.dataset.score)
        : a.dataset.etf
          ? etfTip(a.dataset.etf)
          : companyTip(a.dataset.sym ?? '')),
  );
  tip.classList.add('on');
  a.setAttribute('aria-describedby', tip.id);
  place(a);
}

function hide(): void {
  clearTimeout(showTimer);
  tip.classList.remove('on');
  anchor?.removeAttribute('aria-describedby');
  anchor = null;
}

function hideSoon(): void {
  clearTimeout(hideTimer);
  hideTimer = window.setTimeout(hide, HIDE_MS);
}

/** New figures for the tooltips after the app's price update. */
export function setTipData(list: (Stock | Excluded)[], etfList: Etf[] = []): void {
  stocks = new Map(list.map((s) => [s.symbol, s]));
  etfs = new Map(etfList.map((e) => [e.symbol, e]));
  if (tip) hide();
}

export function initCompanyTips(list: (Stock | Excluded)[], etfList: Etf[] = []): void {
  stocks = new Map(list.map((s) => [s.symbol, s]));
  etfs = new Map(etfList.map((e) => [e.symbol, e]));
  tip = h('div', { className: 'co-tip', role: 'tooltip', id: 'co-tip' });
  document.body.append(tip);

  loadAbout().then((a: AboutMap) => {
    about = a;
    if (anchor?.dataset.sym) show(anchor);
  });

  tip.addEventListener('pointerenter', () => clearTimeout(hideTimer));
  tip.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && hideSoon());

  document.addEventListener('pointerover', (e) => {
    const a = anchorOf(e.target);
    if (!a || e.pointerType !== 'mouse') return;
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    showTimer = window.setTimeout(() => show(a), anchor ? 0 : SHOW_MS);
  });
  document.addEventListener('pointerout', (e) => {
    if (!anchorOf(e.target) || e.pointerType !== 'mouse') return;
    clearTimeout(showTimer);
    hideSoon();
  });
  document.addEventListener(
    'pointerdown',
    (e) => {
      lastPointer = e.pointerType;
      if (!tip.contains(e.target as Node) && !anchorOf(e.target)) hide();
    },
    true,
  );
  document.addEventListener('click', (e) => {
    const a = anchorOf(e.target);
    if (!a) return;
    // A score badge is a button: a click or tap opens its reasons, or closes them if already open.
    if (a.dataset.score != null || a.dataset.tech != null) {
      if (anchor === a && tip.classList.contains('on') && lastPointer !== 'mouse') hide();
      else show(a);
      return;
    }
    // Touch: the first tap on a symbol explains it; a second tap on the same one follows the link.
    if (lastPointer === 'mouse' || anchor === a) return;
    e.preventDefault();
    show(a);
  });
  document.addEventListener('focusin', (e) => {
    const a = anchorOf(e.target);
    if (a && lastPointer === 'mouse') show(a);
  });
  document.addEventListener('focusout', (e) => anchorOf(e.target) && lastPointer === 'mouse' && hideSoon());
  document.addEventListener('keydown', (e) => {
    lastPointer = 'mouse';
    if (e.key === 'Escape') hide();
  });
  window.addEventListener('scroll', () => anchor && place(anchor), { passive: true });
  window.addEventListener('hashchange', hide);
}
