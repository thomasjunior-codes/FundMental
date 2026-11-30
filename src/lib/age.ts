/** How old a company or fund is: from its founding year when its profile states one, otherwise from its NSE listing. */

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** NSE's list dates, "06-OCT-2008" or "08-Jan-02", as YYYY-MM-DD; null if it doesn't parse. Two-digit years are 20xx. */
export function parseNseDate(s: string): string | null {
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2}|\d{4})$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const mon = MONTHS[m[2].toLowerCase()];
  if (!mon) return null;
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${year}-${String(mon).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/**
 * The founding year a company profile states ("The company was incorporated in 1968 and is based in Mumbai"),
 * the earliest if it gives more than one; null when it doesn't say.
 */
export function foundedYear(text: string, thisYear = new Date().getUTCFullYear()): number | null {
  const years = [...String(text ?? '').matchAll(/\b(?:incorporated|founded|established|formed|organized)\s+(?:in\s+)?(?:[A-Z][a-z]+\s+)?(\d{4})\b/gi)]
    .map((m) => Number(m[1]))
    .filter((y) => y >= 1800 && y <= thisYear);
  return years.length ? Math.min(...years) : null;
}

/** Whole years from `from` (YYYY-MM-DD) to `today`; fractional under a year so a new fund doesn't read as 0. */
export function yearsSince(from: string, today: string): number {
  const y = (Date.parse(today) - Date.parse(from)) / (365.25 * 86_400_000);
  return y < 1 ? Math.max(0, Math.round(y * 10) / 10) : Math.floor(y);
}

/** Years since founding when known, else since listing; null with neither. */
export function ageYears(o: { founded?: number | null; listed?: string | null }, today: string): number | null {
  if (o.founded) return Math.max(0, Number(today.slice(0, 4)) - o.founded);
  return o.listed ? yearsSince(o.listed, today) : null;
}

/** "58 yrs", "3 yrs", "8 mo". */
export function fmtAge(years: number | null | undefined): string {
  if (years == null) return '–';
  if (years < 1) return `${Math.max(1, Math.round(years * 12))} mo`;
  return `${Math.floor(years)} yr${Math.floor(years) === 1 ? '' : 's'}`;
}
