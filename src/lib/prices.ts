/** Price history maths, shared by the refresh script and the tests. */

/** One trading day: date as YYYY-MM-DD, that day's low and close (and high and open when known). */
export interface Bar {
  date: string;
  low: number;
  close: number;
  high?: number;
  open?: number;
  /** Units traded that day, when known. */
  volume?: number;
}

/** Average daily traded value (close × volume) over the last `days` sessions with volume; null with none. */
export function tradedValue(bars: Bar[], days = 20): number | null {
  const recent = bars.filter((b) => (b.volume ?? 0) > 0).slice(-days);
  return recent.length ? Math.round(recent.reduce((n, b) => n + b.close * (b.volume as number), 0) / recent.length) : null;
}

export interface PriceStats {
  /** First date of the usable history (after any unadjusted corporate action). */
  from: string;
  asOf: string;
  close: number;
  /** Lowest low over 52, 26 and 4 weeks; null when the usable history is shorter than that. */
  low52: number | null;
  low26: number | null;
  low4: number | null;
  sma200: number | null;
}

const DAY = 86_400_000;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A one-day move beyond these is a split, bonus, demerger or consolidation that the price
 * source hasn't adjusted for: NSE's circuit limits cap a real day's move at 20%.
 */
const BREAK_DOWN = 0.7;
const BREAK_UP = 1.43;

/** The bars after the last unadjusted corporate action, so old prices aren't compared with new ones. */
export function sinceLastBreak(bars: Bar[]): Bar[] {
  for (let i = bars.length - 1; i > 0; i--) {
    const r = bars[i].close / bars[i - 1].close;
    if (r < BREAK_DOWN || r > BREAK_UP) return bars.slice(i);
  }
  return bars;
}

/** The `n`-value moving average at each position from the `n`th on (so `n - 1` shorter than the input). */
export function rollingMean(values: number[], n: number): number[] {
  const out: number[] = [];
  let sum = 0;
  values.forEach((v, i) => {
    sum += v - (i >= n ? values[i - n] : 0);
    if (i >= n - 1) out.push(sum / n);
  });
  return out;
}

/** Holidays mean the first bar of a full window can start a few days in. */
const SLACK_DAYS = 10;

/** Lowest low over the `days` calendar days up to the last bar; null if the bars don't reach back that far. */
function lowOver(bars: Bar[], days: number): number | null {
  const end = Date.parse(bars[bars.length - 1].date);
  if (end - Date.parse(bars[0].date) < (days - SLACK_DAYS) * DAY) return null;
  const from = end - days * DAY;
  let low = Infinity;
  for (const b of bars) if (Date.parse(b.date) > from && b.low < low) low = b.low;
  return round2(low);
}

/**
 * Last close, 52/26/4-week lows (364, 182 and 28 calendar days) and the 200-session average close,
 * from history after the last unadjusted corporate action.
 * `bars` must be in date order; days with a missing low or close should already be dropped.
 */
export function priceStats(all: Bar[]): PriceStats | null {
  if (!all.length) return null;
  const bars = sinceLastBreak(all);
  const last = bars[bars.length - 1];
  const tail = bars.slice(-200);
  return {
    from: bars[0].date,
    asOf: last.date,
    close: round2(last.close),
    low52: lowOver(bars, 364),
    low26: lowOver(bars, 182),
    low4: lowOver(bars, 28),
    sma200: tail.length === 200 ? round2(tail.reduce((sum, b) => sum + b.close, 0) / 200) : null,
  };
}

export interface Dividend {
  date: string;
  amount: number;
}

/**
 * Daily bars from a Yahoo chart reply (`/v8/finance/chart/<symbol>?interval=1d`), oldest first and one per date,
 * and the dividends in that span. Days missing a low or close are dropped. Empty for an empty or odd reply.
 */
export function parseChart(json: any): { bars: Bar[]; dividends: Dividend[] } {
  const r = json?.chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!Array.isArray(r?.timestamp) || !q) return { bars: [], dividends: [] };
  const offset = Number(r.meta?.gmtoffset ?? 19_800);
  const day = (t: number) => new Date((t + offset) * 1000).toISOString().slice(0, 10);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  const byDate = new Map<string, Bar>();
  r.timestamp.forEach((t: number, i: number) => {
    const low = num(q.low?.[i]);
    const close = num(q.close?.[i]);
    if (low == null || close == null) return;
    const high = num(q.high?.[i]);
    const open = num(q.open?.[i]);
    const volume = q.volume?.[i];
    byDate.set(day(t), {
      date: day(t),
      low,
      close,
      ...(high != null ? { high } : {}),
      ...(open != null ? { open } : {}),
      ...(typeof volume === 'number' && volume >= 0 ? { volume } : {}),
    });
  });
  const dividends = Object.values(r.events?.dividends ?? {})
    .filter((d: any) => typeof d?.amount === 'number' && typeof d?.date === 'number')
    .map((d: any) => ({ date: day(d.date), amount: d.amount as number }));
  return { bars: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)), dividends };
}

/** Last close on or before `date`; null if every bar is later. */
export function closeOn(bars: Bar[], date: string): number | null {
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i].date <= date) return bars[i].close;
  return null;
}

/** Change from the last close on or before `days` calendar days before the last bar (0.01 = +1%); null without the history. */
export function changeOverDays(bars: Bar[], days: number): number | null {
  if (bars.length < 2) return null;
  const last = bars[bars.length - 1];
  const from = new Date(Date.parse(last.date) - days * DAY).toISOString().slice(0, 10);
  const base = closeOn(bars.slice(0, -1), from);
  return base ? last.close / base - 1 : null;
}
