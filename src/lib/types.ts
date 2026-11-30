/** The data file `npm run refresh` writes to public/data/snapshot.json, and the page reads. */

export interface Stock {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  /** Trailing price to earnings. */
  pe: number;
  /** Total debt ÷ shareholders' equity, as a ratio (0.35, not 35%). */
  de: number;
  /** Rupees. */
  marketCap: number;
  /**
   * Last close, and the lowest daily low over 52, 26 and 4 weeks. Used only to work out distances; never shown.
   * A low is null when the stock's usable history is shorter than its window: listed recently, or after
   * a split or demerger the price source hasn't adjusted for.
   */
  close: number;
  low52: number | null;
  low26: number | null;
  low4: number | null;
  /** Average close over the last 200 sessions; null with less usable history than that. */
  sma200: number | null;
  /** Promoter and promoter group holding, percent, from the latest NSE shareholding pattern. */
  promoter: number;
  /** Change in that holding over about a year, percentage points; null without the history. */
  promoterChange: number | null;
  /** Return on capital employed for the latest year, percent; null without the figures. */
  roce: number | null;
  /** Dividends paid over the last year as a percent of the last close. */
  divYield: number;
  /** False when Yahoo had no annual statements, so the cash-flow and balance-sheet checks couldn't run. */
  financialsChecked: boolean;
  /** Foreign and domestic institutional holding, percent, from the latest quarterly shareholding filing; null without one. */
  fii: number | null;
  dii: number | null;
  /** Change since the filing before, percentage points; null without two filings. */
  fiiChange: number | null;
  diiChange: number | null;
  /** Null when Yahoo had no annual statements. */
  fund: Fundamentals | null;
  /** Worked out in the page from the figures above (see score.ts); not in the data file. */
  score?: Score;
  /** Technical score from the last year of daily prices (see technical.ts); null with under 60 sessions. */
  tech?: Score | null;
  /** Price change over the last session and the last 7 calendar days (0.012 = +1.2%). */
  chg1d?: number | null;
  chg7d?: number | null;
  /** Date of the last price used, YYYY-MM-DD. */
  priceDate?: string;
  /** NSE listing date, YYYY-MM-DD, from NSE's equity list. */
  listed?: string | null;
  /** Year the company was incorporated or founded, from its profile; null when the profile doesn't say. */
  founded?: number | null;
  /** Worked out in the page: years since founding, or since listing when the founding year isn't known. */
  ageYears?: number | null;
  /** Set when the source's PE didn't match the company's reported profit and was corrected; says why. */
  peNote?: string | null;
}

/** Long-term figures for the score, from the annual statements. Percentages are percent. */
export interface Fundamentals {
  /** Fiscal years covered, e.g. "FY23–FY26". */
  span: string;
  years: number;
  /** Return on capital employed and operating (EBIT) margin, per year, oldest first. */
  roce: number[];
  margin: number[];
  /** Return on equity, latest year. */
  roe: number | null;
  /** Growth per year over the span; null unless the first and last figures are positive. */
  revenueCagr: number | null;
  profitCagr: number | null;
  /** EBIT ÷ interest, latest year; null with no interest cost. */
  interestCover: number | null;
  currentRatio: number | null;
  /** Operating cash flow ÷ net profit over the last three years. */
  cashConversion: number | null;
  /** Years with positive free cash flow, of years reported. */
  fcfPositive: number;
  fcfYears: number;
  /** Market cap ÷ shareholders' equity. */
  pb: number | null;
  /** Latest year's dividends paid ÷ market cap, percent. */
  dividendYield: number | null;
  /** Change in share count over the span, percent. */
  dilution: number | null;
}

export type EtfCategory = 'broad' | 'sector' | 'factor' | 'international' | 'gold' | 'silver' | 'debt' | 'hybrid';

/** An exchange-traded fund listed on NSE. Percentages are percent. */
export interface Etf {
  symbol: string;
  /** Scheme name, e.g. "Nippon India ETF Nifty 50 BeES". */
  name: string;
  fundHouse: string;
  /** What it tracks: an index, gold, silver, bonds. */
  underlying: string;
  category: EtfCategory;
  /** Last price and the fund's indicative value per unit (iNAV), rupees. Used for the premium; the page doesn't list prices. */
  price: number;
  inav: number | null;
  /** Price above (+) or below (−) iNAV. */
  premium: number | null;
  return1y: number | null;
  return30d: number | null;
  /** How far below its 52-week high. */
  offHigh: number | null;
  /** Last close against the 200-day average (−8 = 8% below); null with under 200 sessions. */
  vs200: number | null;
  /** Average daily traded value over the last 20 sessions, rupees. */
  tradedValue: number | null;
  /** Valuation of the index it tracks, for equity ETFs on an NSE index. */
  indexPe: number | null;
  indexPb: number | null;
  indexDy: number | null;
  /** Price change over the last 7 calendar days, percent; set by the daily update. */
  return7d?: number | null;
  /** NSE listing date, YYYY-MM-DD (for an ETF, about when the fund started trading). */
  listed?: string | null;
  /** Worked out in the page from `listed`. */
  ageYears?: number | null;
}

/** One Google search query, and the NSE stock it's about when there is one. */
export interface TrendItem {
  query: string;
  /** Most searched: interest relative to the top query (100). Rising: percent increase on the period before. */
  value: number;
  /** Rising only: Google's "Breakout", a jump of more than 5,000%. */
  breakout?: boolean;
  symbol?: string;
  name?: string;
}

/** Google Trends related searches for a keyword in India over the past seven days. */
export interface Trends {
  keyword: string;
  /** The week covered, YYYY-MM-DD. */
  from: string;
  to: string;
  top: TrendItem[];
  rising: TrendItem[];
}

/** NSDL's monthly FPI net investment in equity, ₹ crore. */
export interface FlowMonth {
  /** YYYY-MM. */
  month: string;
  fpi: number;
  /** The month still in progress. */
  partial?: boolean;
}

/** NSE's provisional net buying for one day, ₹ crore. */
export interface FlowDay {
  date: string;
  fii: number;
  dii: number;
}

/**
 * What a stock can be filtered out for: the promoter holding rule, or a red flag. Related-party transactions
 * have no group: no free source publishes them in a form that can be screened (see the Stocks page).
 */
export type FlagGroup = 'promoter' | 'pe' | 'cash' | 'balance' | 'governance' | 'regulatory';

export interface Flag {
  group: FlagGroup;
  /** Plain-language reason, e.g. "Statutory auditor resigned (Mar 2026)". */
  text: string;
}

/** A stock that passed PE and D/E but was filtered out by the promoter rule or a red flag. */
export interface Excluded {
  symbol: string;
  name: string;
  sector: string;
  industry: string;
  pe: number;
  de: number;
  marketCap: number;
  promoter: number | null;
  /** Change in promoter holding over about a year, percentage points. */
  promoterChange: number | null;
  flags: Flag[];
  fund: Fundamentals | null;
  score?: Score;
  tech?: Score | null;
  chg1d?: number | null;
  chg7d?: number | null;
  priceDate?: string;
  listed?: string | null;
  founded?: number | null;
  ageYears?: number | null;
  peNote?: string | null;
}

export type PillarKey = 'quality' | 'growth' | 'strength' | 'cash' | 'value' | 'owners';

export type TechKey = 'ma' | 'rsi' | 'bollinger' | 'volume' | 'levels' | 'trend';

export interface Pillar {
  key: PillarKey | TechKey;
  name: string;
  /** Share of the total, 0–1. */
  weight: number;
  /** 0–10, or null when the figures aren't there (the total then reweights the rest). */
  score: number | null;
  why: string;
}

/** The long-term score (six pillars) or the technical score (six indicators), weighted to a total out of 10. */
export interface Score {
  total: number;
  band: 'strong' | 'good' | 'fair' | 'weak';
  pillars: Pillar[];
  /** Technical score only: a few short phrases for lists ("Above 50 & 200 DMA", "RSI 58"). */
  notes?: string[];
}

/** Dates (YYYY-MM-DD) and values of the same length. */
export interface Series {
  dates: string[];
  values: number[];
}

export interface RepoChange {
  /** YYYY-MM-DD the new rate took effect. */
  date: string;
  /** Percent, e.g. 5.5. */
  rate: number;
}

/** Nifty 50 valuation from niftyindices.com, one row per trading day since April 2021. */
export interface NiftyValuation {
  dates: string[];
  pe: number[];
  pb: number[];
  /** Dividend yield, percent. */
  dy: number[];
  /**
   * Set by the daily update in the app: days after this date are estimated from the index's moves (earnings don't
   * change in a week), until the next full refresh reads niftyindices.com again.
   */
  estimatedAfter?: string;
}

/** Nifty 50 daily closes for about a year, with the 200-session average on each day. */
export interface NiftyTrend {
  dates: string[];
  close: number[];
  sma200: number[];
}

/** public/data/about.json: what each company does, by symbol. Loaded after the page draws. */
export type AboutMap = Record<string, string>;

export interface Snapshot {
  /** ISO time the refresh finished. */
  generatedAt: string;
  /** ISO time the app's daily price update last finished; prices, PE, lows, averages and macro charts are from then. */
  liveAt?: string;
  /** Last trading day in the price data, YYYY-MM-DD. */
  asOf: string;
  criteria: { maxPE: number; maxDE: number; minPromoter: number; maxPromoter: number };
  counts: {
    /** NSE equities checked. */
    universe: number;
    /** Positive PE under the limit. */
    peOk: number;
    /** Of those, no debt-to-equity figure available, so left out. */
    deMissing: number;
    /** Also debt to equity under the limit. */
    deOk: number;
    /** Also promoter holding inside the range. */
    promoterOk: number;
    /** Also no red flags: the screen. */
    passed: number;
  };
  stocks: Stock[];
  /** Passed PE and D/E, then filtered out, with the reasons. */
  excluded: Excluded[];
  /** Every ETF on NSE; empty if NSE's ETF list couldn't be read. */
  etfs: Etf[];
  /** The week's most searched and fastest-rising stocks on Google; null if Google Trends didn't answer. */
  trends: Trends | null;
  flows: {
    /** About two years of NSDL's monthly FPI figures; null if NSDL couldn't be reached. */
    monthly: FlowMonth[] | null;
    /** NSE's daily figures, kept in data/fii-dii-daily.json since 16 Oct 2026; grows by a day each refresh. */
    daily: FlowDay[];
  };
  macro: {
    /** Rupees per US dollar, about a year of daily closes. */
    usdinr: Series;
    /** International gold price in rupees per 10 g (before Indian duties and taxes). */
    gold: Series;
    repo: { current: number; history: RepoChange[] };
    /** Null when niftyindices.com couldn't be reached. */
    niftyValuation: NiftyValuation | null;
    nifty: NiftyTrend | null;
    /** India VIX: expected Nifty volatility over the next 30 days, percent. */
    vix: Series;
    /** Brent crude, US dollars per barrel. */
    brent: Series;
  };
}

/** public/data/quotes.json: the last price of every NSE equity and ETF, so the Portfolio page can value any holding. */
export interface QuotesFile {
  /** ISO time it was read. */
  at: string;
  /** Date of the newest price, YYYY-MM-DD. */
  date: string;
  /** [symbol, price ₹, trailing PE or null, last session's change % or null, price date YYYY-MM-DD]. */
  rows: [string, number, number | null, number | null, string][];
}
