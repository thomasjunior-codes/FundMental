import type { TrendItem, Trends } from './types.ts';

/**
 * Google search queries like "suzlon share price" → the NSE stock they mean. Queries name companies the way
 * people talk ("sbi", "hdfc", "jio"), so a query is matched by symbol, a short list of common nicknames, or the
 * start of a company name, and among several names the biggest company wins ("reliance" → Reliance Industries).
 */

/** Words that frame the query rather than name the company. */
const FILLER = new Set(['share', 'shares', 'price', 'prices', 'stock', 'stocks', 'today', 'live', 'target', 'news', 'chart', 'rate', 'ltd', 'limited', 'nse', 'bse']);

/** Indices and markets: searched like stocks, but not one. */
const NOT_A_STOCK = /^(nifty|bank nifty|nifty bank|nifty 50|nifty50|gift nifty|sgx nifty|sensex|midcap|smallcap|nse|stock market|share market|gold|silver|bitcoin|crypto|dow jones|nasdaq|ipo)$/;

/** Everyday names that aren't the start of the company name or its symbol. */
const NICKNAMES: Record<string, string> = {
  sbi: 'SBIN',
  'state bank': 'SBIN',
  'l&t': 'LT',
  'l and t': 'LT',
  'larsen': 'LT',
  'm&m': 'M&M',
  'mahindra': 'M&M',
  ril: 'RELIANCE',
  hul: 'HINDUNILVR',
  'hindustan unilever': 'HINDUNILVR',
  'bajaj finance': 'BAJFINANCE',
  'bajaj finserv': 'BAJAJFINSV',
  'airtel': 'BHARTIARTL',
  'bharti airtel': 'BHARTIARTL',
  'maruti': 'MARUTI',
  'kotak': 'KOTAKBANK',
  'kotak bank': 'KOTAKBANK',
  'icici': 'ICICIBANK',
  'axis': 'AXISBANK',
  'indusind': 'INDUSINDBK',
  'hcl': 'HCLTECH',
  'hcl tech': 'HCLTECH',
  'tata steel': 'TATASTEEL',
  'tata power': 'TATAPOWER',
  'tata motors': 'TATAMOTORS',
  'jio': 'JIOFIN',
  'jio finance': 'JIOFIN',
  'zomato': 'ETERNAL',
  'paytm': 'PAYTM',
  'lic': 'LICI',
  'bel': 'BEL',
  'hal': 'HAL',
  'idea': 'IDEA',
  'vodafone idea': 'IDEA',
};

export interface Listed {
  symbol: string;
  name: string;
  marketCap: number | null;
}

export interface SecurityIndex {
  bySymbol: Map<string, Listed>;
  /** Lower-case name with punctuation dropped, and the company. */
  names: [string, Listed][];
}

const clean = (s: string) => s.toLowerCase().replace(/&/g, ' & ').replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function buildIndex(list: Listed[]): SecurityIndex {
  return { bySymbol: new Map(list.map((l) => [l.symbol, l])), names: list.map((l) => [clean(l.name), l]) };
}

/** The company part of a query: "suzlon share price today" → "suzlon"; "bse share price" → "bse". */
export function searchTerm(query: string): string {
  const words = clean(query).split(' ').filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w));
  // "bse share price" is about BSE Ltd: keep an exchange name when it's all there is.
  return (kept.length ? kept : words.filter((w) => w === 'nse' || w === 'bse')).join(' ').replace(/ & /g, '&');
}

export type Match = { kind: 'stock'; stock: Listed } | { kind: 'index' } | { kind: 'none' };

export function matchQuery(query: string, index: SecurityIndex): Match {
  const term = searchTerm(query);
  if (!term || NOT_A_STOCK.test(term)) return { kind: 'index' };
  const nick = NICKNAMES[term] ?? NICKNAMES[term.replace(/&/g, ' & ')];
  if (nick && index.bySymbol.has(nick)) return { kind: 'stock', stock: index.bySymbol.get(nick)! };
  const asSymbol = index.bySymbol.get(term.replace(/\s+/g, '').toUpperCase());
  if (asSymbol) return { kind: 'stock', stock: asSymbol };
  const spaced = term.replace(/&/g, ' & ');
  // A company named exactly that ("vedanta" → Vedanta) beats longer names that start the same (Vedanta Aluminium).
  const exact = index.names.filter(([n]) => n === spaced).map(([, l]) => l);
  const hits = exact.length ? exact : index.names.filter(([n]) => n.startsWith(`${spaced} `)).map(([, l]) => l);
  if (!hits.length) return { kind: 'none' };
  return { kind: 'stock', stock: hits.reduce((a, b) => ((b.marketCap ?? 0) > (a.marketCap ?? 0) ? b : a)) };
}

// ---------- Reading Google Trends ----------
// Google has no public Trends API. Both the refresh script and the app ask the two endpoints its website calls,
// for related searches containing "share price" in India over the last seven days.

export const TRENDS = 'https://trends.google.com';
export const TRENDS_KEYWORD = 'share price';

/** "Infosys Limited" → "Infosys"; NSE has a few names in capitals, which are title-cased (short acronyms kept). */
export function tidyName(name: string): string {
  let n = name.trim().replace(/\s+(limited|ltd\.?)$/i, '');
  if (n === n.toUpperCase() && /[A-Z]/.test(n)) {
    n = n.split(/\s+/).map((w) => (w.length <= 3 ? w : w[0] + w.slice(1).toLowerCase())).join(' ');
  }
  return n;
}

/** Google prefixes its JSON with ")]}'" so it can't be run as script. */
export const googleJson = (text: string): any => JSON.parse(text.slice(text.indexOf('{')));

/** The page whose cookies the API wants. */
export const TRENDS_HOME = `${TRENDS}/trends/?geo=IN`;

/** Step 1: the explore call, which hands back a token for the related-searches widget. */
export function exploreUrl(): string {
  const req = { comparisonItem: [{ keyword: TRENDS_KEYWORD, geo: 'IN', time: 'now 7-d' }], category: 0, property: '' };
  return `${TRENDS}/trends/api/explore?hl=en-US&tz=-330&req=${encodeURIComponent(JSON.stringify(req))}`;
}

/** Step 2: the related-searches call, from the explore reply; null if the reply has no such widget. */
export function relatedUrl(explore: any): { url: string; widget: any } | null {
  const widget = explore?.widgets?.find((w: any) => w.id === 'RELATED_QUERIES');
  if (!widget) return null;
  return { url: `${TRENDS}/trends/api/widgetdata/relatedsearches?hl=en-US&tz=-330&req=${encodeURIComponent(JSON.stringify(widget.request))}&token=${widget.token}`, widget };
}

/** The week's top and rising searches from the related-searches reply, each matched to the NSE stock it names. */
export function trendsFrom(related: any, widget: any, index: SecurityIndex, today: string): Trends {
  const items = (ranked: any, rising: boolean): TrendItem[] => {
    const seen = new Set<string>();
    const out: TrendItem[] = [];
    for (const k of ranked?.rankedKeyword ?? []) {
      const query = String(k.query ?? '');
      const m = matchQuery(query, index);
      if (m.kind === 'index') continue;
      const key = m.kind === 'stock' ? m.stock.symbol : searchTerm(query);
      if (seen.has(key)) continue;
      seen.add(key);
      const breakout = rising && /breakout/i.test(String(k.formattedValue ?? ''));
      out.push({
        query,
        value: Number(k.value) || 0,
        ...(breakout ? { breakout: true } : {}),
        ...(m.kind === 'stock' ? { symbol: m.stock.symbol, name: m.stock.name } : {}),
      });
    }
    return out;
  };
  const [top, rising] = related?.default?.rankedList ?? [];
  const range = String(widget?.request?.restriction?.time ?? '').match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  return {
    keyword: TRENDS_KEYWORD,
    from: range[0] ?? new Date(Date.parse(today) - 7 * 86_400_000).toISOString().slice(0, 10),
    to: range[1] ?? today,
    top: items(top, false),
    rising: items(rising, true),
  };
}
