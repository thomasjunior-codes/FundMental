/**
 * A technical score out of 10 from about a year of daily prices and volumes, beside the long-term (fundamental) one.
 * Six readings, each scored 0–10 and explained in a sentence: moving averages (50, 100 and 200-day, simple and
 * exponential), RSI, Bollinger bands, OBV and volume, support and resistance, and the trendline. It describes the
 * price trend and momentum now; it says nothing about the business. Shared by the refresh script and the app.
 */
import { scale } from './score.ts';
import { sinceLastBreak, type Bar } from './prices.ts';
import type { Pillar, Score, TechKey } from './types.ts';

export const TECH_PILLARS: { key: TechKey; name: string; weight: number }[] = [
  { key: 'ma', name: 'Moving averages', weight: 0.25 },
  { key: 'volume', name: 'OBV & volume', weight: 0.2 },
  { key: 'rsi', name: 'RSI (14)', weight: 0.15 },
  { key: 'levels', name: 'Support & resistance', weight: 0.15 },
  { key: 'trend', name: 'Trendline', weight: 0.15 },
  { key: 'bollinger', name: 'Bollinger bands', weight: 0.1 },
];

/** Fewer sessions than this and there's no score. */
export const MIN_SESSIONS = 60;

const TECH_BAND_LABEL: Record<Score['band'], string> = { strong: 'Bullish', good: 'Positive', fair: 'Neutral', weak: 'Bearish' };
export const techBandLabel = (b: Score['band']): string => TECH_BAND_LABEL[b];

// ---------- Indicators ----------

const mean = (xs: number[]) => xs.reduce((n, x) => n + x, 0) / xs.length;

/** Average of the last `n` values; null with fewer. */
export function sma(values: number[], n: number): number | null {
  return values.length < n ? null : mean(values.slice(-n));
}

/** Exponential moving average at each point from the `n`th on, seeded with the simple average of the first `n`. */
export function emaSeries(values: number[], n: number): number[] {
  if (values.length < n) return [];
  const k = 2 / (n + 1);
  let e = mean(values.slice(0, n));
  const out = [e];
  for (let i = n; i < values.length; i++) {
    e = values[i] * k + e * (1 - k);
    out.push(e);
  }
  return out;
}

export const ema = (values: number[], n: number): number | null => emaSeries(values, n).at(-1) ?? null;

/** Wilder's relative strength index over `n` sessions (0–100); null with too little history. */
export function rsi(values: number[], n = 14): number | null {
  if (values.length <= n) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= n;
  loss /= n;
  for (let i = n + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (n - 1) + Math.max(d, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

export interface Bands {
  mid: number;
  upper: number;
  lower: number;
  /** Where the close sits: 0 at the lower band, 1 at the upper. */
  pctB: number;
  /** Band width ÷ middle band. */
  width: number;
}

/** Bollinger bands: `n`-day average ± `k` standard deviations, for the last close. */
export function bollinger(values: number[], n = 20, k = 2): Bands | null {
  if (values.length < n) return null;
  const w = values.slice(-n);
  const mid = mean(w);
  const sd = Math.sqrt(mean(w.map((x) => (x - mid) ** 2)));
  const upper = mid + k * sd;
  const lower = mid - k * sd;
  const close = values[values.length - 1];
  return { mid, upper, lower, pctB: upper > lower ? (close - lower) / (upper - lower) : 0.5, width: mid > 0 ? (upper - lower) / mid : 0 };
}

/** On-balance volume: running total of volume, added on up days and taken away on down days. */
export function obv(bars: Bar[]): number[] {
  const out: number[] = [];
  let total = 0;
  bars.forEach((b, i) => {
    if (i > 0) {
      const v = b.volume ?? 0;
      if (b.close > bars[i - 1].close) total += v;
      else if (b.close < bars[i - 1].close) total -= v;
    }
    out.push(total);
  });
  return out;
}

/** Least-squares line through `ys` at x = 0, 1, 2…: slope, intercept and R² (0–1). */
export function linreg(ys: number[]): { slope: number; intercept: number; r2: number } {
  const n = ys.length;
  const mx = (n - 1) / 2;
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  ys.forEach((y, x) => {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
  });
  const slope = sxx ? sxy / sxx : 0;
  return { slope, intercept: my - slope * mx, r2: sxx && syy ? (sxy * sxy) / (sxx * syy) : 0 };
}

const highOf = (b: Bar) => b.high ?? b.close;

/** Swing highs and lows: a bar whose high (low) is the highest (lowest) of the `k` bars either side. */
export function pivots(bars: Bar[], k = 3): { highs: number[]; lows: number[] } {
  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = k; i < bars.length - k; i++) {
    const win = bars.slice(i - k, i + k + 1);
    if (highOf(bars[i]) >= Math.max(...win.map(highOf))) highs.push(highOf(bars[i]));
    if (bars[i].low <= Math.min(...win.map((b) => b.low))) lows.push(bars[i].low);
  }
  return { highs, lows };
}

/** Percentile (0–1) of the last value among `values`. */
const rankOfLast = (values: number[]) => values.filter((v) => v < values[values.length - 1]).length / values.length;

/** Piecewise straight line through [x, score] points, flat beyond the ends. */
function curve(x: number, pts: [number, number][]): number {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x0, y0] = pts[i - 1];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return pts[pts.length - 1][1];
}

const fmt = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: n >= 100 ? 0 : 2 });
const pct = (x: number, d = 1) => `${x >= 0 ? '' : '−'}${Math.abs(x * 100).toFixed(d)}%`;

// ---------- The six readings ----------

type Reading = { score: number | null; why: string; note?: string };

function movingAverages(closes: number[]): Reading {
  const close = closes[closes.length - 1];
  const s50 = sma(closes, 50);
  const s100 = sma(closes, 100);
  const s200 = sma(closes, 200);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  const s50Before = closes.length >= 60 ? mean(closes.slice(-60, -10)) : null;
  const checks: [boolean | null, string][] = [
    [s50 == null ? null : close > s50, '50'],
    [s100 == null ? null : close > s100, '100'],
    [s200 == null ? null : close > s200, '200'],
  ];
  const have = checks.filter(([ok]) => ok != null) as [boolean, string][];
  const above = have.filter(([ok]) => ok).map(([, n]) => n);
  const below = have.filter(([ok]) => !ok).map(([, n]) => n);
  const cross = e50 != null && e200 != null ? e50 > e200 : s50 != null && s200 != null ? s50 > s200 : null;
  const rising = s50 != null && s50Before != null ? s50 > s50Before : null;
  const points = [...have.map(([ok]) => ok), cross, rising].filter((x) => x != null) as boolean[];
  if (!points.length) return { score: null, why: 'Not enough history for the moving averages.' };
  let score = (points.filter(Boolean).length / points.length) * 10;
  const stretch = s200 ? close / s200 - 1 : 0;
  if (stretch > 0.35) score -= 1.5;
  const parts: string[] = [];
  if (above.length) parts.push(`Above its ${above.join(', ')}-day average${above.length > 1 ? 's' : ''}`);
  if (below.length) parts.push(`${above.length ? 'below' : 'Below'} its ${below.join(', ')}-day`);
  let why = `${parts.join('; ')}.`;
  if (cross != null) why += cross ? ' 50-day EMA above the 200-day (golden-cross alignment).' : ' 50-day EMA below the 200-day (death-cross alignment).';
  if (rising != null) why += rising ? ' The 50-day average is rising.' : ' The 50-day average is falling.';
  if (stretch > 0.35) why += ` Stretched ${pct(stretch, 0)} above the 200-day, which often cools off.`;
  const levels = [s50 && `SMA 50 ${fmt(s50)}`, s100 && `100 ${fmt(s100)}`, s200 && `200 ${fmt(s200)}`, e50 && `EMA 50 ${fmt(e50)}`, e200 && `EMA 200 ${fmt(e200)}`].filter(Boolean);
  if (levels.length) why += ` (${levels.join(' · ')}).`;
  const note = above.length === have.length && have.length >= 2 ? `Above ${above.join('/')} DMA` : below.length === have.length ? `Below ${below.join('/')} DMA` : undefined;
  return { score: Math.max(0, Math.min(10, score)), why, note };
}

function rsiReading(closes: number[]): Reading {
  const r = rsi(closes, 14);
  if (r == null) return { score: null, why: 'Not enough history for RSI.' };
  const score = curve(r, [[20, 2], [30, 3.5], [40, 5], [50, 7], [58, 9.5], [65, 9], [70, 7], [78, 4], [85, 2]]);
  const zone =
    r >= 70 ? 'overbought: buyers may be stretched, a pause or pullback is common' :
    r >= 55 ? 'strong momentum without being overbought' :
    r >= 45 ? 'neutral momentum' :
    r > 30 ? 'weak momentum' : 'oversold: sellers may be exhausted, but the trend is down';
  return { score, why: `RSI ${r.toFixed(0)}, ${zone}. Above 70 counts as overbought, below 30 as oversold.`, note: `RSI ${r.toFixed(0)}` };
}

function bollingerReading(closes: number[]): Reading {
  const b = bollinger(closes, 20, 2);
  if (!b) return { score: null, why: 'Not enough history for Bollinger bands.' };
  const score = curve(b.pctB, [[-0.2, 2], [0, 3.5], [0.2, 5], [0.5, 7], [0.8, 9], [1, 7], [1.2, 4]]);
  const widths: number[] = [];
  for (let i = Math.max(20, closes.length - 120); i <= closes.length; i++) widths.push(bollinger(closes.slice(0, i), 20, 2)?.width ?? 0);
  const squeeze = widths.length >= 40 && rankOfLast(widths) <= 0.15;
  const where =
    b.pctB > 1 ? 'above the upper band: a strong push, but stretched' :
    b.pctB >= 0.8 ? 'riding the upper band: buyers in control' :
    b.pctB >= 0.5 ? 'in the upper half of the bands' :
    b.pctB >= 0.2 ? 'in the lower half of the bands' :
    b.pctB >= 0 ? 'near the lower band' : 'below the lower band: heavy selling';
  const why = `Price is ${where} (%B ${b.pctB.toFixed(2)}; bands ${fmt(b.lower)}–${fmt(b.upper)}).${squeeze ? ' The bands are the narrowest in six months, a squeeze that often comes before a big move.' : ''}`;
  return { score, why, note: squeeze ? 'Bollinger squeeze' : undefined };
}

function volumeReading(bars: Bar[]): Reading {
  const withVol = bars.filter((b) => (b.volume ?? 0) > 0);
  if (withVol.length < 40) return { score: null, why: 'No volume figures.' };
  const recent = bars.slice(-20);
  const avgVol = mean(bars.slice(-50).map((b) => b.volume ?? 0)) || 1;
  const o = obv(bars);
  const obvSlope = linreg(o.slice(-20)).slope / avgVol;
  const obvSlope50 = linreg(o.slice(-50)).slope / avgVol;
  const priceUp = recent[recent.length - 1].close >= recent[0].close;
  let up = 0;
  let down = 0;
  recent.forEach((b, i) => {
    const prev = i ? recent[i - 1].close : bars[bars.length - 21]?.close ?? b.close;
    if (b.close > prev) up += b.volume ?? 0;
    else if (b.close < prev) down += b.volume ?? 0;
  });
  const ratio = (up + 1) / (down + 1);
  const volRatio = mean(bars.slice(-10).map((b) => b.volume ?? 0)) / avgVol;
  const score =
    0.4 * scale(obvSlope, -0.25, 0.25) +
    0.4 * scale(Math.log2(ratio), -1, 1) +
    0.2 * (priceUp ? scale(volRatio, 0.7, 1.5) : scale(volRatio, 1.5, 0.7));
  const obvWord = obvSlope > 0.05 ? 'rising' : obvSlope < -0.05 ? 'falling' : 'flat';
  const obvLong = obvSlope50 > 0.05 ? 'rising' : obvSlope50 < -0.05 ? 'falling' : 'flat';
  const confirm =
    obvWord === 'rising' && priceUp ? 'volume confirms the rise (accumulation)' :
    obvWord === 'falling' && !priceUp ? 'volume confirms the fall (distribution)' :
    obvWord === 'rising' ? 'buying volume is building while the price dips, a bullish divergence' :
    obvWord === 'falling' ? 'the price rose on thinning buying, a bearish divergence' : 'no clear volume signal';
  const why = `OBV is ${obvWord} over 20 days (${obvLong} over 50): ${confirm}. Volume on up days was ${ratio.toFixed(1)}× that on down days; the last 10 days traded ${volRatio.toFixed(1)}× the 50-day average.`;
  return { score, why, note: obvWord === 'rising' ? 'OBV rising' : obvWord === 'falling' ? 'OBV falling' : undefined };
}

function levelsReading(bars: Bar[]): Reading {
  if (bars.length < 40) return { score: null, why: 'Not enough history for support and resistance.' };
  const close = bars[bars.length - 1].close;
  const window = bars.slice(-130);
  const prior = bars.slice(-61, -1);
  const prevHigh = Math.max(...prior.map(highOf));
  const prevLow = Math.min(...prior.map((b) => b.low));
  if (close > prevHigh) {
    return { score: 9, why: `Broke out above its 3-month high of ${fmt(prevHigh)}: no overhead resistance from recent trading.`, note: 'Breakout' };
  }
  if (close < prevLow) {
    return { score: 1, why: `Broke below its 3-month low of ${fmt(prevLow)}: the last support gave way.`, note: 'Broke support' };
  }
  const { highs, lows } = pivots(window, 3);
  const support = Math.max(...lows.filter((l) => l < close), Math.min(...window.map((b) => b.low)));
  const above = highs.filter((x) => x > close * 1.005);
  const resistance = above.length ? Math.min(...above) : null;
  const downside = Math.max((close - support) / close, 0.005);
  const upside = resistance == null ? 0.15 : (resistance - close) / close;
  const rr = upside / downside;
  const score = scale(rr, 0.5, 3);
  const res = resistance == null ? 'no swing high above it in six months' : `resistance at ${fmt(resistance)} (${pct(upside)} up)`;
  const why = `Support at ${fmt(support)} (${pct(downside)} below), ${res}. Room to run is ${rr.toFixed(1)}× the risk to support.`;
  return { score, why, note: downside <= 0.03 ? 'Near support' : undefined };
}

function trendReading(closes: number[]): Reading {
  const n = Math.min(60, closes.length);
  if (n < 30) return { score: null, why: 'Not enough history for a trendline.' };
  const logs = closes.slice(-n).map(Math.log);
  const { slope, intercept, r2 } = linreg(logs);
  const yearly = Math.exp(slope * 250) - 1;
  const line = Math.exp(intercept + slope * (n - 1));
  const off = closes[closes.length - 1] / line - 1;
  const score = scale(yearly * 100, -40, 60) * r2 + 5 * (1 - r2);
  const dir = yearly > 0.05 ? 'rising' : yearly < -0.05 ? 'falling' : 'flat';
  const clean = r2 >= 0.7 ? 'a clean trend' : r2 >= 0.4 ? 'a loose trend' : 'mostly sideways chop';
  const why = `The ${n}-day trendline is ${dir}, at ${pct(yearly, 0)} a year (R² ${r2.toFixed(2)}, ${clean}); the price is ${pct(Math.abs(off))} ${off >= 0 ? 'above' : 'below'} the line.`;
  return { score, why, note: dir === 'rising' && r2 >= 0.5 ? 'Uptrend' : dir === 'falling' && r2 >= 0.5 ? 'Downtrend' : undefined };
}

/** The technical score, from daily bars in date order; null with under MIN_SESSIONS sessions of usable history. */
export function techScore(all: Bar[]): Score | null {
  const bars = sinceLastBreak(all);
  if (bars.length < MIN_SESSIONS) return null;
  const closes = bars.map((b) => b.close);
  const readings: Record<TechKey, Reading> = {
    ma: movingAverages(closes),
    volume: volumeReading(bars),
    rsi: rsiReading(closes),
    levels: levelsReading(bars),
    trend: trendReading(closes),
    bollinger: bollingerReading(closes),
  };
  const pillars: Pillar[] = TECH_PILLARS.map((p) => {
    const r = readings[p.key];
    return { ...p, score: r.score == null ? null : Math.round(r.score * 10) / 10, why: r.why };
  });
  const have = pillars.filter((p) => p.score != null);
  const w = have.reduce((n, p) => n + p.weight, 0);
  const total = w ? Math.round((have.reduce((n, p) => n + (p.score as number) * p.weight, 0) / w) * 10) / 10 : 0;
  const notes = TECH_PILLARS.map((p) => readings[p.key].note).filter((x): x is string => !!x);
  return { total, band: techBand(total), pillars, notes };
}

/** 7+ bullish, 5.5+ positive, 4+ neutral, below 4 bearish. */
export function techBand(total: number): Score['band'] {
  return total >= 7 ? 'strong' : total >= 5.5 ? 'good' : total >= 4 ? 'fair' : 'weak';
}
