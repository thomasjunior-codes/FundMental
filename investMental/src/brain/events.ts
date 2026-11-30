import type { Panel } from '../types.ts';
import { lastIndexAtOrBefore } from '../util.ts';
import { SECTOR_INDICES } from '../data/panel.ts';
import { change, diff } from '../signals/indicators.ts';

export interface EventDef {
  type: string;
  label: string;
  /** What kind of event it is, in a line, for the page. */
  meaning: string;
  /** Trading days before the same event counts again: keeps the samples independent. 0 for dated events. */
  cooldown: number;
}

/**
 * The events the fund learns from. Most are defined by the market's own moves, so they can be found anywhere in
 * the price history; the rest are dated events (RBI decisions, Budgets, election results). Each is looked for with
 * only the data up to that day, and the same names are used to read today's news.
 */
export const EVENTS: EventDef[] = [
  { type: 'crude-spike', label: 'Crude oil spikes', meaning: 'Brent up 8% or more in 5 days', cooldown: 20 },
  { type: 'crude-slump', label: 'Crude oil slumps', meaning: 'Brent down 8% or more in 5 days', cooldown: 20 },
  { type: 'rupee-slide', label: 'Rupee slides', meaning: 'Dollar up 1.5% or more against the rupee in 10 days', cooldown: 20 },
  { type: 'rupee-rally', label: 'Rupee rallies', meaning: 'Dollar down 1.5% or more against the rupee in 10 days', cooldown: 20 },
  { type: 'vix-spike', label: 'Fear spikes', meaning: 'India VIX up 25% or more in 5 days, above 18', cooldown: 20 },
  { type: 'us-selloff', label: 'Wall Street sells off', meaning: 'S&P 500 down 4% or more in 5 days', cooldown: 20 },
  { type: 'us-rally', label: 'Wall Street rallies', meaning: 'S&P 500 up 4% or more in 5 days', cooldown: 20 },
  { type: 'us-yield-surge', label: 'US yields surge', meaning: 'US 10-year yield up 0.4 points or more in 20 days', cooldown: 20 },
  { type: 'us-yield-drop', label: 'US yields drop', meaning: 'US 10-year yield down 0.4 points or more in 20 days', cooldown: 20 },
  { type: 'dollar-surge', label: 'Dollar surges', meaning: 'Dollar index up 3% or more in 20 days', cooldown: 20 },
  { type: 'nifty-crash-day', label: 'Nifty falls over 2.5% in a day', meaning: 'A one-day shock', cooldown: 10 },
  { type: 'nifty-surge-day', label: 'Nifty jumps over 2.5% in a day', meaning: 'A one-day surge', cooldown: 10 },
  { type: 'rbi-hike', label: 'RBI raises the repo rate', meaning: 'A policy rate increase', cooldown: 0 },
  { type: 'rbi-cut', label: 'RBI cuts the repo rate', meaning: 'A policy rate cut', cooldown: 0 },
  { type: 'budget-day', label: 'Union Budget', meaning: 'Budget day', cooldown: 0 },
  { type: 'election-result', label: 'General election result', meaning: 'Counting day', cooldown: 0 },
];

export const eventDef = (type: string): EventDef | undefined => EVENTS.find((e) => e.type === type);

export interface Calendar {
  repo: { date: string; rate: number }[];
  budgets: string[];
  elections: string[];
}

export interface EventHit {
  type: string;
  /** Index of the trading day the event was seen at the close of. */
  t: number;
}

/** Index of the first trading day on or after `date`, or -1. */
function firstOnOrAfter(dates: string[], date: string): number {
  const k = lastIndexAtOrBefore(dates, date, true) + 1;
  return k < dates.length ? k : -1;
}

/** Every event in the panel's history, in date order. */
export function detectEvents(panel: Panel, cal: Calendar): EventHit[] {
  const { nifty, vix, usdinr, brent, spx, us10y, dxy } = panel.macro;
  const [brent5, fx10, vix5, spx5, us20, dxy20, nifty1] = [change(brent, 5), change(usdinr, 10), change(vix, 5), change(spx, 5), diff(us10y, 20), change(dxy, 20), change(nifty, 1)];
  const rules: Record<string, (t: number) => boolean> = {
    'crude-spike': (t) => brent5[t] >= 0.08,
    'crude-slump': (t) => brent5[t] <= -0.08,
    'rupee-slide': (t) => fx10[t] >= 0.015,
    'rupee-rally': (t) => fx10[t] <= -0.015,
    'vix-spike': (t) => vix5[t] >= 0.25 && vix[t] >= 18,
    'us-selloff': (t) => spx5[t] <= -0.04,
    'us-rally': (t) => spx5[t] >= 0.04,
    'us-yield-surge': (t) => us20[t] >= 0.4,
    'us-yield-drop': (t) => us20[t] <= -0.4,
    'dollar-surge': (t) => dxy20[t] >= 0.03,
    'nifty-crash-day': (t) => nifty1[t] <= -0.025,
    'nifty-surge-day': (t) => nifty1[t] >= 0.025,
  };
  const hits: EventHit[] = [];
  for (const def of EVENTS) {
    const rule = rules[def.type];
    if (!rule) continue;
    let next = 0;
    for (let t = 1; t < panel.dates.length; t++) {
      if (t >= next && rule(t)) {
        hits.push({ type: def.type, t });
        next = t + def.cooldown;
      }
    }
  }
  const dated = (type: string, dates: string[]) => {
    for (const d of dates) {
      const t = firstOnOrAfter(panel.dates, d);
      if (t >= 0) hits.push({ type, t });
    }
  };
  let prev = 0;
  const hikes: string[] = [];
  const cuts: string[] = [];
  for (const r of [...cal.repo].sort((a, b) => a.date.localeCompare(b.date))) {
    if (prev) (r.rate > prev ? hikes : cuts).push(r.date);
    prev = r.rate;
  }
  dated('rbi-hike', hikes);
  dated('rbi-cut', cuts);
  dated('budget-day', cal.budgets);
  dated('election-result', cal.elections);
  return hits.sort((a, b) => a.t - b.t || a.type.localeCompare(b.type));
}

export interface EventRecord extends EventHit {
  date: string;
  /** The Nifty's return over the next 1, 5 and 20 trading days, from the close of the event day. NaN until known. */
  fwd1: number;
  fwd5: number;
  fwd20: number;
  /** Each sector index's 20-day return beyond the Nifty's, by Yahoo symbol. */
  sector: Record<string, number>;
}

export const HORIZON = 20;

/** The forward return of a series from `t` over `k` days, NaN if not yet known. */
export const forward = (xs: number[], t: number, k: number): number => (t + k < xs.length && xs[t] > 0 && Number.isFinite(xs[t + k]) ? xs[t + k] / xs[t] - 1 : NaN);

/** What the Nifty and each sector did after each event. */
export function recordEvents(panel: Panel, hits: EventHit[]): EventRecord[] {
  return hits.map((h) => {
    const f20 = forward(panel.macro.nifty, h.t, HORIZON);
    const sector: Record<string, number> = {};
    for (const s of SECTOR_INDICES) {
      const x = panel.sectorIdx[s.symbol];
      const r = x ? forward(x, h.t, HORIZON) : NaN;
      if (Number.isFinite(r) && Number.isFinite(f20)) sector[s.symbol] = r - f20;
    }
    return { ...h, date: panel.dates[h.t], fwd1: forward(panel.macro.nifty, h.t, 1), fwd5: forward(panel.macro.nifty, h.t, 5), fwd20: f20, sector };
  });
}
