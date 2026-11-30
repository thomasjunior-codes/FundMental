import type { FeedItem } from '../data/rss.ts';
import type { Meta } from '../types.ts';

/**
 * Reads a headline: which market events it reports, how it leans, which sectors and companies it names.
 * Plain rules, not a language model: every call is repeatable and can be checked against the headline.
 */

export interface EventRule {
  type: string;
  /** Matches if any of these does… */
  any: RegExp[];
  /** …and, when given, this does too… */
  also?: RegExp;
  /** …and this doesn't. */
  not?: RegExp;
}

/** Events that are only learned from the news itself, because there is no price or calendar rule to find them in history. */
export const NEWS_ONLY: { type: string; label: string; meaning: string }[] = [
  { type: 'rbi-hold', label: 'RBI holds the repo rate', meaning: 'A pause in the policy rate' },
  { type: 'rbi-expected', label: 'RBI decision expected', meaning: 'Previews and polls ahead of an RBI policy decision' },
  { type: 'fii-selling', label: 'Foreign investors selling', meaning: 'Reports of FII or FPI outflows' },
  { type: 'fii-buying', label: 'Foreign investors buying', meaning: 'Reports of FII or FPI inflows' },
  { type: 'geopolitical-risk', label: 'Geopolitical tension', meaning: 'War, attacks, sanctions or border conflict in the news' },
  { type: 'trade-war', label: 'Tariffs and trade friction', meaning: 'New tariffs or trade-war threats' },
  { type: 'trade-deal', label: 'Trade deal progress', meaning: 'Trade pact talks or a deal' },
  { type: 'inflation-hot', label: 'Inflation running hot', meaning: 'Inflation rising or above forecasts' },
  { type: 'inflation-cool', label: 'Inflation cooling', meaning: 'Inflation easing or below forecasts' },
  { type: 'fed-hawkish', label: 'US Fed turns hawkish', meaning: 'Rate hikes or "higher for longer" from the Fed' },
  { type: 'fed-dovish', label: 'US Fed turns dovish', meaning: 'Rate cuts or easing from the Fed' },
  { type: 'growth-strong', label: 'Strong growth data', meaning: 'GDP, PMI or output beating expectations' },
  { type: 'growth-weak', label: 'Weak growth data', meaning: 'GDP, PMI or output disappointing' },
];

const MKT = /\b(sensex|nifty|market|markets|stocks|equities|dalal street)\b/;

/** Words that mark a policy move as a forecast or a preview, not something that has happened. */
const RBI_FUTURE = /\b(likely|expected|expects?|may|might|could|poll|seen|sees|projects?|predicts?|pegs?|calls? for|forecast\w*|bets?|anticipat\w*|ahead of|preview|to (hike|raise|cut|tighten|ease|hold|keep)|would|will|should|odds|likelihood|watch)\b/;

/**
 * News can switch an event on only where there is no price rule to read it from: policy decisions, the election count,
 * and the narrative events below. Moves in oil, the rupee, US markets, yields and the Nifty are read from prices;
 * a headline about them is shown and tagged, but a "rally" headline on a +1% day is not a +2.5% day.
 */
export const NEWS_TRIGGERS = new Set(['rbi-hike', 'rbi-cut', 'budget-day', 'election-result', ...NEWS_ONLY.map((n) => n.type).filter((t) => t !== 'rbi-expected')]);

/** The event rules, applied to a lower-cased headline. Names match src/brain/events.ts where a price rule exists. */
export const RULES: EventRule[] = [
  { type: 'crude-spike', any: [/\b(crude|brent|oil)\b.*\b(surge[sd]?|jump[s]?|spike[sd]?|soar[s]?|rall(y|ies)|climb[s]?|shoot[s]? up|hit[s]? \$?\d+|highest)\b/], not: /\b(fall|drop|slump|plunge|tumble)\b/ },
  { type: 'crude-slump', any: [/\b(crude|brent|oil)\b.*\b(fall[s]?|drop[s]?|slump[s]?|plunge[sd]?|tumble[sd]?|slide[s]?|sink[s]?|declin(e|es)|set to fall|cool(s|ed)?|lowest)\b/] },
  { type: 'rupee-slide', any: [/\brupee\b.*\b(weak|fall[s]?|slump[s]?|record low|depreciat\w*|tumble[sd]?|slide[s]?|sink[s]?|lowest|breach(es)?)\b/] },
  { type: 'rupee-rally', any: [/\brupee\b.*\b(gain[s]?|strengthen\w*|rall(y|ies)|rise[s]?|recover\w*|appreciat\w*|surge[sd]?)\b/] },
  { type: 'vix-spike', any: [/\b(india vix|fear gauge|volatility index)\b.*\b(jump[s]?|spike[sd]?|surge[sd]?|soar[s]?|rise[s]?)\b/] },
  { type: 'us-selloff', any: [/\b(wall street|dow|nasdaq|s&p 500|us stocks)\b.*\b(fall[s]?|slump[s]?|tumble[sd]?|sell-?off|plunge[sd]?|drop[s]?|sink[s]?|slide[s]?|rout)\b/] },
  { type: 'us-rally', any: [/\b(wall street|dow|nasdaq|s&p 500|us stocks)\b.*\b(rall(y|ies)|surge[sd]?|jump[s]?|record high|soar[s]?|gain[s]?)\b/] },
  { type: 'us-yield-surge', any: [/\b(treasury|us bond|10-year|bond) yield[s]?\b.*\b(rise[s]?|surge[sd]?|jump[s]?|climb[s]?|spike[sd]?|higher|highest)\b/] },
  { type: 'us-yield-drop', any: [/\b(treasury|us bond|10-year|bond) yield[s]?\b.*\b(fall[s]?|drop[s]?|slide[s]?|tumble[sd]?|lower|lowest)\b/] },
  { type: 'dollar-surge', any: [/\b(dollar index|dollar)\b.*\b(surge[sd]?|jump[s]?|soar[s]?|strengthen\w*|climb[s]?|highest)\b/], also: /\b(index|dxy|greenback|global)\b/ },
  { type: 'nifty-crash-day', any: [/\b(sensex|nifty)\b.*\b(crash\w*|tank\w*|plunge[sd]?|tumble[sd]?|slump\w*|bloodbath|sink[s]?|sell-?off|crater\w*)\b/, /\b(sensex|nifty)\b.*\bfall[s]?\b.*\b(nearly|over|more than|about|around)? ?[2-9](\.\d+)? ?(per ?cent|%)/] },
  { type: 'nifty-surge-day', any: [/\b(sensex|nifty)\b.*\b(surge[sd]?|zoom[s]?|soar[s]?|rall(y|ies)|jump[s]?|spurt[s]?|record high|all-time high)\b/], not: /\b(fall|crash|tank)\b/ },
  // A decision, not a forecast of one: "RBI hikes repo rate" counts; "RBI likely to hike", "poll", "ahead of" do not.
  { type: 'rbi-hike', any: [/\b(rbi|mpc|reserve bank)\b.*\b(hike[sd]?|rais(e|es|ed|ing)|increas\w*|tighten\w*)\b.*\b(repo|rate|policy)\b/, /\brepo rate\b.*\b(hiked|raised)\b/], not: new RegExp(`${RBI_FUTURE.source}|\\b(cut|lower\\w*|reduc\\w*|fed|federal reserve)\\b`) },
  { type: 'rbi-cut', any: [/\b(rbi|mpc|reserve bank)\b.*\b(cut[s]?|lower\w*|reduc\w*|eas(e|es|ed|ing))\b.*\b(repo|rate|policy)\b/, /\brepo rate\b.*\b(cut|lowered)\b/], not: new RegExp(`${RBI_FUTURE.source}|\\b(hike|raise|fed|federal reserve)\\b`) },
  { type: 'rbi-hold', any: [/\b(rbi|mpc|reserve bank)\b.*\b(hold[s]?|keeps?|maintain\w*|leaves?|pause[sd]?)\b.*\b(repo|rate|policy|unchanged)\b/, /\b(rbi|mpc)\b.*\b(unchanged|status quo)\b/], not: RBI_FUTURE },
  { type: 'rbi-expected', any: [/\b(rbi|mpc|reserve bank)\b.*\b(likely|expected|expects?|poll|seen|bets?|anticipat\w*|ahead of|preview|decision|meet(ing)?|policy)\b/], also: /\b(repo|rate|mpc|policy|hike|cut)\b/ },
  { type: 'budget-day', any: [/\b(presents?|presented|presenting|unveil\w*|announces?)\b.*\b(union )?budget\b/, /\bbudget (speech|highlights|live)\b/], not: /\b(ahead of|proposes?|expectations?|wish ?list|pre-budget|hopes?|seeks?)\b/ },
  { type: 'election-result', any: [/\b(election results?|exit polls?|counting of votes|lok sabha (result|poll))\b/], not: /\b(ahead of|schedule|dates?)\b/ },
  { type: 'fii-selling', any: [/\b(fiis?|fpis?|foreign (institutional |portfolio )?investors?)\b.*\b(sell\w*|outflows?|pull\w* out|dump\w*|withdr\w*|exit\w*|offload\w*)\b/] },
  { type: 'fii-buying', any: [/\b(fiis?|fpis?|foreign (institutional |portfolio )?investors?)\b.*\b(buy\w*|inflows?|pour\w*|infus\w*|bought|net buyers?)\b/] },
  { type: 'geopolitical-risk', any: [/\b(war|missile[s]?|airstrike[s]?|invasion|attack[s]? on|ceasefire|sanctions?|border (tension|clash)|military (strike|action)|conflict)\b/], also: /\b(iran|israel|ukraine|russia|china|taiwan|pakistan|gaza|us-|middle east|nato|north korea|red sea|hormuz|border)\b/ },
  { type: 'trade-war', any: [/\b(tariffs?|trade war|import dut(y|ies)|trade curbs)\b/], not: /\b(deal|pact|talks|agreement)\b/ },
  { type: 'trade-deal', any: [/\b(trade (deal|pact|agreement|talks))\b/] },
  { type: 'inflation-hot', any: [/\b(inflation|cpi|wpi)\b.*\b(rise[s]?|rose|jump[s]?|surge[sd]?|accelerat\w*|higher|above|climb[s]?|hot|spike[sd]?)\b/] },
  { type: 'inflation-cool', any: [/\b(inflation|cpi|wpi)\b.*\b(eas(e|es|ed)|cool\w*|fall[s]?|fell|soft\w*|lower|below|declin\w*|slow[s]?)\b/] },
  { type: 'fed-hawkish', any: [/\b(fed|federal reserve|powell|fomc)\b.*\b(hike[sd]?|hawkish|higher for longer|no cuts?|rais(e|es|ed))\b/] },
  { type: 'fed-dovish', any: [/\b(fed|federal reserve|powell|fomc)\b.*\b(cut[s]?|dovish|eas(e|es|ed|ing)|pause[sd]?|pivot)\b/] },
  { type: 'growth-strong', any: [/\b(gdp|pmi|iip|industrial output|gst collections?)\b.*\b(beat[s]?|strong|robust|jump[s]?|surge[sd]?|rise[s]?|expan\w*|higher|record)\b/] },
  { type: 'growth-weak', any: [/\b(gdp|pmi|iip|industrial output|gst collections?)\b.*\b(miss(es)?|weak|slow\w*|contract\w*|fall[s]?|slump[s]?|disappoint\w*|lower)\b/] },
];

/** Sectors by the words that point to them, named as NSE names its industries. */
const SECTOR_WORDS: [string, RegExp][] = [
  ['Financial Services', /\b(bank|banks|banking|nbfc|lender[s]?|insurance|insurer[s]?|hdfc|icici|sbi|axis bank|kotak|bajaj fin)\b/],
  ['Information Technology', /\b(it stocks|it sector|software|infosys|tcs|wipro|hcl ?tech|tech mahindra|it services)\b/],
  ['Healthcare', /\b(pharma\w*|drug ?maker[s]?|hospital[s]?|healthcare|usfda|sun pharma|cipla|dr reddy)\b/],
  ['Automobile and Auto Components', /\b(auto|autos|car sales|two-wheeler|ev|ev[s]?|vehicle[s]?|maruti|tata motors|mahindra|bajaj auto|hero motocorp)\b/],
  ['Fast Moving Consumer Goods', /\b(fmcg|consumer goods|hindustan unilever|itc|nestle|dabur|britannia)\b/],
  ['Metals & Mining', /\b(metal[s]?|steel|aluminium|copper|iron ore|coal|tata steel|jsw steel|hindalco|vedanta)\b/],
  ['Oil Gas & Consumable Fuels', /\b(oil|gas|crude|refiner\w*|ongc|reliance|bpcl|ioc|hpcl|petrol|diesel|lng)\b/],
  ['Power', /\b(power|electricity|renewable[s]?|solar|ntpc|power grid|adani green|tata power)\b/],
  ['Realty', /\b(realty|real estate|housing|dlf|godrej properties)\b/],
  ['Telecommunication', /\b(telecom|airtel|jio|vodafone idea|spectrum)\b/],
  ['Capital Goods', /\b(defence|railway[s]?|capex|infrastructure|capital goods|l&t|larsen|bel|hal|bhel)\b/],
  ['Construction Materials', /\b(cement|ultratech|ambuja|acc)\b/],
  ['Chemicals', /\b(chemical[s]?|specialty chemicals?|agrochem\w*|pidilite)\b/],
];

const POSITIVE = /\b(surge[sd]?|jump[s]?|rall(y|ies|ied)|gain[s]?|gained|rise[s]?|rose|record high|all-time high|beat[s]?|upgrade[sd]?|strong|soar[s]?|boost\w*|optimis\w*|recover\w*|rebound\w*|inflows?|bullish|robust|expan\w*|eas(e|es|ed) (inflation|fears)|zoom[s]?|spurt[s]?|climb[s]?|relief|deal|pact)\b/g;
const NEGATIVE = /\b(fall[s]?|fell|drop[s]?|plunge[sd]?|crash\w*|tumble[sd]?|slump\w*|sink[s]?|sell-?off|fear[s]?|panic|war|attack\w*|hike[sd]?|outflows?|weak\w*|miss(es|ed)?|downgrade[sd]?|probe[sd]?|fraud|default\w*|loss(es)?|slide[s]?|declin\w*|concern[s]?|risk[s]?|tension[s]?|tariff[s]?|sanction[s]?|bearish|recession|bloodbath|rout|worst|lowest|crisis)\b/g;

/** How the headline leans for markets, from -1 (all bad news) to +1 (all good). 0 if it has no charged words. */
export function sentiment(title: string): number {
  const t = title.toLowerCase();
  const p = t.match(POSITIVE)?.length ?? 0;
  const n = t.match(NEGATIVE)?.length ?? 0;
  return p + n ? (p - n) / (p + n) : 0;
}

/** Phrases that make a company headline serious enough to stop buying (or sell) that stock. */
const SEVERE = /\b(fraud|insolvenc\w*|bankruptcy|defaults? on|sebi (bars|bans|order[s]?|penali[sz]\w*|probe[sd]?|notice)|raid[s]?|arrest\w*|forensic audit|auditor[s]? (resign\w*|quit[s]?)|resign\w* as auditor|accounting irregularit\w*|delist\w*|trading suspended|suspend\w* trading|licen[cs]e (cancel\w*|revok\w*)|money laundering|ed (raid[s]?|probe|notice)|cbi (probe|case))\b/;

export interface Classified {
  title: string;
  source: string;
  published: string;
  link: string;
  events: string[];
  /** −1 to +1. */
  sentiment: number;
  sectors: string[];
  /** NSE symbols of companies the headline names. */
  symbols: string[];
  /** A company headline serious enough to stop trading the stock. */
  severe: boolean;
  /** The companies (named in full) it is serious for. */
  severeSymbols: string[];
  /** Whether it is about the market or the economy (as opposed to one company's routine news). */
  market: boolean;
}

const MARKETWIDE = /\b(sensex|nifty|market[s]?|rupee|rbi|repo|fed|crude|brent|oil|inflation|gdp|fiis?|fpis?|wall street|yields?|tariff[s]?|budget|economy|dollar|stocks)\b/;

/** What a headline says, by the rules above. `stocks` finds the companies it names. */
export function classify(item: FeedItem, stocks: StockIndex): Classified {
  const t = item.title.toLowerCase();
  const events: string[] = [];
  for (const r of RULES) {
    if (!r.any.some((re) => re.test(t))) continue;
    if (r.also && !r.also.test(t)) continue;
    if (r.not && r.not.test(t)) continue;
    events.push(r.type);
  }
  // The same words fire both a "fell" and a "rose" rule on a mixed headline: keep only the first of an opposing pair.
  const opposite: [string, string][] = [['crude-spike', 'crude-slump'], ['rupee-slide', 'rupee-rally'], ['us-selloff', 'us-rally'], ['us-yield-surge', 'us-yield-drop'], ['nifty-crash-day', 'nifty-surge-day'], ['rbi-hike', 'rbi-cut'], ['inflation-hot', 'inflation-cool'], ['fed-hawkish', 'fed-dovish'], ['growth-strong', 'growth-weak'], ['fii-selling', 'fii-buying']];
  for (const [a, b] of opposite) if (events.includes(a) && events.includes(b)) events.splice(events.indexOf(b), 1);
  const symbols = findStocks(item.title, stocks);
  const strict = findStocksStrict(item.title, stocks);
  return {
    title: item.title,
    source: item.source,
    published: item.published,
    link: item.link,
    events,
    sentiment: Math.round(sentiment(item.title) * 100) / 100,
    sectors: SECTOR_WORDS.filter(([, re]) => re.test(t)).map(([s]) => s),
    symbols,
    severe: strict.length > 0 && SEVERE.test(t),
    severeSymbols: strict.filter(() => SEVERE.test(t)),
    market: events.length > 0 || (MARKETWIDE.test(t) && (MKT.test(t) || symbols.length === 0)),
  };
}

// ---------- Company names ----------

export interface StockIndex {
  /**
   * Full company names (and well-known nicknames) in lower case → symbol. Only these may stop a stock from being
   * traded: "Supreme Court" must not blacklist Supreme Industries.
   */
  full: Map<string, string>;
  /** Shorter ways people say a name ("infosys", "dr reddy's"), good enough for tagging a headline, not for acting on it. */
  short: Map<string, string>;
}

/** Words that, left at the end of a company name, aren't part of how people say it. */
const TAIL = /\s+(industries|industry|limited|ltd|corporation|corp|company|co|india|services|technologies|technology|enterprises|finance|financial|holdings|infrastructure|international|global|motors|power|energy|bank|laboratories|labs|pharma|pharmaceuticals)$/;
/** Single words too ordinary to count as a company's name on their own. */
const GENERIC = new Set(['indian', 'india', 'bank', 'national', 'state', 'central', 'general', 'global', 'first', 'united', 'bharat', 'hindustan', 'coal', 'steel', 'power', 'energy', 'oil', 'gas', 'cement', 'sugar', 'paper', 'chemical', 'chemicals', 'premier', 'western', 'eastern', 'house', 'capital', 'prime', 'star', 'union', 'supreme', 'apollo', 'life', 'asian', 'aditya', 'adani', 'tata', 'bajaj', 'mahindra', 'jio', 'max', 'tech', 'metro', 'canara', 'punjab', 'bank of', 'delhi', 'mumbai', 'gujarat', 'madras', 'jindal', 'godrej', 'birla', 'reliance', 'sun', 'one', 'new', 'century', 'siemens', 'torrent', 'shree', 'ambuja']);
const NICKNAMES: Record<string, string> = { sbi: 'SBIN', 'state bank of india': 'SBIN', 'l&t': 'LT', 'm&m': 'M&M', hul: 'HINDUNILVR', ril: 'RELIANCE', 'reliance industries': 'RELIANCE', lic: 'LICI', 'hdfc bank': 'HDFCBANK', 'icici bank': 'ICICIBANK', 'axis bank': 'AXISBANK', 'kotak mahindra bank': 'KOTAKBANK', 'tata consultancy services': 'TCS', tcs: 'TCS', infosys: 'INFY', wipro: 'WIPRO', 'bharti airtel': 'BHARTIARTL', airtel: 'BHARTIARTL', maruti: 'MARUTI', 'maruti suzuki': 'MARUTI', 'tata motors': 'TATAMOTORS', 'tata steel': 'TATASTEEL', 'larsen & toubro': 'LT', 'larsen and toubro': 'LT' };

const clean = (s: string) => s.toLowerCase().replace(/[.,'’"()]/g, ' ').replace(/\s+/g, ' ').trim();

export function buildStockIndex(universe: Meta[]): StockIndex {
  const full = new Map<string, string>();
  const short = new Map<string, string>();
  const seen = new Map<string, Set<string>>();
  const note = (n: string, sym: string) => seen.set(n, (seen.get(n) ?? new Set()).add(sym));
  for (const m of universe) {
    const f = clean(m.name);
    note(f, m.symbol);
    const s = f.replace(TAIL, '').replace(TAIL, '');
    if (s !== f && (s.includes(' ') ? s.length >= 6 : s.length >= 6 && !GENERIC.has(s))) note(s, m.symbol);
  }
  for (const [n, syms] of seen) {
    if (syms.size !== 1) continue;
    const sym = [...syms][0];
    (universe.some((m) => clean(m.name) === n) ? full : short).set(n, sym);
  }
  for (const [n, sym] of Object.entries(NICKNAMES)) if (universe.some((m) => m.symbol === sym)) full.set(clean(n), sym);
  return { full, short };
}

const padded = (title: string) => ` ${clean(title)} `;
function scan(t: string, names: Map<string, string>): string[] {
  const found: string[] = [];
  for (const [name, sym] of [...names].sort((a, b) => b[0].length - a[0].length)) {
    if ((t.includes(` ${name} `) || t.includes(` ${name} s `)) && !found.includes(sym)) found.push(sym);
  }
  return found;
}

/** Companies named in `title`, by full name or nickname only: safe to act on. */
export const findStocksStrict = (title: string, idx: StockIndex): string[] => scan(padded(title), idx.full);

/** Companies named in `title`, by full name, nickname or a short form: for tagging a headline. */
export function findStocks(title: string, idx: StockIndex): string[] {
  const t = padded(title);
  return [...new Set([...scan(t, idx.full), ...scan(t, idx.short)])];
}
