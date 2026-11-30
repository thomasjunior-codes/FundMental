import type { Asset, Indicators, Overlay, Panel } from '../types.ts';
import type { Config } from '../fund/config.ts';
import { hash01, round, zscore } from '../util.ts';

export interface Candidate {
  symbol: string;
  name: string;
  sector: string;
  /** The composite score, in z units. */
  score: number;
  mom121: number;
  mom61: number;
  vol60: number;
  price: number;
  /** 1 is best. */
  rank: number;
  /** Why it was marked up or down beyond its own numbers, if it was. */
  adjust: string;
}

/**
 * Ranks every stock the fund may buy on day `t`: liquid enough, above its 200-day average (a stock in a downtrend is
 * never bought), and scored on 12-month and 6-month momentum (each skipping the latest month, which tends to
 * reverse) with a tilt towards steadier stocks. Overlay views move scores a little; avoided stocks are left out.
 */
export function rankStocks(panel: Panel, ind: Map<string, Indicators>, t: number, cfg: Config, overlay: Overlay): Candidate[] {
  const rows: { a: Asset; m1: number; m2: number; v: number; px: number }[] = [];
  for (const a of panel.assets.values()) {
    if (a.cls !== 'stock' || !a.traded[t] || overlay.avoid[a.symbol]) continue;
    const i = ind.get(a.symbol);
    if (!i) continue;
    const px = a.close[t];
    if (!(px >= cfg.minPrice) || !(i.adv20[t] >= cfg.minAdv)) continue;
    const [m1, m2, v] = [i.mom121[t], i.mom61[t], i.vol60[t]];
    if (![m1, m2, v].every(Number.isFinite) || !(a.adj[t] > i.sma200[t])) continue;
    rows.push({ a, m1, m2, v, px });
  }
  rows.sort((x, y) => (ind.get(y.a.symbol)?.adv20[t] ?? 0) - (ind.get(x.a.symbol)?.adv20[t] ?? 0));
  rows.length = Math.min(rows.length, cfg.universeTop);
  const z1 = zscore(rows.map((r) => r.m1));
  const z2 = zscore(rows.map((r) => r.m2));
  const z3 = zscore(rows.map((r) => -r.v));
  const scored = rows.map((r, k) => {
    const tilt = overlay.sectorTilt[r.a.sector] ?? 0;
    const bonus = overlay.bonus[r.a.symbol];
    const real = cfg.weightMom121 * z1[k] + cfg.weightMom61 * z2[k] + cfg.weightLowVol * z3[k] + tilt + (bonus?.pts ?? 0);
    const score = cfg.placeboSeed ? hash01(`${cfg.placeboSeed}|${r.a.symbol}|${panel.dates[t].slice(0, 7)}`) : real;
    const adjust = [tilt ? `${r.a.sector} ${tilt > 0 ? 'favoured' : 'out of favour'} by what past events did to it` : '', bonus?.why ?? ''].filter(Boolean).join('; ');
    return { symbol: r.a.symbol, name: r.a.name, sector: r.a.sector, score: round(score, 3), mom121: round(r.m1, 4), mom61: round(r.m2, 4), vol60: round(r.v, 4), price: r.px, rank: 0, adjust };
  });
  scored.sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
  scored.forEach((c, k) => (c.rank = k + 1));
  return scored;
}
