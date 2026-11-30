/**
 * The Portfolio page's logic: the holdings a person saves (a security is all that's needed; quantity and average
 * price are optional extras), valuing them from the snapshot and the day's quotes, and the insights drawn from them.
 * Holdings live in the browser (localStorage); nothing is sent anywhere.
 */
import { harmonic, topValueFuture } from './futureproof.ts';
import { median } from './macro.ts';
import { MAX_PE, nearLows } from './screen.ts';
import type { Etf, Excluded, QuotesFile, Snapshot, Stock } from './types.ts';

export interface Holding {
  /** NSE symbol, upper case: "TCS", "M&M", "NIFTYBEES". */
  symbol: string;
  /** Units held; optional. */
  quantity?: number;
  /** Average buy price per unit in rupees; optional. */
  avgPrice?: number;
}

export const STORAGE_KEY = 'fm.portfolio.v1';
/** A symbol as NSE writes it. */
const SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,24}$/;

/** "tcs.ns", " Tcs " → "TCS"; '' when it can't be an NSE symbol. */
export function cleanSymbol(raw: string): string {
  const s = String(raw ?? '').trim().toUpperCase().replace(/^NSE[:\s]+/, '').replace(/\.(NS|NSE)$/, '').replace(/\s+/g, '');
  return SYMBOL.test(s) ? s : '';
}

/** A positive finite number from text or a number ("1,250.5" → 1250.5); undefined when blank or not positive. */
export function positive(v: unknown): number | undefined {
  if (v == null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/** Holdings from saved or imported data: an array (or {holdings: […]}) of {symbol, quantity?, avgPrice?}. Bad rows are dropped, repeats merged. */
export function parseHoldings(raw: unknown): Holding[] {
  const rows = Array.isArray(raw) ? raw : Array.isArray((raw as { holdings?: unknown })?.holdings) ? (raw as { holdings: unknown[] }).holdings : [];
  let list: Holding[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const symbol = cleanSymbol(String(r?.symbol ?? ''));
    if (!symbol) continue;
    list = addBuy(list, { symbol, quantity: positive(r.quantity), avgPrice: positive(r.avgPrice) });
  }
  return list;
}

/**
 * Adds a buy to the list: a new security is appended; one already held is merged: quantities add and the average
 * price is weighted when both sides have both figures, otherwise whatever figure is given fills the gap.
 */
export function addBuy(list: Holding[], add: Holding): Holding[] {
  const i = list.findIndex((h) => h.symbol === add.symbol);
  if (i < 0) return [...list, clean(add)];
  const old = list[i];
  let { quantity, avgPrice } = old;
  if (old.quantity && old.avgPrice && add.quantity && add.avgPrice) {
    quantity = old.quantity + add.quantity;
    avgPrice = round((old.quantity * old.avgPrice + add.quantity * add.avgPrice) / quantity, 4);
  } else {
    quantity = add.quantity != null && old.quantity != null ? old.quantity + add.quantity : (add.quantity ?? old.quantity);
    avgPrice = add.avgPrice ?? old.avgPrice;
  }
  return list.map((h, j) => (j === i ? clean({ symbol: old.symbol, quantity, avgPrice }) : h));
}

/** Replaces a holding's quantity and average price (undefined clears one), keeping its place in the list. */
export function editHolding(list: Holding[], symbol: string, edit: { quantity?: number; avgPrice?: number }): Holding[] {
  return list.map((h) => (h.symbol === symbol ? clean({ symbol, quantity: edit.quantity, avgPrice: edit.avgPrice }) : h));
}

/** Imported holdings laid over the list: a security already held takes the imported figures; new ones are appended. */
export function mergeImport(list: Holding[], imported: Holding[]): Holding[] {
  let next = list;
  for (const h of imported) next = next.some((x) => x.symbol === h.symbol) ? editHolding(next, h.symbol, h) : [...next, clean(h)];
  return next;
}

export const removeHolding = (list: Holding[], symbol: string): Holding[] => list.filter((h) => h.symbol !== symbol);

function clean(h: Holding): Holding {
  const out: Holding = { symbol: h.symbol };
  if (h.quantity != null) out.quantity = round(h.quantity);
  if (h.avgPrice != null) out.avgPrice = round(h.avgPrice);
  return out;
}

/**
 * Holdings from pasted or uploaded text: this page's own JSON export, or lines of "SYMBOL", "SYMBOL, quantity" or
 * "SYMBOL, quantity, average price" separated by commas, tabs or spaces (what most broker exports paste as).
 * A header line is skipped.
 */
export function parseImport(text: string): Holding[] {
  const t = text.trim();
  if (!t) return [];
  if (t.startsWith('[') || t.startsWith('{')) {
    try {
      return parseHoldings(JSON.parse(t));
    } catch {
      /* fall through to lines */
    }
  }
  const rows: Record<string, unknown>[] = [];
  for (const line of t.split(/\r?\n/)) {
    const cells = line.split(/[,\t;]+|\s{2,}/).map((c) => c.trim()).filter(Boolean);
    const parts = cells.length > 1 ? cells : line.trim().split(/\s+/);
    if (!parts[0] || /^(symbol|instrument|name|security|scrip|stock)$/i.test(parts[0])) continue;
    rows.push({ symbol: parts[0], quantity: parts[1], avgPrice: parts[2] });
  }
  return parseHoldings(rows);
}

export const exportJson = (list: Holding[]): string => JSON.stringify({ app: 'FundMental', version: 1, holdings: list }, null, 2);

export function loadHoldings(): Holding[] {
  try {
    return parseHoldings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return [];
  }
}

export function saveHoldings(list: Holding[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked: the page still works this visit */
  }
  void writeFile(list);
}

// ---------- The portfolio file (data/portfolio.json) ----------
// While `npm run dev` / `npm run preview` runs, the portfolio is also kept in data/portfolio.json
// in the project folder. Anywhere else (GitHub Pages, the Android app) there is no such endpoint,
// so the browser's storage above is all there is.

const FILE_API = 'api/portfolio';
let fileBacked = false;

/** True once the page has found the file endpoint. */
export const hasPortfolioFile = (): boolean => fileBacked;

async function writeFile(list: Holding[]): Promise<void> {
  if (!fileBacked) return;
  try {
    await fetch(FILE_API, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ holdings: list }) });
  } catch {
    /* dev server stopped: the browser copy still has it, and the next change writes the file again */
  }
}

/**
 * Called once at start-up. If the file endpoint is there, the file wins when it exists;
 * a portfolio that so far lived only in this browser is written to the file the first time.
 */
export async function syncPortfolioFile(): Promise<void> {
  try {
    const res = await fetch(FILE_API, { cache: 'no-store' });
    if (!res.ok) return;
    const body = (await res.json()) as { app?: string; file?: unknown };
    if (body.app !== 'FundMental') return; // a static host answering with its index page, not our endpoint
    fileBacked = true;
    const raw = body.file && typeof body.file === 'object' ? (body.file as { holdings?: unknown }).holdings : null;
    if (raw === null || raw === undefined) {
      const local = loadHoldings();
      if (local.length) await writeFile(local);
      return;
    }
    const fromFile = parseHoldings(raw);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fromFile));
    } catch {
      /* ignore */
    }
  } catch {
    /* no endpoint: browser storage only */
  }
}

// ---------- What the holdings are, and what they're worth ----------

/** Everything the page knows about securities it doesn't hold: names and prices of every NSE equity and ETF. */
export interface Reference {
  /** symbol → [name, market cap ₹ crore] for every NSE equity. */
  names: Map<string, { name: string; marketCap: number }>;
  quotes: Map<string, { price: number; pe: number | null; chg: number | null; date: string }>;
  /** Date of the newest price in quotes.json, or ''. */
  quotesDate: string;
}

export const noReference = (): Reference => ({ names: new Map(), quotes: new Map(), quotesDate: '' });

export function buildReference(equities: [string, string, number][], quotes: QuotesFile | null): Reference {
  return {
    names: new Map(equities.map(([symbol, name, cr]) => [symbol, { name, marketCap: cr }])),
    quotes: new Map((quotes?.rows ?? []).map(([symbol, price, pe, chg, date]) => [symbol, { price, pe, chg, date }])),
    quotesDate: quotes?.date ?? '',
  };
}

/** Where a holding stands against the screen. */
export type Kind = 'screen' | 'filtered' | 'equity' | 'etf' | 'unknown';

export interface Position {
  holding: Holding;
  kind: Kind;
  name: string;
  /** Yahoo's sector for stocks the data file has; the ETF's category for ETFs; otherwise null. */
  sector: string | null;
  price: number | null;
  /** The date of that price. */
  priceDate: string | null;
  /** Last session's move, 0.012 = +1.2%. */
  chg1d: number | null;
  /** Trailing PE, from the screen's data or the day's quote. */
  pe: number | null;
  stock?: Stock;
  out?: Excluded;
  etf?: Etf;
  /** quantity × average price, and quantity × price; null when either figure is missing. */
  invested: number | null;
  value: number | null;
  pnl: number | null;
  pnlPct: number | null;
  /** Share of the portfolio's value, among holdings with a quantity and a price. */
  weight: number | null;
}

/** Looks up each holding and works out its value. Prefers whichever price (the data file's or the day's quote) is newer. */
export function resolve(holdings: Holding[], snap: Snapshot, ref: Reference): Position[] {
  const stocks = new Map(snap.stocks.map((s) => [s.symbol, s]));
  const out = new Map(snap.excluded.map((x) => [x.symbol, x]));
  const etfs = new Map((snap.etfs ?? []).map((e) => [e.symbol, e]));
  const rows = holdings.map((holding): Position => {
    const { symbol } = holding;
    const quote = ref.quotes.get(symbol);
    const stock = stocks.get(symbol);
    const ex = stock ? undefined : out.get(symbol);
    const etf = stock || ex ? undefined : etfs.get(symbol);
    const known = ref.names.get(symbol);
    let kind: Kind = stock ? 'screen' : ex ? 'filtered' : etf ? 'etf' : known || quote ? 'equity' : 'unknown';
    // A price from the data file, with its date; the day's quote replaces it only when newer.
    let price: number | null = stock?.close ?? etf?.price ?? null;
    let priceDate: string | null = stock?.priceDate ?? (etf ? snap.asOf : null);
    let chg1d: number | null = stock?.chg1d ?? null;
    if (quote && (price == null || (priceDate != null && quote.date > priceDate))) {
      price = quote.price;
      priceDate = quote.date;
      chg1d = quote.chg == null ? null : quote.chg / 100;
    }
    if (kind === 'unknown' && quote) kind = 'equity';
    const pe = stock?.pe ?? ex?.pe ?? quote?.pe ?? null;
    const { quantity: q, avgPrice: a } = holding;
    const invested = q != null && a != null ? q * a : null;
    const value = q != null && price != null ? q * price : null;
    const pnl = invested != null && value != null ? value - invested : null;
    return {
      holding,
      kind,
      name: stock?.name ?? ex?.name ?? etf?.name ?? known?.name ?? symbol,
      sector: stock?.sector || ex?.sector || (etf ? etfLabel(etf) : null) || null,
      price,
      priceDate,
      chg1d,
      pe: pe != null && pe > 0 ? pe : null,
      stock,
      out: ex,
      etf,
      invested,
      value,
      pnl,
      pnlPct: pnl != null && invested ? pnl / invested : null,
      weight: null,
    };
  });
  const total = rows.reduce((n, r) => n + (r.value ?? 0), 0);
  if (total > 0) for (const r of rows) r.weight = r.value != null ? r.value / total : null;
  return rows;
}

const CATEGORY: Record<string, string> = {
  broad: 'ETF · broad market',
  sector: 'ETF · sector',
  factor: 'ETF · factor',
  international: 'ETF · international',
  gold: 'ETF · gold',
  silver: 'ETF · silver',
  debt: 'ETF · debt',
  hybrid: 'ETF · hybrid',
};
const etfLabel = (e: Etf) => CATEGORY[e.category] ?? 'ETF';

export interface Totals {
  /** Value of every holding with a quantity and a price. */
  value: number;
  /** For holdings that also have an average price: what was paid, what it's worth now, and the difference. */
  invested: number;
  investedValue: number;
  pnl: number;
  pnlPct: number | null;
  /** Today's rupee move across holdings with a quantity and a price. */
  dayChange: number;
  /** Holdings counted in `value`, and in `pnl`. */
  valued: number;
  withCost: number;
}

export function totals(rows: Position[]): Totals {
  const t: Totals = { value: 0, invested: 0, investedValue: 0, pnl: 0, pnlPct: null, dayChange: 0, valued: 0, withCost: 0 };
  for (const r of rows) {
    if (r.value == null) continue;
    t.value += r.value;
    t.valued++;
    if (r.chg1d != null) t.dayChange += r.value - r.value / (1 + r.chg1d);
    if (r.invested != null) {
      t.invested += r.invested;
      t.investedValue += r.value;
      t.withCost++;
    }
  }
  t.pnl = t.investedValue - t.invested;
  t.pnlPct = t.invested > 0 ? t.pnl / t.invested : null;
  return t;
}

/** Rupees as "₹1.25 Cr", "₹3.40 L" or "₹52,300". */
export function fmtMoney(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(2)} L`;
  return `${sign}₹${Math.round(a).toLocaleString('en-IN')}`;
}

// ---------- Insights ----------

export interface Insight {
  tone: 'good' | 'bad' | 'neutral';
  title: string;
  text: string;
  /** Holdings the insight is about, so the page can link to them. */
  symbols?: string[];
}

const list = (xs: string[], max = 6) => (xs.length <= max ? xs.join(', ') : `${xs.slice(0, max).join(', ')} and ${xs.length - max} more`);
const pct0 = (x: number) => `${Math.round(x * 100)}%`;
const GROUP = { promoter: 'promoter holding', pe: 'PE over the limit', cash: 'profits vs cash flow', balance: 'balance sheet', governance: 'governance', regulatory: 'regulatory' } as const;

/** What the portfolio says, most important first. Each insight appears only when there are figures behind it. */
export function insights(rows: Position[], snap: Snapshot): Insight[] {
  const out: Insight[] = [];
  const n = rows.length;
  if (!n) return out;
  const equities = rows.filter((r) => r.kind !== 'etf');
  const screen = rows.filter((r) => r.kind === 'screen');
  const filtered = rows.filter((r) => r.kind === 'filtered');
  const outside = rows.filter((r) => r.kind === 'equity');

  // 1. Red flags: the most important thing to know.
  if (filtered.length) {
    out.push({
      tone: 'bad',
      title: `${filtered.length} ${filtered.length === 1 ? 'holding is' : 'holdings are'} filtered out by the screen`,
      text: filtered
        .map((r) => `${r.holding.symbol}: ${(r.out?.flags ?? []).slice(0, 2).map((f) => `${f.text.replace(/\.$/, '')} (${GROUP[f.group]})`).join('; ') || 'filtered out'}.`)
        .join(' '),
      symbols: filtered.map((r) => r.holding.symbol),
    });
  }

  // 2. How much of the equity part passes the screen.
  if (equities.length) {
    const share = screen.length / equities.length;
    out.push({
      tone: screen.length === equities.length ? 'good' : screen.length ? 'neutral' : 'bad',
      title: `${screen.length} of ${equities.length} ${equities.length === 1 ? 'stock passes' : 'stocks pass'} the screen`,
      text:
        `The screen keeps PE under ${snap.criteria.maxPE}, debt to equity under ${snap.criteria.maxDE}, promoters holding ${snap.criteria.minPromoter}–${snap.criteria.maxPromoter}% and no red flags. ` +
        (share === 1 ? 'Everything you hold passes.' : outside.length ? `${list(outside.map((r) => r.holding.symbol))} sit outside it${outsideWhy(outside)}.` : 'The rest were filtered out, above.') +
        (rows.some((r) => r.kind === 'etf') ? ' ETFs aren’t screened.' : ''),
      symbols: outside.map((r) => r.holding.symbol),
    });
  }

  // 3. Concentration, by value (holdings with a quantity and a price).
  const valued = rows.filter((r) => r.value != null);
  if (valued.length >= 2) {
    const top = [...valued].sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))[0];
    const w = top.weight ?? 0;
    const bySector = new Map<string, number>();
    for (const r of valued) if (r.sector) bySector.set(r.sector, (bySector.get(r.sector) ?? 0) + (r.weight ?? 0));
    const [sectorName, sectorWeight] = [...bySector].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    const heavy: string[] = [];
    if (w >= 0.25) heavy.push(`${top.holding.symbol} is ${pct0(w)} of your portfolio’s value`);
    if (sectorWeight >= 0.4 && bySector.size > 1) heavy.push(`${sectorName} is ${pct0(sectorWeight)} of it`);
    out.push(
      heavy.length
        ? { tone: 'bad', title: 'Concentrated', text: `${heavy.join(' and ')}: a bad stretch there moves the whole portfolio. Holdings above about a quarter of the value, or a sector above two-fifths, are worth a second look.`, symbols: [top.holding.symbol] }
        : { tone: 'good', title: 'Well spread by value', text: `The biggest holding, ${top.holding.symbol}, is ${pct0(w)} of the value${sectorName ? `, and the biggest sector, ${sectorName}, is ${pct0(sectorWeight)}` : ''}.` },
    );
  } else if (valued.length === 0 && n >= 1) {
    out.push({ tone: 'neutral', title: 'Add quantities to see how it’s spread', text: 'With a quantity for each holding you get its value, weight, concentration and day move. Average price adds profit and loss. Both are optional.' });
  }
  if (n < 5) out.push({ tone: 'neutral', title: `${n} ${n === 1 ? 'holding' : 'holdings'}`, text: 'A handful of stocks is concentrated by construction: one company’s bad news is a large share of the result. Index ETFs spread that for you.' });

  // 4. Valuation against the market.
  const pes = rows.filter((r) => r.kind !== 'etf' && r.pe != null).map((r) => r.pe as number);
  const nifty = snap.macro.niftyValuation?.pe.at(-1);
  if (pes.length >= 2 && nifty) {
    const m = median(pes);
    const rel = m / nifty - 1;
    out.push({
      tone: rel < -0.1 ? 'good' : rel > 0.2 ? 'bad' : 'neutral',
      title: `Median PE ${m.toFixed(1)} against the Nifty’s ${nifty.toFixed(1)}`,
      text: rel < -0.1 ? 'You pay less for each rupee of earnings than the market does.' : rel > 0.2 ? 'You pay noticeably more for earnings than the market does; growth has to deliver.' : 'About in line with the market.',
    });
  }

  // 5. Long-term quality, for stocks the data file scores.
  const scored = rows.filter((r) => (r.stock ?? r.out)?.score);
  if (scored.length) {
    const avg = scored.reduce((s, r) => s + ((r.stock ?? r.out)!.score!.total), 0) / scored.length;
    const weak = scored.filter((r) => (r.stock ?? r.out)!.score!.total < 5).map((r) => r.holding.symbol);
    out.push({
      tone: avg >= 6.5 ? 'good' : avg < 5 ? 'bad' : 'neutral',
      title: `Average long-term score ${avg.toFixed(1)} out of 10`,
      text: `Across ${scored.length} ${scored.length === 1 ? 'stock' : 'stocks'} scored on quality, valuation, growth, strength, cash and ownership.${weak.length ? ` Weakest: ${list(weak)}.` : ''}`,
      symbols: weak,
    });
  }

  // 6. The chart: below the 200-day average and near lows (stocks in the screen have the figures).
  if (screen.length) {
    const below = screen.filter((r) => r.stock!.sma200 != null && r.stock!.close < (r.stock!.sma200 as number)).map((r) => r.holding.symbol);
    const lows = nearLows(screen.map((r) => r.stock!), 0.03);
    const near = [...lows[52], ...lows[26], ...lows[4]].map((d) => d.stock.symbol);
    if (below.length || near.length) {
      out.push({
        tone: 'neutral',
        title: 'Chart check',
        text:
          (below.length ? `Below the 200-day average: ${list(below)}. ` : '') +
          (near.length ? `Within 3% of a recent low: ${list(near)}. ` : '') +
          'A stock near its lows is either on sale or falling for a reason; check the long-term score and red flags first.',
        symbols: [...new Set([...below, ...near])],
      });
    }
  }

  // 7. Big institutions: FII and DII stake changes between the last two quarterly filings.
  const fiiCut = screen.filter((r) => (r.stock!.fiiChange ?? 0) <= -0.5).map((r) => r.holding.symbol);
  const fiiAdd = screen.filter((r) => (r.stock!.fiiChange ?? 0) >= 0.5).map((r) => r.holding.symbol);
  if (fiiCut.length || fiiAdd.length) {
    out.push({
      tone: fiiCut.length > fiiAdd.length ? 'bad' : fiiAdd.length > fiiCut.length ? 'good' : 'neutral',
      title: 'Foreign institutions',
      text: (fiiAdd.length ? `FIIs raised their stake in ${list(fiiAdd)}. ` : '') + (fiiCut.length ? `FIIs cut their stake in ${list(fiiCut)}. ` : '') + 'Change of half a point or more between the last two quarterly filings.',
      symbols: [...fiiCut, ...fiiAdd],
    });
  }

  // 8. Profit and loss, for holdings with a quantity and an average price.
  const costed = rows.filter((r) => r.pnlPct != null);
  if (costed.length) {
    const t = totals(rows);
    const sorted = [...costed].sort((a, b) => (b.pnlPct as number) - (a.pnlPct as number));
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    const signed = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${(Math.abs(x) * 100).toFixed(1)}%`;
    out.push({
      tone: t.pnl > 0 ? 'good' : t.pnl < 0 ? 'bad' : 'neutral',
      title: `${t.pnl >= 0 ? 'Up' : 'Down'} ${fmtMoney(Math.abs(t.pnl))}${t.pnlPct != null ? ` (${signed(t.pnlPct)})` : ''} on what you paid`,
      text: costed.length > 1 ? `Best: ${best.holding.symbol} ${signed(best.pnlPct as number)}. Worst: ${worst.holding.symbol} ${signed(worst.pnlPct as number)}.` : `${best.holding.symbol} is the only holding with a cost.`,
      symbols: costed.length > 1 ? [best.holding.symbol, worst.holding.symbol] : [best.holding.symbol],
    });
  }

  // 9. Ideas from the dashboard's own shortlist that you don't hold.
  const held = new Set(rows.map((r) => r.holding.symbol));
  const ideas = topValueFuture(snap.stocks, 12).picks.filter((p) => !held.has(p.stock.symbol)).slice(0, 4);
  if (ideas.length) {
    out.push({
      tone: 'neutral',
      title: 'Top valuation & future-proof shares you don’t hold',
      text: `${ideas.map((p) => `${p.stock.symbol} (${harmonic(p.value, p.future).toFixed(1)})`).join(', ')}. From the dashboard’s shortlist: a place to start researching, not a recommendation.`,
      symbols: ideas.map((p) => p.stock.symbol),
    });
  }

  // 10. Gaps in the data.
  const unknown = rows.filter((r) => r.kind === 'unknown').map((r) => r.holding.symbol);
  const unpriced = rows.filter((r) => r.kind !== 'unknown' && r.price == null).map((r) => r.holding.symbol);
  if (unknown.length || unpriced.length) {
    out.push({
      tone: 'neutral',
      title: 'Missing data',
      text: (unknown.length ? `${list(unknown)} ${unknown.length === 1 ? 'isn’t' : 'aren’t'} on NSE’s list of equities or ETFs: check the symbol. ` : '') + (unpriced.length ? `No price yet for ${list(unpriced)}.` : ''),
      symbols: [...unknown, ...unpriced],
    });
  }
  return out;
}

/** " (PE 31, 44; others fail the debt, promoter or red-flag rules)" for equities outside the screen, from what the day's quotes say. */
function outsideWhy(rows: Position[]): string {
  const dear = rows.filter((r) => r.pe != null && r.pe >= MAX_PE);
  const other = rows.length - dear.length;
  if (!dear.length) return ' (their PE is under the limit, so debt, promoter holding or a red flag keeps them out, or the PE is missing)';
  return ` (${list(dear.map((r) => `${r.holding.symbol} PE ${(r.pe as number).toFixed(0)}`))} above ${MAX_PE}${other > 0 ? `; the others fail another rule or have no PE` : ''})`;
}

// ---------- Finding a security to add ----------

export interface Match {
  symbol: string;
  name: string;
  kind: 'screen' | 'filtered' | 'equity' | 'etf';
}

/** Up to `limit` securities matching what was typed: symbol first, then names that start with it, then names that contain it. */
export function searchSecurities(q: string, snap: Snapshot, ref: Reference, limit = 8): Match[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const inScreen = new Set(snap.stocks.map((x) => x.symbol));
  const filtered = new Set(snap.excluded.map((x) => x.symbol));
  const all = new Map<string, Match>();
  for (const [symbol, { name }] of ref.names) all.set(symbol, { symbol, name, kind: inScreen.has(symbol) ? 'screen' : filtered.has(symbol) ? 'filtered' : 'equity' });
  for (const x of [...snap.stocks, ...snap.excluded]) if (!all.has(x.symbol)) all.set(x.symbol, { symbol: x.symbol, name: x.name, kind: inScreen.has(x.symbol) ? 'screen' : 'filtered' });
  for (const e of snap.etfs ?? []) all.set(e.symbol, { symbol: e.symbol, name: e.name, kind: 'etf' });
  const scored: [number, Match][] = [];
  for (const m of all.values()) {
    const sym = m.symbol.toLowerCase();
    const name = m.name.toLowerCase();
    const rank = sym === s ? 0 : sym.startsWith(s) ? 1 : name.startsWith(s) ? 2 : name.split(/[\s&.-]+/).some((w) => w.startsWith(s)) ? 3 : sym.includes(s) || name.includes(s) ? 4 : -1;
    if (rank >= 0) scored.push([rank, m]);
  }
  // Within a rank, the screen's own stocks first (they have the most to show), then by name.
  const order = { screen: 0, filtered: 1, etf: 2, equity: 3 } as const;
  return scored.sort((a, b) => a[0] - b[0] || order[a[1].kind] - order[b[1].kind] || a[1].symbol.localeCompare(b[1].symbol)).slice(0, limit).map(([, m]) => m);
}
