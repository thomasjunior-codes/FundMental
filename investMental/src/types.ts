/** Types shared by the engine and the page. Money is rupees; weights and returns are decimals (0.12 = 12%). */

// ---------- Market data ----------

export interface Dividend {
  date: string;
  amount: number;
}
export interface Split {
  date: string;
  /** New shares per old share: 2 for a 2-for-1 split or a 1:1 bonus. */
  ratio: number;
}

/** Daily bars for one Yahoo symbol, in its exchange's local dates, oldest first. */
export interface History {
  symbol: string;
  /** Exchange time zone, e.g. Asia/Kolkata. It decides how the series lines up with the Indian trading day. */
  tz: string;
  dates: string[];
  open: number[];
  high: number[];
  low: number[];
  /** Split-adjusted, not dividend-adjusted: the price a trade would have printed (back-adjusted for later splits). */
  close: number[];
  /** Adjusted for splits and dividends: total return. Used for returns and indicators, never for fills. */
  adj: number[];
  volume: number[];
  dividends: Dividend[];
  splits: Split[];
}

export type AssetClass = 'stock' | 'equity-etf' | 'gold-etf';

/** What the fund may hold. */
export interface Meta {
  symbol: string;
  name: string;
  /** NSE's industry for stocks (Financial Services, Information Technology…). */
  sector: string;
  cls: AssetClass;
}

/** One tradable asset on the Indian trading calendar. Arrays are aligned to Panel.dates. */
export interface Asset extends Meta {
  /** NaN on days it didn't trade. */
  open: number[];
  /** Forward-filled over days it didn't trade, so a position can always be valued. NaN before its first bar. */
  close: number[];
  adj: number[];
  /** Units traded; 0 on days it didn't trade. */
  volume: number[];
  traded: boolean[];
  /** Cash dividend per share going ex on each day (0 on most days). */
  div: number[];
  /** New shares per old share on the day a split or bonus takes effect (1 on most days). */
  split: number[];
}

export type MacroKey = 'nifty' | 'vix' | 'usdinr' | 'brent' | 'spx' | 'us10y' | 'dxy';

/** Everything the strategy can see, lined up on the Indian trading days in `dates`. */
export interface Panel {
  dates: string[];
  assets: Map<string, Asset>;
  /**
   * Market-wide series. Indian ones are as of the day's close; foreign ones (S&P 500, US yields, dollar index, crude,
   * the rupee) are as of the last close before the Indian day, which is all that's known when India's market shuts.
   */
  macro: Record<MacroKey, number[]>;
  /** NSE sector index closes (same-day), by Yahoo symbol, for the event study. */
  sectorIdx: Record<string, number[]>;
}

export interface Indicators {
  sma50: number[];
  sma200: number[];
  /** 12-month return skipping the latest month, and 6-month skipping the latest month. */
  mom121: number[];
  mom61: number[];
  ret1m: number[];
  /** Annualised volatility of daily returns over 60 days. */
  vol60: number[];
  /** Average daily traded value over 20 days, rupees. */
  adv20: number[];
  /** Close against its 252-day high (−0.1 = 10% below). */
  drawdown: number[];
}

// ---------- Fund ----------

export interface Charges {
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stamp: number;
  gst: number;
  dp: number;
  total: number;
}

export interface Lot {
  date: string;
  qty: number;
  price: number;
  /** Charges paid to buy this lot, rupees (for the whole lot). */
  fee: number;
}

export interface Position {
  symbol: string;
  name: string;
  sector: string;
  cls: AssetClass;
  qty: number;
  lots: Lot[];
  entryDate: string;
  /** Highest close since the position was opened, for the trailing stop. */
  peak: number;
  /** Why the fund bought it, in words. */
  thesis: string;
}

export type OrderTag = 'entry' | 'add' | 'trim' | 'exit' | 'stop' | 'risk-off' | 'news' | 'rebalance';

export interface Order {
  symbol: string;
  side: 'BUY' | 'SELL';
  qty: number;
  reason: string;
  tag: OrderTag;
  decidedOn: string;
  /** Tries so far to fill it (a stock that didn't trade is retried). */
  attempts: number;
}

export interface Trade {
  id: number;
  /** Execution date. */
  date: string;
  decidedOn: string;
  symbol: string;
  name: string;
  sector: string;
  side: 'BUY' | 'SELL';
  qty: number;
  price: number;
  value: number;
  charges: Charges;
  /** Cash that moved: −(value + charges) for a buy, value − charges for a sell. */
  cash: number;
  reason: string;
  tag: OrderTag;
  /** Sells only: profit after all charges, its percent of cost, and the days held (cost-weighted over the lots sold). */
  realized?: number;
  realizedPct?: number;
  heldDays?: number;
}

/** The fund's saved state. Everything else (NAV history, trades) is a log beside it. */
export interface FundState {
  version: 1;
  startDate: string;
  startCash: number;
  cash: number;
  positions: Record<string, Position>;
  pending: Order[];
  /** Last trading day fully processed. */
  lastDate: string;
  /** The index fund's price when the fund opened (a live price if it opened mid-session), so both start at the same moment. */
  benchBase?: number;
  lastRebalance: string;
  /** Equity exposure the last rebalance aimed for, to tell when it has moved enough to rebalance again. */
  lastExposure: number;
  nextTradeId: number;
}

export interface NavRow {
  date: string;
  nav: number;
  cash: number;
  /** Equity share of NAV, 0–1. */
  exposure: number;
  /** The index fund (Nifty BeES, dividends reinvested) that started with the same money on the same day. */
  bench: number;
  /** Day's note: "Rebalanced", "Stopped out of X"… (blank on quiet days). */
  note?: string;
}

// ---------- Brain ----------

export type Regime = 'risk-on' | 'neutral' | 'risk-off';

export interface MacroReading {
  key: string;
  label: string;
  value: number;
  /** The figure as shown: "+2.1%", "16.5". */
  shown: string;
  /** What it means for the fund in a few words. */
  read: string;
  tone: 'good' | 'bad' | 'neutral';
}

export interface ExposureStep {
  label: string;
  /** Percentage points added to (+) or taken off (−) the equity exposure. */
  pts: number;
}

export interface MacroState {
  regime: Regime;
  /** Target share of NAV in equities before the learned overlays, 0–1. */
  exposure: number;
  steps: ExposureStep[];
  readings: MacroReading[];
}

/** What the learned and live layers ask the strategy to do today, on top of the price rules. */
export interface Overlay {
  /** Percentage points on the equity exposure, from the playbook and the forecast. */
  exposurePts: number;
  /** Score points (z units) added to every stock of a sector (NSE industry name): a learned view of how it reacts. */
  sectorTilt: Record<string, number>;
  /** Symbols not to buy (and to sell if held), with why. */
  avoid: Record<string, string>;
  /** Small score bonus in score units, with why (FundMental's quality view). */
  bonus: Record<string, { pts: number; why: string }>;
  notes: string[];
}

export const emptyOverlay = (): Overlay => ({ exposurePts: 0, sectorTilt: {}, avoid: {}, bonus: {}, notes: [] });
