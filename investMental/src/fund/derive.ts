import type { Panel } from '../types.ts';
import { indicators } from '../signals/indicators.ts';
import { marketAverages } from '../signals/macro.ts';
import type { Derived } from './strategy.ts';

/** The readings every day's decision reads, worked out once over the whole panel. */
export function derive(panel: Panel): Derived {
  const ind = new Map();
  for (const a of panel.assets.values()) ind.set(a.symbol, indicators(a));
  return { ind, ...marketAverages(panel) };
}
