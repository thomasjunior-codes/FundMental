// What the backtest and the daily run share: reading the market data into one aligned panel.
import { cleanHistory } from '../src/data/clean.ts';
import { dropIncompleteBar, fetchHistory } from '../src/data/yahoo.ts';
import { loadUniverse, BENCHMARK, GOLD } from '../src/data/universe.ts';
import { buildPanel, MACRO, SECTOR_INDICES } from '../src/data/panel.ts';
import type { History, MacroKey, Meta, Panel } from '../src/types.ts';
import { pool } from '../src/util.ts';

export const ROOT = new URL('..', import.meta.url);
export const DATA = new URL('data/', ROOT);
export const path = (u: URL) => decodeURIComponent(u.pathname).replace(/^\/([A-Za-z]:)/, '$1');

export interface LoadOptions {
  /** Start of the market-wide series: long, so the event study and forecast have a history to learn from. */
  from: string;
  /** Start of each stock's series. */
  stocksFrom: string;
  /** Development: keep fetched histories here between runs. */
  cacheDir?: string;
  maxAgeMs?: number;
  now?: Date;
  /**
   * Keep today's bar while the Indian market is still open. It holds the live price as its close, which is what a
   * session run trades at. Otherwise an unfinished bar is dropped and only complete days are read.
   */
  keepToday?: boolean;
  log?: (s: string) => void;
}

export interface Loaded {
  panel: Panel;
  universe: Meta[];
  /** Stocks Yahoo had no data for. */
  missing: string[];
  nifty: History;
}

/** Fetches the Nifty 200 and everything the fund reads, and lines it all up on the Indian trading calendar. */
export async function loadPanel(o: LoadOptions): Promise<Loaded> {
  const log = o.log ?? (() => undefined);
  const fetchOpts = { cacheDir: o.cacheDir, maxAgeMs: o.maxAgeMs };
  const universe = await loadUniverse(path(new URL('universe.json', DATA)));
  log(`  ${universe.length} companies in the Nifty 200`);

  const get = async (symbol: string, from: string) => {
    const h = await fetchHistory(symbol, from, fetchOpts);
    return h ? (o.keepToday ? h : dropIncompleteBar(h, o.now)) : null;
  };
  const nifty = await get(MACRO.nifty.symbol, o.from);
  if (!nifty) throw new Error('No Nifty history from Yahoo');

  const macro = {} as Record<MacroKey, History>;
  for (const key of Object.keys(MACRO) as MacroKey[]) {
    const h = key === 'nifty' ? nifty : await get(MACRO[key].symbol, o.from);
    if (!h) throw new Error(`No ${MACRO[key].symbol} history from Yahoo`);
    macro[key] = h;
  }
  const sectorIdx: Record<string, History> = {};
  for (const s of SECTOR_INDICES) {
    const h = await get(s.symbol, o.from);
    if (h) sectorIdx[s.symbol] = h;
  }
  log(`  market series and ${Object.keys(sectorIdx).length} sector indices read`);

  const wanted: Meta[] = [BENCHMARK, GOLD, ...universe.filter((m) => m.symbol !== BENCHMARK.symbol && m.symbol !== GOLD.symbol)];
  const missing: string[] = [];
  const histories = await pool(wanted, 6, async (m) => {
    try {
      return await get(`${m.symbol}.NS`, m.cls === 'stock' ? o.stocksFrom : o.from);
    } catch {
      return null;
    }
  });
  const assets: { meta: Meta; history: History }[] = [];
  wanted.forEach((meta, i) => {
    const raw = histories[i];
    const { history, notes } = raw ? cleanHistory(raw) : { history: null, notes: [] };
    for (const n of notes) log(`  ${n}`);
    if (history && history.dates.length > 30) assets.push({ meta, history });
    else missing.push(meta.symbol);
  });
  if (missing.length > wanted.length * 0.2) throw new Error(`Yahoo had no data for ${missing.length} of ${wanted.length} symbols`);
  if (!assets.some((a) => a.meta.symbol === BENCHMARK.symbol)) throw new Error('No Nifty BeES history, so there is no index fund to compare with');
  log(`  ${assets.length} prices read${missing.length ? `; none for ${missing.join(', ')}` : ''}`);
  return { panel: buildPanel({ nifty, assets, macro, sectorIdx }), universe, missing, nifty };
}
