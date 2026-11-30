// Brings public/data/snapshot.json up to the last trading day's prices without a full refresh: closes, lows,
// 200-day averages, 7-day moves, technical scores, PE and market cap (moved with the price), ETF returns, and
// the Nifty, VIX, crude, rupee and gold charts. Company filings, promoter holdings and red flags stay as they were.
//
// Usage: npm run update   (a minute or two; Yahoo's chart API only, no NSE)
//
// The GitHub workflow runs it when the full refresh fails (NSE sometimes turns cloud servers away), so the
// published data still moves every day. The app does the same thing on the phone (src/live.ts).
import { readFileSync, writeFileSync } from 'node:fs';
import { parseChart, type Bar } from '../src/lib/prices.ts';
import type { Snapshot } from '../src/lib/types.ts';
import { updateSnapshot } from '../src/lib/update.ts';

const FILE = new URL('../public/data/snapshot.json', import.meta.url);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getChart(symbol: string, range: string): Promise<Bar[] | null> {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const host = attempt % 2 ? 'query1' : 'query2';
    try {
      const res = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d&events=div%2Csplit`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 404) return null;
      if (res.ok) return parseChart(await res.json()).bars;
      await res.body?.cancel();
    } catch {
      /* tried again below */
    }
    await sleep(1500 * 2 ** attempt);
  }
  return null;
}

const started = Date.now();
const before = JSON.parse(readFileSync(FILE, 'utf8')) as Snapshot;
let shown = 0;
const after = await updateSnapshot(before, {
  getChart,
  parallel: 6,
  onProgress: ({ done, total }) => {
    if (done - shown >= 100 || done === total) {
      shown = done;
      console.log(`  ${done}/${total}`);
    }
  },
});
writeFileSync(FILE, JSON.stringify(after));
console.log(`Prices ${before.asOf} → ${after.asOf}; ${after.stocks.filter((s) => s.tech).length} technical scores; ${Math.round((Date.now() - started) / 1000)} s`);
