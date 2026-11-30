import type { Asset, History, MacroKey, Meta, Panel } from '../types.ts';
import { lastIndexAtOrBefore } from '../util.ts';

/** Yahoo symbols of the market-wide series, and whether each is read as of the same Indian day or the day before. */
export const MACRO: Record<MacroKey, { symbol: string; lag: 'same' | 'prior' }> = {
  nifty: { symbol: '^NSEI', lag: 'same' },
  vix: { symbol: '^INDIAVIX', lag: 'same' },
  usdinr: { symbol: 'INR=X', lag: 'prior' },
  brent: { symbol: 'BZ=F', lag: 'prior' },
  spx: { symbol: '^GSPC', lag: 'prior' },
  us10y: { symbol: '^TNX', lag: 'prior' },
  dxy: { symbol: 'DX-Y.NYB', lag: 'prior' },
};

/** NSE sector indices on Yahoo, for what events did to each part of the market. */
export const SECTOR_INDICES: { symbol: string; label: string; sectors: string[] }[] = [
  { symbol: '^NSEBANK', label: 'Bank', sectors: ['Financial Services'] },
  { symbol: '^CNXIT', label: 'IT', sectors: ['Information Technology'] },
  { symbol: '^CNXPHARMA', label: 'Pharma', sectors: ['Healthcare'] },
  { symbol: '^CNXAUTO', label: 'Auto', sectors: ['Automobile and Auto Components'] },
  { symbol: '^CNXFMCG', label: 'FMCG', sectors: ['Fast Moving Consumer Goods'] },
  { symbol: '^CNXMETAL', label: 'Metal', sectors: ['Metals & Mining'] },
  { symbol: '^CNXENERGY', label: 'Energy', sectors: ['Oil Gas & Consumable Fuels', 'Power'] },
  { symbol: '^CNXREALTY', label: 'Realty', sectors: ['Realty'] },
  { symbol: '^CNXINFRA', label: 'Infra', sectors: ['Capital Goods', 'Construction', 'Construction Materials'] },
  { symbol: '^CNXPSUBANK', label: 'PSU bank', sectors: [] },
];

/**
 * `field` of `h` as of each master date: the last bar dated on or before it (`same`), or strictly before it (`prior`,
 * for series that trade after India has closed, so the same-dated bar isn't finished yet). NaN before the first bar.
 */
export function alignAsOf(master: string[], h: History, field: 'open' | 'close' | 'adj', lag: 'same' | 'prior'): number[] {
  const out = new Array<number>(master.length).fill(NaN);
  const src = h[field];
  let j = -1;
  for (let t = 0; t < master.length; t++) {
    while (j + 1 < h.dates.length && (lag === 'same' ? h.dates[j + 1] <= master[t] : h.dates[j + 1] < master[t])) j++;
    if (j >= 0) out[t] = src[j];
  }
  return out;
}

/** US yields were once quoted ten times too high on Yahoo (33.0 for 3.3%); bring any such stretch to percent. */
const yieldPercent = (xs: number[]) => xs.map((x) => (x > 20 ? x / 10 : x));

/** One tradable asset on the master calendar. */
export function buildAsset(master: string[], meta: Meta, h: History): Asset {
  const at = new Map(h.dates.map((d, i) => [d, i]));
  const n = master.length;
  const a: Asset = { ...meta, open: new Array(n).fill(NaN), close: new Array(n).fill(NaN), adj: new Array(n).fill(NaN), volume: new Array(n).fill(0), traded: new Array(n).fill(false), div: new Array(n).fill(0), split: new Array(n).fill(1) };
  let [c, ad] = [NaN, NaN];
  for (let t = 0; t < n; t++) {
    const j = at.get(master[t]);
    if (j != null) {
      a.open[t] = h.open[j];
      a.volume[t] = h.volume[j];
      a.traded[t] = true;
      c = h.close[j];
      ad = h.adj[j];
    }
    a.close[t] = c;
    a.adj[t] = ad;
  }
  // An ex-date that isn't a trading day (rare) takes effect on the next one.
  const dayOf = (date: string) => {
    const k = lastIndexAtOrBefore(master, date, true) + 1;
    return k < n && master[k] >= date ? k : -1;
  };
  for (const d of h.dividends) {
    const k = dayOf(d.date);
    if (k >= 0) a.div[k] += d.amount;
  }
  for (const s of h.splits) {
    const k = dayOf(s.date);
    if (k >= 0) a.split[k] *= s.ratio;
  }
  return a;
}

export interface PanelInput {
  /** The Nifty 50: its dates are the trading calendar. */
  nifty: History;
  assets: { meta: Meta; history: History }[];
  macro: Record<MacroKey, History>;
  sectorIdx: Record<string, History>;
}

export function buildPanel(input: PanelInput): Panel {
  const dates = input.nifty.dates;
  const assets = new Map<string, Asset>();
  for (const { meta, history } of input.assets) assets.set(meta.symbol, buildAsset(dates, meta, history));
  const macro = {} as Record<MacroKey, number[]>;
  for (const key of Object.keys(MACRO) as MacroKey[]) {
    const series = alignAsOf(dates, input.macro[key], 'close', MACRO[key].lag);
    macro[key] = key === 'us10y' ? yieldPercent(series) : series;
  }
  const sectorIdx: Record<string, number[]> = {};
  for (const [sym, h] of Object.entries(input.sectorIdx)) sectorIdx[sym] = alignAsOf(dates, h, 'close', 'same');
  return { dates, assets, macro, sectorIdx };
}
