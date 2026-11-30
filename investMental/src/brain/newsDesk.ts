import type { FeedItem } from '../data/rss.ts';
import { corr, mean, round } from '../util.ts';
import { classify, NEWS_ONLY, NEWS_TRIGGERS, type Classified, type StockIndex } from './classify.ts';
import { eventDef } from './events.ts';
import { trustedEffect } from './playbook.ts';

export type RawItem = FeedItem & { official?: boolean };

/** One story, as several publishers ran it. */
export interface Story extends Classified {
  /** Publishers that ran it. */
  sources: string[];
  /** How many separate headlines told it. */
  copies: number;
  official: boolean;
}

const STOP = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'to', 'for', 'and', 'as', 'at', 'by', 'is', 'are', 'its', 'with', 'from', 'after', 'amid', 'over', 'says', 'said', 'new', 'what', 'why', 'how', 'will', 'may', 'live', 'updates', 'today']);
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9% ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
const jaccard = (a: Set<string>, b: Set<string>) => {
  let i = 0;
  for (const w of a) if (b.has(w)) i++;
  return a.size + b.size - i ? i / (a.size + b.size - i) : 0;
};

/** Headlines about the same story, grouped: similar wording counts as the same story. */
export function groupStories(items: RawItem[], stocks: StockIndex): Story[] {
  const sorted = [...items].sort((a, b) => b.published.localeCompare(a.published));
  const stories: (Story & { tokens: Set<string> })[] = [];
  for (const it of sorted) {
    const tokens = words(it.title);
    const same = stories.find((s) => jaccard(s.tokens, tokens) >= 0.55);
    const source = it.source || 'unknown';
    if (same) {
      same.copies++;
      if (!same.sources.includes(source)) same.sources.push(source);
      same.official ||= !!it.official;
      continue;
    }
    stories.push({ ...classify(it, stocks), sources: [source], copies: 1, official: !!it.official, tokens });
  }
  return stories.map(({ tokens: _tokens, ...s }) => s);
}

export interface ActiveEvent {
  type: string;
  label: string;
  /** 0 to 1: how widely the news carries it. */
  weight: number;
  stories: number;
  sources: number;
  example: string;
}

export interface DayNews {
  date: string;
  headlines: number;
  stories: number;
  /** Average lean of the market-wide stories, −1 to +1. */
  sentiment: number;
  events: { type: string; stories: number; sources: number; weight: number }[];
  top: { title: string; source: string; events: string[]; sentiment: number }[];
}

export interface Desk {
  stories: Story[];
  active: ActiveEvent[];
  /** Companies the fund must not hold today, with the headline that says why. */
  avoid: Record<string, string>;
  sentiment: number;
  day: Omit<DayNews, 'date'>;
}

const labelOf = (type: string) => eventDef(type)?.label ?? NEWS_ONLY.find((n) => n.type === type)?.label ?? type;
const importance = (s: Story) => s.sources.length * 2 + s.copies + (s.official ? 5 : 0) + s.events.length * 2 + (s.severe ? 3 : 0);

/**
 * Reads the day's headlines. An event counts as in force only if at least two separate stories from two publishers
 * report it (one official RBI or Fed notice is enough): a single headline can be wrong. A headline naming a company
 * with a serious phrase (fraud, insolvency, a SEBI ban, an auditor quitting) puts that stock on the avoid list.
 */
export function readNews(items: RawItem[], stocks: StockIndex, now: Date = new Date()): Desk {
  const stories = groupStories(items, stocks).sort((a, b) => importance(b) - importance(a));
  const byType = new Map<string, Story[]>();
  for (const s of stories) for (const e of s.events) byType.set(e, [...(byType.get(e) ?? []), s]);
  const active: ActiveEvent[] = [];
  for (const [type, list] of byType) {
    if (!NEWS_TRIGGERS.has(type)) continue;
    const sources = new Set(list.flatMap((s) => s.sources));
    const official = list.some((s) => s.official);
    if (!official && (list.length < 2 || sources.size < 2)) continue;
    active.push({ type, label: labelOf(type), weight: round(Math.min(1, official ? Math.max(0.75, list.length / 4) : list.length / 4), 2), stories: list.length, sources: sources.size, example: list[0].title });
  }
  active.sort((a, b) => b.weight - a.weight || b.stories - a.stories);

  const avoid: Record<string, string> = {};
  const recent = now.getTime() - 72 * 3_600_000;
  for (const s of stories) {
    if (!s.severe || (s.published && Date.parse(s.published) < recent)) continue;
    for (const sym of s.severeSymbols) avoid[sym] ??= `News: "${s.title}" (${s.sources[0]})`;
  }
  const marketStories = stories.filter((s) => s.market);
  const sent = marketStories.length ? mean(marketStories.map((s) => s.sentiment)) : 0;
  return {
    stories,
    active,
    avoid,
    sentiment: round(sent, 3),
    day: {
      headlines: items.length,
      stories: stories.length,
      sentiment: round(sent, 3),
      events: active.map((a) => ({ type: a.type, stories: a.stories, sources: a.sources, weight: a.weight })),
      top: stories.slice(0, 8).map((s) => ({ title: s.title, source: s.sources[0], events: s.events, sentiment: s.sentiment })),
    },
  };
}

// ---------- Learning from the news as days pass ----------

export interface LiveStat {
  type: string;
  label: string;
  /** Separate occasions seen so far (an event in force for several days counts once). */
  n: number;
  mean5: number | null;
  mean20: number | null;
  excess20: number | null;
  t20: number | null;
  /** Expected 20-day excess the fund may act on once n is large enough. */
  effect: number;
  usable: boolean;
  firstSeen: string;
}

/** An event reappearing within this many trading days of its last sighting is the same occasion. */
const SAME_OCCASION = 5;

/**
 * What the market did after each kind of news event, from the daily news log kept since the fund started. Each
 * event's first day in force starts an occasion; the Nifty's return over the next 5 and 20 trading days is measured
 * from that day's close as soon as those days exist. Nothing here is available at first: it fills in as time passes.
 */
export function liveStats(log: DayNews[], dates: string[], nifty: number[], baseline20: number, minSamples: number): LiveStat[] {
  const at = (date: string) => dates.findIndex((d) => d >= date);
  const types = [...new Set(log.flatMap((d) => d.events.filter((e) => e.weight >= 0.5).map((e) => e.type)))];
  const fwd = (t: number, k: number) => (t >= 0 && t + k < nifty.length && nifty[t] > 0 ? nifty[t + k] / nifty[t] - 1 : NaN);
  return types.map((type) => {
    const days = log.filter((d) => d.events.some((e) => e.type === type && e.weight >= 0.5)).map((d) => at(d.date)).filter((t) => t >= 0);
    const starts: number[] = [];
    for (const t of days) if (!starts.length || t - starts[starts.length - 1] > SAME_OCCASION) starts.push(t);
    const f5 = starts.map((t) => fwd(t, 5)).filter(Number.isFinite);
    const f20 = starts.map((t) => fwd(t, 20)).filter(Number.isFinite);
    const stat = trustedEffect(f20, baseline20);
    const usable = stat.n >= minSamples;
    return {
      type,
      label: labelOf(type),
      n: starts.length,
      mean5: f5.length ? mean(f5) : null,
      mean20: f20.length ? mean(f20) : null,
      excess20: f20.length ? stat.excess : null,
      t20: stat.t,
      effect: usable ? stat.effect : 0,
      usable,
      firstSeen: log.find((d) => d.events.some((e) => e.type === type))?.date ?? '',
    };
  });
}

export interface SentimentSkill {
  /** Days with both a sentiment and a known next-5-day Nifty return. */
  n: number;
  /** Correlation between a day's news sentiment and the Nifty's next 5 days; null until enough days. */
  corr: number | null;
}

/** Whether a day's news mood has told anything about the week after: reported, not used, until it proves itself. */
export function sentimentSkill(log: DayNews[], dates: string[], nifty: number[]): SentimentSkill {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const d of log) {
    const t = dates.findIndex((x) => x >= d.date);
    if (t >= 0 && t + 5 < nifty.length && d.headlines > 0) {
      xs.push(d.sentiment);
      ys.push(nifty[t + 5] / nifty[t] - 1);
    }
  }
  return { n: xs.length, corr: xs.length >= 30 ? round(corr(xs, ys), 3) : null };
}
