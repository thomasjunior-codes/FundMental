import type { MacroReading, MacroState, Panel, Regime } from '../types.ts';
import type { Config } from '../fund/config.ts';
import { rollingMean } from './indicators.ts';

/** Moving averages of the market series that the exposure rules read, worked out once per panel. */
export interface MarketAverages {
  niftySma50: number[];
  niftySma200: number[];
  spxSma200: number[];
}

export const marketAverages = (panel: Panel): MarketAverages => ({
  niftySma50: rollingMean(panel.macro.nifty, 50),
  niftySma200: rollingMean(panel.macro.nifty, 200),
  spxSma200: rollingMean(panel.macro.spx, 200),
});

const pct = (x: number, d = 1) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(d)}%`;
const sgn = (x: number, d = 2) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(d)}`;
const back = (xs: number[], t: number, k: number) => (t >= k ? xs[t - k] : NaN);

/**
 * How much of the fund should be in equities, from the market's own state: the trend of the Nifty, how frightened
 * the market is (India VIX), and whether Wall Street is in an uptrend. These are the rules of a cautious
 * fund manager, set in advance, and they only ever take exposure off a full 100% (never more than 100%).
 * The learned layers (event playbook, forecast) add to this separately.
 */
export function macroState(panel: Panel, avg: MarketAverages, t: number, cfg: Config['exposure']): MacroState {
  const m = panel.macro;
  const [nifty, s50, s200] = [m.nifty[t], avg.niftySma50[t], avg.niftySma200[t]];
  const steps: MacroState['steps'] = [];
  const add = (label: string, pts: number) => steps.push({ label, pts });

  const below200 = nifty < s200;
  const below50 = s50 < s200;
  if (below200 && below50) add('Nifty is below its 200-day average and the 50-day is under it too: a downtrend', -cfg.trendBroken);
  else if (below200 || below50) add(below200 ? 'Nifty is below its 200-day average' : 'The 50-day average has slipped under the 200-day', -cfg.trendMixed);
  else add('Nifty is above its 200-day average, which is rising: an uptrend', 0);

  const vix = m.vix[t];
  if (vix > 30) add(`India VIX ${vix.toFixed(1)}: panic`, -cfg.vixOver30);
  else if (vix > 25) add(`India VIX ${vix.toFixed(1)}: fear`, -cfg.vixOver25);
  else if (vix > 20) add(`India VIX ${vix.toFixed(1)}: nervous`, -cfg.vixOver20);
  else add(`India VIX ${vix.toFixed(1)}: calm enough`, 0);

  const spxWeak = m.spx[t] < avg.spxSma200[t];
  add(spxWeak ? 'The S&P 500 is below its 200-day average: global risk appetite is weak' : 'The S&P 500 is above its 200-day average', spxWeak ? -cfg.globalWeak : 0);

  const total = 100 + steps.reduce((n, s) => n + s.pts, 0);
  const exposure = Math.max(cfg.floor, Math.min(1, total / 100));
  const regime: Regime = exposure >= 0.85 ? 'risk-on' : exposure >= 0.55 ? 'neutral' : 'risk-off';

  const readings: MacroReading[] = [];
  const read = (key: string, label: string, value: number, shown: string, text: string, tone: MacroReading['tone']) => readings.push({ key, label, value, shown, read: text, tone });

  const vsAvg = nifty / s200 - 1;
  read('nifty', 'Nifty 50 vs its 200-day average', vsAvg, pct(vsAvg), vsAvg >= 0 ? 'Uptrend: the index is above its long-term average' : 'Downtrend: the index is below its long-term average', vsAvg >= 0 ? 'good' : 'bad');
  read('vix', 'India VIX', vix, vix.toFixed(1), vix > 25 ? 'Fear: sell-offs deepen in this zone' : vix > 20 ? 'Nervous: swings are widening' : vix < 14 ? 'Complacent: calm, but little cushion' : 'Calm to normal', vix > 20 ? 'bad' : 'good');
  const fx = m.usdinr[t] / back(m.usdinr, t, 21) - 1;
  read('usdinr', 'Rupee per dollar, 1 month', fx, pct(fx), fx > 0.015 ? 'Rupee weakening: foreign investors tend to pull money out, exporters gain' : fx < -0.015 ? 'Rupee strengthening: good for importers and foreign inflows' : 'Rupee steady', fx > 0.015 ? 'bad' : fx < -0.015 ? 'good' : 'neutral');
  const oil = m.brent[t] / back(m.brent, t, 21) - 1;
  read('brent', 'Brent crude, 1 month', oil, pct(oil), oil > 0.12 ? 'Dearer oil: India imports most of its oil, so inflation and the rupee come under pressure' : oil < -0.12 ? 'Cheaper oil: eases inflation and the import bill' : 'Oil steady', oil > 0.12 ? 'bad' : oil < -0.12 ? 'good' : 'neutral');
  const yl = m.us10y[t] - back(m.us10y, t, 21);
  read('us10y', 'US 10-year yield, 1 month (points)', yl, sgn(yl), yl > 0.3 ? 'Yields jumping: money flows back to US bonds, emerging markets suffer' : yl < -0.3 ? 'Yields falling: supportive for emerging markets' : 'Yields steady', yl > 0.3 ? 'bad' : yl < -0.3 ? 'good' : 'neutral');
  const dx = m.dxy[t] / back(m.dxy, t, 21) - 1;
  read('dxy', 'Dollar index, 1 month', dx, pct(dx), dx > 0.03 ? 'Strong dollar: a headwind for emerging markets' : dx < -0.03 ? 'Weak dollar: a tailwind for emerging markets' : 'Dollar steady', dx > 0.03 ? 'bad' : dx < -0.03 ? 'good' : 'neutral');
  const sp = m.spx[t] / avg.spxSma200[t] - 1;
  read('spx', 'S&P 500 vs its 200-day average', sp, pct(sp), sp >= 0 ? 'Wall Street in an uptrend' : 'Wall Street in a downtrend', sp >= 0 ? 'good' : 'bad');

  return { regime, exposure, steps, readings };
}
