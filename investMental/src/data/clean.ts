import type { History } from '../types.ts';

/** A one-day move beyond these is a bad bar or an unadjusted corporate action: no stock really does it. */
const GLITCH_DOWN = 0.625;
const GLITCH_UP = 1.6;
const BREAK_DOWN = 0.55;
const BREAK_UP = 1.8;

function pick(h: History, keep: number[]): History {
  const at = <T>(xs: T[]) => keep.map((i) => xs[i]);
  const first = h.dates[keep[0]] ?? '';
  return {
    ...h,
    dates: at(h.dates),
    open: at(h.open),
    high: at(h.high),
    low: at(h.low),
    close: at(h.close),
    adj: at(h.adj),
    volume: at(h.volume),
    dividends: h.dividends.filter((d) => d.date >= first),
    splits: h.splits.filter((s) => s.date >= first),
  };
}

export interface Cleaned {
  history: History;
  /** What was removed, for the log. */
  notes: string[];
}

/**
 * Yahoo sometimes prints a few wrong bars (a price a tenth of the day before, back to normal days later), and
 * misses some splits and demergers, leaving a permanent jump. Bad bars are removed; for a permanent jump,
 * everything before the last one is dropped, so a stock never shows a fake crash or a fake rally.
 */
export function cleanHistory(h: History): Cleaned {
  const notes: string[] = [];
  let keep = h.dates.map((_, i) => i);
  // Bad bars: a run of up to five days far from where the price was before and after.
  const next: number[] = [];
  for (let k = 0; k < keep.length; k++) {
    const i = keep[k];
    const p = next.at(-1);
    const r = p == null ? 1 : h.close[i] / h.close[p];
    if (p != null && (r < GLITCH_DOWN || r > GLITCH_UP)) {
      let end = -1;
      for (let j = k + 1; j <= k + 5 && j < keep.length; j++) {
        const back = h.close[keep[j]] / h.close[p];
        if (back > 0.85 && back < 1.18) {
          end = j;
          break;
        }
      }
      if (end > 0) {
        const n = end - k;
        notes.push(`${h.symbol}: dropped ${n} bad bar${n > 1 ? 's' : ''} from ${h.dates[i]} (${h.close[p].toFixed(2)} → ${h.close[i].toFixed(2)} → ${h.close[keep[end]].toFixed(2)})`);
        k = end - 1;
        continue;
      }
    }
    next.push(i);
  }
  keep = next;
  // A permanent jump: keep only what follows the last one.
  let cut = 0;
  for (let k = 1; k < keep.length; k++) {
    const r = h.close[keep[k]] / h.close[keep[k - 1]];
    if (r < BREAK_DOWN || r > BREAK_UP) cut = k;
  }
  if (cut > 0) {
    notes.push(`${h.symbol}: history before ${h.dates[keep[cut]]} dropped (an unadjusted split or demerger)`);
    keep = keep.slice(cut);
  }
  return { history: keep.length === h.dates.length ? h : pick(h, keep), notes };
}
