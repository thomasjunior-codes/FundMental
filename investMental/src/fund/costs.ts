import type { AssetClass, Charges } from '../types.ts';
import { round } from '../util.ts';

/**
 * What a delivery trade on NSE costs through a discount broker, as published for 2025. Rates change from time to
 * time, so treat the totals as a close estimate, not an invoice. Gold ETFs aren't equity, so they pay no STT.
 */
export const RATES = {
  /** Brokerage: the lower of this flat amount and this share of the trade. */
  brokerageFlat: 20,
  brokeragePct: 0.0003,
  /** Securities transaction tax: 0.1% of a stock trade on each side; equity ETFs 0.001% on the sale only. */
  sttStock: 0.001,
  sttEtfSell: 0.00001,
  /** NSE's transaction charge. */
  exchange: 0.0000297,
  /** SEBI's turnover fee: ₹10 a crore. */
  sebi: 0.000001,
  /** Stamp duty, on the buy side only. */
  stamp: 0.00015,
  gst: 0.18,
  /** Depository charge on each sale of a holding (₹13.5 plus GST). */
  dp: 13.5 * 1.18,
};

/** The costs of buying or selling `value` rupees of an asset of class `cls`. */
export function charges(side: 'BUY' | 'SELL', value: number, cls: AssetClass): Charges {
  const brokerage = Math.min(RATES.brokerageFlat, value * RATES.brokeragePct);
  const stt = cls === 'stock' ? value * RATES.sttStock : cls === 'equity-etf' && side === 'SELL' ? value * RATES.sttEtfSell : 0;
  const exchange = value * RATES.exchange;
  const sebi = value * RATES.sebi;
  const stamp = side === 'BUY' ? value * RATES.stamp : 0;
  const gst = (brokerage + exchange + sebi) * RATES.gst;
  const dp = side === 'SELL' ? RATES.dp : 0;
  const total = brokerage + stt + exchange + sebi + stamp + gst + dp;
  return {
    brokerage: round(brokerage),
    stt: round(stt),
    exchange: round(exchange),
    sebi: round(sebi),
    stamp: round(stamp),
    gst: round(gst),
    dp: round(dp),
    total: round(total),
  };
}
