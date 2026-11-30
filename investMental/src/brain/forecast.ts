import type { Panel } from '../types.ts';
import { corr, mean, ranks, round, std } from '../util.ts';
import { change, diff, rollingMean } from '../signals/indicators.ts';

/**
 * The macro forecaster. It does not know the future. For any day it finds the past days whose macro backdrop looked
 * most alike (the Nifty's trend, fear, the rupee, oil, US yields, the dollar, Wall Street), and reports what the
 * Nifty did over the next month and quarter after those days. How much to trust that is not assumed: the same
 * method is tested on every past day using only what was known then, and the fund acts on the forecast only to
 * the extent that test shows real skill.
 */

export const FEATURES: { key: string; label: string }[] = [
  { key: 'trend', label: 'Nifty vs its 200-day average' },
  { key: 'mom63', label: 'Nifty, 3-month return' },
  { key: 'vix', label: 'India VIX (log)' },
  { key: 'vix20', label: 'India VIX, 20-day change' },
  { key: 'fx21', label: 'Rupee, 1-month' },
  { key: 'oil21', label: 'Brent crude, 1-month' },
  { key: 'us21', label: 'US 10-year yield, 1-month' },
  { key: 'dxy21', label: 'Dollar index, 1-month' },
  { key: 'spx', label: 'S&P 500 vs its 200-day average' },
];

export interface FeatureMatrix {
  rows: (number[] | null)[];
  /** The Nifty's next 21-day and 63-day returns from each day; NaN where not yet known. */
  y21: number[];
  y63: number[];
}

const fwd = (xs: number[], k: number) => xs.map((x, t) => (t + k < xs.length ? xs[t + k] / x - 1 : NaN));

export function buildFeatures(panel: Panel): FeatureMatrix {
  const m = panel.macro;
  const niftyAvg = rollingMean(m.nifty, 200);
  const spxAvg = rollingMean(m.spx, 200);
  const cols = [
    m.nifty.map((x, t) => x / niftyAvg[t] - 1),
    change(m.nifty, 63),
    m.vix.map((x) => Math.log(x)),
    change(m.vix, 20),
    change(m.usdinr, 21),
    change(m.brent, 21),
    diff(m.us10y, 21),
    change(m.dxy, 21),
    m.spx.map((x, t) => x / spxAvg[t] - 1),
  ];
  const rows = m.nifty.map((_, t) => {
    const r = cols.map((c) => c[t]);
    return r.every(Number.isFinite) ? r : null;
  });
  return { rows, y21: fwd(m.nifty, 21), y63: fwd(m.nifty, 63) };
}

export interface Analog {
  date: string;
  /** Distance in standard deviations across all the features: smaller is more alike. */
  distance: number;
  fwd21: number;
  fwd63: number;
}

export interface Prediction {
  t: number;
  /** How many look-alike days it used. */
  k: number;
  mean21: number;
  pUp21: number;
  mean63: number;
  pUp63: number;
  /** The ordinary rate over all the days it could learn from, for comparison. */
  baseMean21: number;
  baseUp21: number;
  analogs: Analog[];
  /** Today's features in standard deviations from their usual level. */
  z: number[];
}

const TRAIN_LAG = 63;
export const MIN_TRAIN = 500;

/** Prediction for day `t` from look-alike days that were at least 63 days old (so their outcomes were known). */
export function predict(fm: FeatureMatrix, dates: string[], t: number, k = 40, spacing = 10): Prediction | null {
  const now = fm.rows[t];
  if (!now) return null;
  const train: number[] = [];
  for (let s = 0; s + TRAIN_LAG <= t; s++) if (fm.rows[s] && Number.isFinite(fm.y63[s])) train.push(s);
  if (train.length < MIN_TRAIN) return null;
  const nf = now.length;
  const mu = Array.from({ length: nf }, (_, j) => mean(train.map((s) => (fm.rows[s] as number[])[j])));
  const sd = Array.from({ length: nf }, (_, j) => std(train.map((s) => (fm.rows[s] as number[])[j])) || 1);
  const z = now.map((x, j) => (x - mu[j]) / sd[j]);
  const dist = train.map((s) => {
    let d = 0;
    for (let j = 0; j < nf; j++) d += (((fm.rows[s] as number[])[j] - mu[j]) / sd[j] - z[j]) ** 2;
    return [Math.sqrt(d), s] as const;
  });
  dist.sort((a, b) => a[0] - b[0]);
  // Take the nearest days, but at most one per `spacing` days, so a single episode isn't counted many times.
  const picked: (readonly [number, number])[] = [];
  for (const c of dist) {
    if (picked.length >= k) break;
    if (picked.every((p) => Math.abs(p[1] - c[1]) >= spacing)) picked.push(c);
  }
  const y21 = picked.map(([, s]) => fm.y21[s]);
  const y63 = picked.map(([, s]) => fm.y63[s]);
  const all21 = train.map((s) => fm.y21[s]).filter(Number.isFinite);
  return {
    t,
    k: picked.length,
    mean21: mean(y21),
    pUp21: y21.filter((x) => x > 0).length / y21.length,
    mean63: mean(y63),
    pUp63: y63.filter((x) => x > 0).length / y63.length,
    baseMean21: mean(all21),
    baseUp21: all21.filter((x) => x > 0).length / all21.length,
    analogs: picked.slice(0, 8).map(([d, s]) => ({ date: dates[s], distance: round(d, 2), fwd21: round(fm.y21[s], 4), fwd63: round(fm.y63[s], 4) })),
    z: z.map((x) => round(x, 2)),
  };
}

export interface SkillTest {
  /** Day the forecast was made, and what it said and what happened next. */
  t: number;
  predicted21: number;
  edge: number;
  realized21: number;
}

/** The forecast made on every `step`th day from `first`, each using only what was known on that day. */
export function walkForward(fm: FeatureMatrix, dates: string[], first = 756, step = 5): SkillTest[] {
  const out: SkillTest[] = [];
  for (let t = first; t < dates.length - 21; t += step) {
    const p = predict(fm, dates, t);
    if (p && Number.isFinite(fm.y21[t])) out.push({ t, predicted21: p.mean21, edge: p.pUp21 - p.baseUp21, realized21: fm.y21[t] });
  }
  return out;
}

export interface Skill {
  n: number;
  /** Rank correlation between predicted and realised 21-day returns. */
  ic: number | null;
  /** It, in standard errors, allowing for the tests overlapping by about four to one. */
  z: number | null;
  /** How often its up-or-down call (against the usual rate) was right, and how often always saying "up" was. */
  hit: number | null;
  baseHit: number | null;
  /** Average realised return in each quarter of the forecasts, from lowest forecast to highest. */
  quartiles: number[];
  /** Whether the fund may act on the forecast, and how much (0 to 1). */
  trust: number;
}

/** How well the forecast had done by day `t`, using only tests whose 21 days were over by then. */
export function skillAt(tests: SkillTest[], t: number): Skill {
  const known = tests.filter((x) => x.t + 21 <= t);
  const n = known.length;
  if (n < 30) return { n, ic: null, z: null, hit: null, baseHit: null, quartiles: [], trust: 0 };
  const pred = known.map((x) => x.predicted21);
  const real = known.map((x) => x.realized21);
  const ic = corr(ranks(pred), ranks(real));
  const z = ic * Math.sqrt(n / 4);
  const hit = known.filter((x) => (x.edge > 0) === (x.realized21 > 0)).length / n;
  const baseHit = known.filter((x) => x.realized21 > 0).length / n;
  const order = known.map((x, i) => [x.predicted21, i] as const).sort((a, b) => a[0] - b[0]);
  const q = Math.floor(n / 4);
  const quartiles = [0, 1, 2, 3].map((k) => mean(order.slice(k * q, k === 3 ? n : (k + 1) * q).map(([, i]) => real[i])));
  const trust = Number.isFinite(ic) && ic >= 0.05 && z >= 1.5 ? Math.min(1, ic / 0.15) : 0;
  return { n, ic: round(ic, 3), z: round(z, 2), hit: round(hit, 3), baseHit: round(baseHit, 3), quartiles: quartiles.map((x) => round(x, 4)), trust: round(trust, 2) };
}
