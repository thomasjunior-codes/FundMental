import type { Panel } from '../types.ts';
import { BENCHMARK } from '../data/universe.ts';
import { mean } from '../util.ts';

/**
 * A gauge of the hindsight built into any test on today's Nifty 200: what holding every one of those companies in equal
 * parts (rebalanced daily, no costs) would have done from `from`. The companies that became index members did well
 * to get there, so this beats the real index by a margin that no strategy earned. Starts from `start` rupees.
 */
export function equalWeightHold(panel: Panel, from: string, start: number): { dates: string[]; values: number[] } {
  const t0 = panel.dates.findIndex((d) => d >= from);
  const stocks = [...panel.assets.values()].filter((a) => a.cls === 'stock');
  const dates: string[] = [];
  const values: number[] = [];
  let v = start;
  for (let t = Math.max(1, t0); t < panel.dates.length; t++) {
    const rs: number[] = [];
    for (const a of stocks) {
      const [x, y] = [a.adj[t], a.adj[t - 1]];
      if (a.traded[t] && Number.isFinite(x) && Number.isFinite(y) && y > 0) rs.push(x / y - 1);
    }
    if (rs.length < 20) continue;
    v *= 1 + mean(rs);
    dates.push(panel.dates[t]);
    values.push(v);
  }
  return { dates, values };
}

/** The index fund's compound annual growth over the same dates, from the benchmark's adjusted prices. */
export function benchCagr(panel: Panel, from: string, to: string): number | null {
  const b = panel.assets.get(BENCHMARK.symbol);
  const t0 = panel.dates.findIndex((d) => d >= from);
  const t1 = panel.dates.findIndex((d) => d >= to);
  if (!b || t0 < 0) return null;
  const end = t1 < 0 ? panel.dates.length - 1 : t1;
  const years = (Date.parse(panel.dates[end]) - Date.parse(panel.dates[t0])) / (365.25 * 86_400_000);
  return years > 0 ? (b.adj[end] / b.adj[t0]) ** (1 / years) - 1 : null;
}
