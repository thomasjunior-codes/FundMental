// Which part of a record a chart shows: the last week, month or year, or the year so far. Pure, so it can be tested.
import { addDays, lastIndexAtOrBefore } from '../src/util.ts';

export const RANGES = ['1W', '1M', '1Y', 'YTD', 'All'] as const;
export type Range = (typeof RANGES)[number];

/** The date `n` months before `iso`, clamped to the end of a shorter month. */
export function addMonths(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

export interface Window {
  /** Index of the point the window starts from: its value is the base, so the first day's move counts. */
  start: number;
  /** The record reaches back to the start of the window. False means it is shorter, and everything is shown. */
  complete: boolean;
}

/**
 * The window for `range` over ascending `dates`. A week is the 7 calendar days up to the last date, a month and a
 * year the same by the calendar, the year so far runs from the last point of the previous year. The base is the last
 * point on or before the window's start (so a week's change includes its first day), and when the record is shorter
 * than the window the whole record is shown and `complete` is false.
 */
export function windowOf(dates: string[], range: Range): Window {
  if (range === 'All' || dates.length < 2) return { start: 0, complete: true };
  const end = dates[dates.length - 1];
  const i =
    range === 'YTD'
      ? lastIndexAtOrBefore(dates, `${end.slice(0, 4)}-01-01`, true)
      : lastIndexAtOrBefore(dates, range === '1W' ? addDays(end, -7) : range === '1M' ? addMonths(end, -1) : addMonths(end, -12));
  return i < 0 ? { start: 0, complete: false } : { start: i, complete: true };
}

/** Days from the first to the last date. */
export const spanDays = (dates: string[]): number => (dates.length < 2 ? 0 : Math.round((Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86_400_000));

/** X-axis labelling to suit a span: days for a few weeks, months for up to a few years, years beyond. */
export const ticksFor = (days: number): 'days' | 'months' | 'years' => (days <= 45 ? 'days' : days <= 800 ? 'months' : 'years');

/** A percent for a chart axis, with decimals to suit how small the whole range is. */
export function pctAxis(span: number): (v: number) => string {
  const digits = span < 0.02 ? 2 : span < 0.2 ? 1 : 0;
  return (v) => `${Math.abs(v) < 1e-12 ? '' : v > 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(digits)}%`;
}

export const DATE_FILTERS = [
  ['all', 'All dates'],
  ['30d', 'Last 30 days'],
  ['90d', 'Last 90 days'],
  ['fy', 'This financial year'],
  ['pfy', 'Past financial year'],
  ['custom', 'Choose dates…'],
] as const;
export type DateFilter = (typeof DATE_FILTERS)[number][0];

/**
 * The first and last day (inclusive, YYYY-MM-DD) a date filter covers, or null for no limit. The Indian financial year
 * runs 1 April to 31 March: from 1 April 2026 it is FY 2026-27, and the past one is 2025-26.
 */
export function dateWindow(kind: DateFilter, today: string): { from: string; to: string } | null {
  if (kind === 'all' || kind === 'custom') return null;
  if (kind === '30d') return { from: addDays(today, -30), to: today };
  if (kind === '90d') return { from: addDays(today, -90), to: today };
  const y = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0);
  const s = kind === 'fy' ? y : y - 1;
  return { from: `${s}-04-01`, to: `${s + 1}-03-31` };
}
