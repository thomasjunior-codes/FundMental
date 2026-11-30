import type { Stock } from './types.ts';

/**
 * Industries (Yahoo Finance's names) where Indian companies earn most of their revenue in dollars,
 * so a stronger dollar means more rupees for the same sales. Kept to the clear-cut ones: chemicals and
 * auto parts mix exporters with domestic sellers too evenly to call.
 */
const EXPORTERS = new Set([
  'Information Technology Services',
  'Software - Application',
  'Software - Infrastructure',
  'Drug Manufacturers - Specialty & Generic',
  'Textile Manufacturing',
  'Apparel Manufacturing',
]);

/** Vehicle makers, parts makers and dealers: demand rides on loan rates. */
const VEHICLES = new Set([
  'Auto Manufacturers',
  'Auto Parts',
  'Auto & Truck Dealerships',
  'Recreational Vehicles',
  'Farm & Heavy Construction Machinery',
]);

export const isExporter = (s: Stock): boolean => EXPORTERS.has(s.industry);
export const isVehicle = (s: Stock): boolean => VEHICLES.has(s.industry);

export const OTHER = 'other';
const UNCLASSIFIED = 'Unclassified';

export interface SectorGroup {
  /** The sector name, or OTHER. */
  key: string;
  label: string;
  /** The sectors in this group: one, or several for Other. */
  sectors: string[];
  count: number;
  marketCap: number;
}

const sectorOf = (s: Stock) => s.sector || UNCLASSIFIED;

/**
 * The `top` groups with the most members, in that order, then the rest folded into Other. Stocks group by
 * sector and size by market cap; pass `groupOf` and `sizeOf` to group anything else (ETFs by category).
 * Ranked by count only, so the groups (and their colours) stay put when the pie switches to size.
 */
export function sectorGroups<T = Stock>(
  items: T[],
  {
    top = 5,
    groupOf = sectorOf as unknown as (x: T) => string,
    sizeOf = (x: T) => (x as unknown as Stock).marketCap,
    noun = 'sectors',
  }: { top?: number; groupOf?: (x: T) => string; sizeOf?: (x: T) => number; noun?: string } = {},
): SectorGroup[] {
  const by = new Map<string, SectorGroup>();
  for (const s of items) {
    const name = groupOf(s) || UNCLASSIFIED;
    const g = by.get(name) ?? { key: name, label: name, sectors: [name], count: 0, marketCap: 0 };
    g.count++;
    g.marketCap += sizeOf(s);
    by.set(name, g);
  }
  const ranked = [...by.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  if (ranked.length <= top + 1) return ranked;
  const rest = ranked.slice(top);
  const other: SectorGroup = {
    key: OTHER,
    label: `Other (${rest.length} ${noun})`,
    sectors: rest.map((g) => g.label),
    count: rest.reduce((n, g) => n + g.count, 0),
    marketCap: rest.reduce((n, g) => n + g.marketCap, 0),
  };
  return [...ranked.slice(0, top), other];
}

export const inGroup = (s: Stock, g: SectorGroup): boolean => g.sectors.includes(sectorOf(s));
