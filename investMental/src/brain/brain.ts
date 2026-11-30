import type { Overlay, Panel } from '../types.ts';
import { emptyOverlay } from '../types.ts';
import { mean, round } from '../util.ts';
import type { Config } from '../fund/config.ts';
import { NEWS_ONLY } from './classify.ts';
import { detectEvents, eventDef, forward, recordEvents, type Calendar, type EventRecord, HORIZON } from './events.ts';
import { buildFeatures, predict, skillAt, walkForward, type FeatureMatrix, type Prediction, type Skill, type SkillTest } from './forecast.ts';
import { activeAt, overlayFromPlaybook, playbookAt, type TypeStat } from './playbook.ts';

/** What today's news and company filings add to the price-based learning. Empty in a backtest, which has no news. */
export interface LiveInputs {
  /** Event types the news reports today, each 0 to 1 by how strongly. They are read with the same playbook. */
  newsActive: Map<string, number>;
  avoid: Record<string, string>;
  bonus: Overlay['bonus'];
  notes: string[];
}

export interface ForecastView {
  prediction: Prediction;
  skill: Skill;
  /** Points of equity exposure it adds today (0 unless it has proven itself). */
  pts: number;
}

export interface BrainView {
  asOf: string;
  baseline20: number;
  playbook: TypeStat[];
  /** Events in force today, from prices and calendar and from the news. */
  active: { type: string; label: string; weight: number; from: 'prices' | 'news' | 'both' }[];
  forecast: ForecastView | null;
  overlay: Overlay;
  /** Points of equity exposure each learned layer adds today. */
  parts: { playbook: number; forecast: number };
}

export interface Brain {
  records: EventRecord[];
  tests: SkillTest[];
  features: FeatureMatrix;
  overlayAt: (t: number, live?: LiveInputs) => Overlay;
  view: (t: number, live?: LiveInputs) => BrainView;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
/** The forecast is refreshed this often (trading days): it moves slowly, and it keeps the backtest quick. */
const FORECAST_EVERY = 5;

/** Finds the events in the panel's history, learns what followed them, and prepares the forecaster. */
export function buildBrain(panel: Panel, cal: Calendar, cfg: Config): Brain {
  const hits = detectEvents(panel, cal);
  const records = recordEvents(panel, hits);
  const features = buildFeatures(panel);
  const tests = walkForward(features, panel.dates);

  // The market's ordinary 20-day return up to each day, using only outcomes known by then.
  const f20 = panel.macro.nifty.map((_, t) => forward(panel.macro.nifty, t, HORIZON));
  const cum: number[] = [];
  const cnt: number[] = [];
  f20.forEach((x, i) => {
    cum[i] = (cum[i - 1] ?? 0) + (Number.isFinite(x) ? x : 0);
    cnt[i] = (cnt[i - 1] ?? 0) + (Number.isFinite(x) ? 1 : 0);
  });
  const baseline = (t: number) => {
    const k = Math.max(0, t - HORIZON);
    return cnt[k] ? cum[k] / cnt[k] : 0;
  };

  const cache = new Map<number, { prediction: Prediction | null; skill: Skill }>();
  const forecastAt = (t: number) => {
    const at = t - (t % FORECAST_EVERY);
    let c = cache.get(at);
    if (!c) {
      c = { prediction: predict(features, panel.dates, at), skill: skillAt(tests, at) };
      cache.set(at, c);
    }
    return c;
  };

  const build = (t: number, live?: LiveInputs) => {
    const stats = playbookAt(records, t, baseline(t), cfg.minEventSamples);
    const fromPrices = activeAt(records, t);
    const active = new Map(fromPrices);
    for (const [type, w] of live?.newsActive ?? []) active.set(type, Math.max(active.get(type) ?? 0, w));
    const pb = overlayFromPlaybook(stats, active, { maxPts: cfg.maxPlaybookPts, maxSectorTilt: cfg.maxSectorTilt });
    const { prediction, skill } = forecastAt(t);
    const pts = prediction && skill.trust > 0 ? round(skill.trust * clamp((prediction.pUp21 - prediction.baseUp21) * 100 * 0.6, -cfg.maxForecastPts, cfg.maxForecastPts), 1) : 0;
    const notes = [...pb.notes, ...(live?.notes ?? [])];
    if (prediction) {
      notes.push(
        skill.trust > 0
          ? `Forecast: ${Math.round(prediction.pUp21 * 100)}% of look-alike days were followed by a rising month (usual ${Math.round(prediction.baseUp21 * 100)}%); it has shown skill on unseen days, so it moves exposure by ${pts} points`
          : `Forecast: ${Math.round(prediction.pUp21 * 100)}% of look-alike days were followed by a rising month (usual ${Math.round(prediction.baseUp21 * 100)}%); it has not yet shown skill on unseen days, so it does not move the fund`,
      );
    }
    const overlay: Overlay = { exposurePts: round(pb.exposurePts + pts, 1), sectorTilt: pb.sectorTilt, avoid: live?.avoid ?? {}, bonus: live?.bonus ?? {}, notes };
    return { stats, active, fromPrices, prediction, skill, pts, pbPts: pb.exposurePts, overlay };
  };

  return {
    records,
    tests,
    features,
    overlayAt: (t, live) => (t < 1 ? emptyOverlay() : build(t, live).overlay),
    view: (t, live) => {
      const b = build(t, live);
      const news = live?.newsActive ?? new Map<string, number>();
      return {
        asOf: panel.dates[t],
        baseline20: baseline(t),
        playbook: b.stats,
        active: [...b.active].map(([type, weight]) => ({ type, label: eventDef(type)?.label ?? NEWS_ONLY.find((n) => n.type === type)?.label ?? type, weight: round(weight, 2), from: (b.fromPrices.has(type) && news.has(type) ? 'both' : news.has(type) ? 'news' : 'prices') as 'prices' | 'news' | 'both' })),
        forecast: b.prediction ? { prediction: b.prediction, skill: b.skill, pts: b.pts } : null,
        overlay: b.overlay,
        parts: { playbook: b.pbPts, forecast: b.pts },
      };
    },
  };
}

/** Mean of the finite values, for logs. */
export const avg = (xs: number[]) => mean(xs.filter(Number.isFinite));
