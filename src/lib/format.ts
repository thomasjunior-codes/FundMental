const MINUS = '−';

// Rounded down, so a D/E of 0.497 shows as 0.49 rather than an apparently rule-breaking 0.50 (and PE 19.96 as 19.9).
export const fmtPE = (n: number): string => (Math.floor(n * 10 + 1e-9) / 10).toFixed(1);
export const fmtDE = (n: number): string => (Math.floor(n * 100 + 1e-9) / 100).toFixed(2);

/** A figure already in percent: 18.42 → "18.4"; null → "–". */
export const fmtPctNum = (n: number | null, digits = 1): string => (n == null ? '–' : (n < 0 ? MINUS : '') + Math.abs(n).toFixed(digits));

/** 0.0123 → "1.2%"; with `signed`, "+1.2%" / "−1.2%". */
export function fmtPct(n: number, signed = false, digits = 1): string {
  const body = `${Math.abs(n * 100).toFixed(digits)}%`;
  if (!signed) return (n < 0 ? MINUS : '') + body;
  return (n > 0 ? '+' : n < 0 ? MINUS : '') + body;
}

const inGroups = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const inGroups2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Rupees → crore with Indian grouping: 16390529482752 → "16,39,053". */
export const fmtCrore = (rupees: number): string => inGroups.format(rupees / 1e7);

export const fmtRupees = (n: number, decimals = false): string => `₹${(decimals ? inGroups2 : inGroups).format(n)}`;

const dateFmt = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });

/** "2026-10-16" → "16 Oct 2026". */
export const fmtDate = (iso: string): string => dateFmt.format(new Date(iso.slice(0, 10) + 'T00:00:00Z'));
export const fmtMonth = (t: number): string => monthFmt.format(new Date(t));

/** Today in India as YYYY-MM-DD. */
export const todayIST = (): string => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
