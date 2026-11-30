/** ETFs: what each one holds, who runs it, and how its figures are worked out. */
import type { EtfCategory } from './types.ts';

export const CATEGORY_LABEL: Record<EtfCategory, string> = {
  broad: 'Broad market',
  sector: 'Sector & theme',
  factor: 'Factor & strategy',
  international: 'International',
  gold: 'Gold',
  silver: 'Silver',
  debt: 'Debt & liquid',
  hybrid: 'Hybrid',
};

/** An ETF trading less than this a day, on average, is thinly traded: wide spreads, prices that drift from value. */
export const LIQUID_MIN = 1e7;

/** Index names that pick a style of stock (value, momentum…) rather than a market or sector. */
const FACTOR = /value|momentum|quality|low ?vol|alpha|equal ?weight|dividend|growth|multi ?cap|enhanced|factor|beta|top 10|top 15|top 20/i;
/** Index names that cover the whole market or a size band of it. */
const BROAD = /^(nifty ?50|nifty next 50|nifty ?100|nifty ?200|nifty ?500|nifty total market|nifty midcap|nifty smallcap|nifty largemidcap|nifty large ?mid|(bse )?sensex|bse (100|200|500|midcap|smallcap|largecap)|msci india)/i;

/**
 * The category, from NSE's own grouping (equity, debt, commodity, global indices, hybrid) and, for equity,
 * the index the ETF follows.
 */
export function categorize(group: string, underlying: string): EtfCategory {
  const g = group.trim().toUpperCase();
  if (g === 'DEBT') return 'debt';
  if (g === 'GLOBAL INDICES') return 'international';
  if (g === 'HYBRID') return 'hybrid';
  if (g === 'COMMODITY') return /silver/i.test(underlying) ? 'silver' : 'gold';
  if (FACTOR.test(underlying)) return 'factor';
  if (BROAD.test(underlying.trim())) return 'broad';
  return 'sector';
}

/** Fund houses by the start of NSE's security name (e.g. "NIPINDETFNIFTYBEES"); same list as DividendMonitor. */
const ISSUERS: [RegExp, string][] = [
  [/^(NIPINDETF|NIP IND|NIPPONAMC|RELCAPAMC)/i, 'Nippon India'],
  [/^MIRAEAMC/i, 'Mirae Asset'],
  [/^MOTILAL/i, 'Motilal Oswal'],
  [/^ICICIPR/i, 'ICICI Prudential'],
  [/^GROWWAMC/i, 'Groww'],
  [/^DSPAMC/i, 'DSP'],
  [/^HDFC/i, 'HDFC'],
  [/^KOTAK/i, 'Kotak'],
  [/^EDEL/i, 'Edelweiss'],
  [/^UTIAMC/i, 'UTI'],
  [/^SBI/i, 'SBI'],
  [/^(BIRLASLAMC|ABSL)/i, 'Aditya Birla Sun Life'],
  [/^AXISAMC/i, 'Axis'],
  [/^ZERODHAAMC/i, 'Zerodha'],
  [/^AONEAMC/i, 'Angel One'],
  [/^TATAAML/i, 'Tata'],
  [/^LIC/i, 'LIC'],
  [/^BFAM/i, 'Bajaj Finserv'],
  [/^BANDHANAMC/i, 'Bandhan'],
  [/^360ONEAMC/i, '360 ONE'],
  [/^BARODABNP/i, 'Baroda BNP Paribas'],
  [/^QUANTUM/i, 'Quantum'],
  [/^QUANT_AMC/i, 'Quant'],
  [/^(INVESCO|IVZ|RELIGARAMC)/i, 'Invesco'],
  [/^UNIONAMC/i, 'Union'],
  [/^CHOICEAMC/i, 'Choice'],
  [/^HSBCAMC/i, 'HSBC'],
  [/^JIOBLACKROCK/i, 'Jio BlackRock'],
  [/^WEALTH\b/i, 'The Wealth Company'],
];

export function fundHouse(securityName: string): string {
  return ISSUERS.find(([re]) => re.test(securityName.trim()))?.[1] ?? '';
}

/** Index names compared without case, spaces, or "index"/"total returns"/"TRI": "Nifty Bank Index" ≈ "NIFTY BANK". */
export const indexKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/\b(total returns?|tri|index|etf)\b/g, '')
    .replace(/[^a-z0-9]/g, '');

/** How far the price is above (+) or below (−) the fund's live value (iNAV), percent. */
export const premium = (price: number, inav: number | null): number | null =>
  inav && inav > 0 && price > 0 ? Math.round((price / inav - 1) * 10_000) / 100 : null;
