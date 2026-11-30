/**
 * Everything the page works out from a data file before drawing it, so it's the same for the built-in file,
 * the published one and the app's daily update: PE and currency checks (a stock whose corrected PE breaks the
 * screen's rule moves to the filtered-out list), the long-term score, and each company's and fund's age.
 */
import { ageYears } from './age.ts';
import { checkPe, fixStatementCurrency } from './pe.ts';
import { scoreStock } from './score.ts';
import { MAX_PE, passesScreen } from './screen.ts';
import type { Excluded, Snapshot, Stock } from './types.ts';

export function prepareSnapshot(raw: Snapshot, today: string): Snapshot {
  const snap: Snapshot = structuredClone(raw);
  const fx = snap.macro.usdinr.values.at(-1) ?? null;
  const counts = { ...snap.counts };

  const check = <T extends Stock | Excluded>(s: T): T => {
    s.fund = fixStatementCurrency(s.fund ?? null, s.pe, fx);
    const c = checkPe(s.pe, s.marketCap, s.fund);
    s.pe = c.pe;
    // A note from the refresh (checked against the last four quarters) wins over the annual-report check.
    if (!s.peNote) s.peNote = c.note;
    return s;
  };
  const tooDear = (s: { pe: number; de: number }) => !passesScreen(s.pe, s.de) && s.pe >= MAX_PE;
  const peFlag = (s: Stock | Excluded) => ({
    group: 'pe' as const,
    text: s.peNote && /Yahoo showed/.test(s.peNote)
      ? `${s.peNote} That’s above the screen’s limit of ${MAX_PE}.`
      : `PE has risen to ${s.pe.toFixed(1)} with the share price since the last refresh, above the screen’s limit of ${MAX_PE}.`,
  });

  const stocks: Stock[] = [];
  const moved: Excluded[] = [];
  for (const s of snap.stocks.map(check)) {
    if (!tooDear(s)) {
      stocks.push(s);
      continue;
    }
    counts.passed--;
    counts.promoterOk--;
    counts.deOk--;
    counts.peOk--;
    moved.push({ ...s, flags: [peFlag(s)] } as Excluded);
  }
  const excluded = snap.excluded.map(check).map((x) => {
    if (!tooDear(x) || x.flags.some((f) => f.group === 'pe')) return x;
    counts.peOk--;
    counts.deOk--;
    if (!x.flags.some((f) => f.group === 'promoter')) counts.promoterOk--;
    return { ...x, flags: [peFlag(x), ...x.flags] };
  });
  snap.stocks = stocks;
  snap.excluded = [...moved, ...excluded].sort((a, b) => b.marketCap - a.marketCap);
  snap.counts = counts;

  for (const s of snap.stocks) {
    s.score = scoreStock({ ...s, fund: s.fund ?? null });
    s.ageYears = ageYears(s, today);
  }
  for (const x of snap.excluded) {
    x.score = scoreStock({ ...x, promoterChange: x.promoterChange ?? null, fund: x.fund ?? null });
    x.ageYears = ageYears(x, today);
  }
  for (const e of snap.etfs ?? []) e.ageYears = ageYears({ listed: e.listed }, today);
  return snap;
}
