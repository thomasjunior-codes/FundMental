import { SECTOR_INDICES } from '../data/panel.ts';
import type { Overlay } from '../types.ts';
import { mean, round, std } from '../util.ts';
import { eventDef, EVENTS, HORIZON, type EventRecord } from './events.ts';

export interface SectorReaction {
  symbol: string;
  label: string;
  /** Average 20-day return beyond the Nifty's after this event. */
  excess: number;
  n: number;
  /** The excess after shrinking and the significance gate: what the fund may act on. */
  effect: number;
}

/** What the market did after one kind of event, from the occurrences whose 20-day outcome is known. */
export interface TypeStat {
  type: string;
  label: string;
  meaning: string;
  n: number;
  mean1: number | null;
  mean5: number | null;
  mean20: number | null;
  /** 20-day Nifty return beyond the market's ordinary drift over the same history. */
  excess20: number | null;
  /** Share of occurrences followed by a positive 20 days. */
  hit20: number | null;
  t20: number | null;
  /** The expected 20-day excess the fund may act on: shrunk for small samples and zero if not significant. */
  effect: number;
  usable: boolean;
  /** Latest occurrence, even if its outcome isn't known yet. */
  last: string | null;
  sectors: SectorReaction[];
}

/** Pull towards zero for a mean from `n` samples: n/(n+K). With 10 samples the mean counts for half. */
const SHRINK_K = 10;
const finite = (xs: number[]) => xs.filter(Number.isFinite);

/**
 * Takes a mean `m` of `xs` and returns what to act on: shrunk by sample size, and scaled down towards zero unless
 * the mean is clearly different from nothing (a t-statistic of 2 or more earns the full amount).
 */
export function trustedEffect(xs: number[], base: number): { n: number; excess: number; t: number | null; effect: number } {
  const v = finite(xs);
  const n = v.length;
  if (n < 2) return { n, excess: n ? v[0] - base : 0, t: null, effect: 0 };
  const excess = mean(v) - base;
  const sd = std(v);
  const t = sd > 0 ? excess / (sd / Math.sqrt(n)) : null;
  return { n, excess, t, effect: excess * (n / (n + SHRINK_K)) * Math.min(1, Math.abs(t ?? 0) / 2) };
}

/**
 * The playbook as of day `t`: for each event type, what followed it in the records whose 20 days were fully known
 * by `t` (so nothing from the future leaks in). `baseline20` is the market's ordinary 20-day return over the same
 * history, which an event's aftermath is measured against.
 */
export function playbookAt(records: EventRecord[], t: number, baseline20: number, minSamples: number): TypeStat[] {
  return EVENTS.map((def) => {
    const mine = records.filter((r) => r.type === def.type);
    const known = mine.filter((r) => r.t + HORIZON <= t && Number.isFinite(r.fwd20));
    const f20 = known.map((r) => r.fwd20);
    const stat = trustedEffect(f20, baseline20);
    const avg = (xs: number[]) => (finite(xs).length ? mean(finite(xs)) : null);
    const sectors: SectorReaction[] = [];
    for (const s of SECTOR_INDICES) {
      const xs = known.map((r) => r.sector[s.symbol]).filter(Number.isFinite);
      if (xs.length < 3) continue;
      const e = trustedEffect(xs, 0);
      sectors.push({ symbol: s.symbol, label: s.label, excess: e.excess, n: e.n, effect: e.n >= minSamples ? e.effect : 0 });
    }
    const last = [...mine].reverse().find((r) => r.t <= t);
    const usable = stat.n >= minSamples;
    return {
      type: def.type,
      label: def.label,
      meaning: def.meaning,
      n: stat.n,
      mean1: avg(known.map((r) => r.fwd1)),
      mean5: avg(known.map((r) => r.fwd5)),
      mean20: avg(f20),
      excess20: stat.n ? stat.excess : null,
      hit20: stat.n ? finite(f20).filter((x) => x > 0).length / finite(f20).length : null,
      t20: stat.t,
      effect: usable ? stat.effect : 0,
      usable,
      last: last?.date ?? null,
      sectors: sectors.sort((a, b) => Math.abs(b.excess) - Math.abs(a.excess)),
    };
  });
}

/** An event seen up to this many trading days ago still counts, fading linearly. */
export const ACTIVE_DAYS = 5;

/** The event types in force at day `t`, each with a weight from 1 (today) down towards 0. */
export function activeAt(records: EventRecord[], t: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of records) {
    const age = t - r.t;
    if (age >= 0 && age < ACTIVE_DAYS) out.set(r.type, Math.max(out.get(r.type) ?? 0, 1 - age / ACTIVE_DAYS));
  }
  return out;
}

const pct = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x * 100).toFixed(1)}%`;

/**
 * Turns what past events did into today's ask of the strategy: a push on equity exposure (2 points for each percent of
 * expected 20-day excess return, within a cap) and a nudge to the sectors that reacted most.
 */
export function overlayFromPlaybook(
  stats: TypeStat[],
  active: Map<string, number>,
  limits: { maxPts: number; maxSectorTilt: number },
): Pick<Overlay, 'exposurePts' | 'sectorTilt' | 'notes'> & { used: { type: string; weight: number; effect: number }[] } {
  const notes: string[] = [];
  const used: { type: string; weight: number; effect: number }[] = [];
  let ret = 0;
  const bySector = new Map<string, number>();
  for (const [type, w] of active) {
    const s = stats.find((x) => x.type === type);
    if (!s) continue;
    const def = eventDef(type);
    if (!s.usable || (!s.effect && !s.sectors.some((x) => x.effect))) {
      notes.push(`${def?.label ?? type} is in force, but only ${s.n} past cases: too few to act on yet`);
      continue;
    }
    ret += w * s.effect;
    used.push({ type, weight: w, effect: s.effect });
    for (const r of s.sectors) bySector.set(r.symbol, (bySector.get(r.symbol) ?? 0) + w * r.effect);
    notes.push(`${def?.label ?? type} is in force: across ${s.n} past cases the Nifty beat its normal 20-day return by ${pct(s.excess20 ?? 0)}${Math.abs(s.effect) < Math.abs(s.excess20 ?? 0) ? `, trusted as ${pct(s.effect)}` : ''}`);
  }
  const exposurePts = Math.max(-limits.maxPts, Math.min(limits.maxPts, round(ret * 100 * 2, 1)));
  const sectorTilt: Record<string, number> = {};
  for (const idx of SECTOR_INDICES) {
    const e = bySector.get(idx.symbol);
    if (!e) continue;
    const tilt = Math.max(-limits.maxSectorTilt, Math.min(limits.maxSectorTilt, e * 100 * 0.15));
    for (const sector of idx.sectors) sectorTilt[sector] = round((sectorTilt[sector] ?? 0) + tilt, 3);
  }
  return { exposurePts, sectorTilt, notes, used };
}
