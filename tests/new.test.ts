import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ageYears, fmtAge, foundedYear, parseNseDate } from '../src/lib/age.ts';
import { checkPe, fixStatementCurrency, statementPe } from '../src/lib/pe.ts';
import { topPicks, weekLabel } from '../src/lib/picks.ts';
import { prepareSnapshot } from '../src/lib/prepare.ts';
import { changeOverDays, closeOn, parseChart, type Bar } from '../src/lib/prices.ts';
import { bollinger, ema, linreg, obv, rsi, sma, techScore } from '../src/lib/technical.ts';
import type { Fundamentals, Snapshot, Stock } from '../src/lib/types.ts';
import { extendValuation, moveSince, updateEtf, updateSnapshot, updateStock } from '../src/lib/update.ts';

const DAY = 86_400_000;

/** `n` weekdays ending on `end`, with closes from `price(i)`, a 1% range and volume from `vol(i)`. */
function bars(n: number, end: string, price: (i: number) => number, vol: (i: number) => number = () => 1000): Bar[] {
  const out: Bar[] = [];
  let t = Date.parse(end);
  while (out.length < n) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && d !== 6) out.unshift({ date: new Date(t).toISOString().slice(0, 10), low: 0, close: 0 });
    t -= DAY;
  }
  return out.map((b, i) => {
    const c = price(i);
    return { ...b, close: c, low: c * 0.99, high: c * 1.01, open: c, volume: vol(i) };
  });
}

const fund = (o: Partial<Fundamentals>): Fundamentals => ({
  span: 'FY23–FY26', years: 4, roce: [20, 20, 20, 20], margin: [15, 15, 15, 15], roe: 15, revenueCagr: 10, profitCagr: 10,
  interestCover: 20, currentRatio: 2, cashConversion: 1, fcfPositive: 4, fcfYears: 4, pb: 3, dividendYield: 1, dilution: 0, ...o,
});

const stock = (o: Partial<Stock>): Stock => ({
  symbol: 'X', name: 'X', sector: '', industry: '', pe: 10, de: 0.1, marketCap: 1e10,
  close: 100, low52: 50, low26: 60, low4: 90, sma200: 100, promoter: 55, promoterChange: 0, roce: 15, divYield: 1,
  financialsChecked: true, fii: null, dii: null, fiiChange: null, diiChange: null, fund: null, ...o,
});

/**
 * A small snapshot built in the test. The tests used to read public/data/snapshot.json, which is generated (and not
 * in git), so they failed on a fresh checkout, which is exactly what the GitHub workflow runs `npm test` on.
 */
function fixtureSnapshot(): Snapshot {
  const series = (end: string) => {
    const b = bars(30, end, (i) => 80 + i);
    return { dates: b.map((x) => x.date), values: b.map((x) => x.close) };
  };
  const etf = (symbol: string) => ({
    symbol, name: symbol, fundHouse: 'House', underlying: 'Nifty 50', category: 'broad' as const, price: 100, inav: 100, premium: 0,
    return1y: 10, return30d: 1, offHigh: 2, vs200: 3, tradedValue: 1e8, indexPe: 21, indexPb: 3, indexDy: 1.3,
  });
  const excluded = (symbol: string) => ({
    symbol, name: symbol, sector: 'Industrials', industry: 'Machinery', pe: 12, de: 0.2, marketCap: 1e10, promoter: 50, promoterChange: 0,
    flags: [{ group: 'cash' as const, text: 'Cash flow is weak.' }], fund: null, listed: '2010-01-01',
  });
  return {
    generatedAt: '2026-10-17T00:00:00.000Z',
    asOf: '2026-10-16',
    criteria: { maxPE: 20, maxDE: 0.5, minPromoter: 25, maxPromoter: 75 },
    counts: { universe: 100, peOk: 20, deMissing: 1, deOk: 10, promoterOk: 6, passed: 4 },
    stocks: ['AAA', 'BBB', 'CCC', 'DDD'].map((symbol) => stock({ symbol, name: symbol, sector: 'Technology', industry: 'Software', listed: '2010-01-01' })),
    excluded: [excluded('XXX'), excluded('YYY'), excluded('ZZZ')],
    etfs: [etf('ETF1'), etf('ETF2'), etf('ETF3')],
    trends: null,
    flows: { monthly: null, daily: [] },
    macro: {
      usdinr: series('2026-10-16'), gold: series('2026-10-16'), repo: { current: 5.5, history: [] },
      niftyValuation: { dates: ['2026-10-15', '2026-10-16'], pe: [20, 21], pb: [3, 3], dy: [1.5, 1.4] },
      nifty: null, vix: series('2026-10-16'), brent: series('2026-10-16'),
    },
  };
}

// ---------- Indicators ----------

test('sma and ema', () => {
  assert.equal(sma([1, 2, 3, 4], 2), 3.5);
  assert.equal(sma([1], 2), null);
  // A constant series has every average equal to it.
  assert.equal(ema(Array(50).fill(7), 20), 7);
  // EMA leans to recent values more than the SMA.
  const up = Array.from({ length: 60 }, (_, i) => i * i);
  assert.ok((ema(up, 20) as number) > (sma(up, 20) as number));
});

test('rsi: all gains is 100, all losses 0, and Wilder’s textbook example is about 70.5', () => {
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => i)), 100);
  assert.equal(rsi(Array.from({ length: 30 }, (_, i) => 30 - i)), 0);
  const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
  assert.ok(Math.abs((rsi(closes) as number) - 70.53) < 0.1);
});

test('bollinger %B is 0.5 at the middle and above 1 past the upper band', () => {
  const flat = [...Array(19).fill(10), 11, 9, 10];
  assert.ok(Math.abs((bollinger(flat)!.pctB) - 0.5) < 0.05);
  const spike = [...Array(19).fill(10), 10.1, 9.9, 13];
  assert.ok(bollinger(spike)!.pctB > 1);
});

test('obv adds volume on up days and takes it on down days', () => {
  const b: Bar[] = [10, 11, 10.5, 10.5, 12].map((c, i) => ({ date: `2026-01-0${i + 1}`, low: c, close: c, volume: 100 * (i + 1) }));
  assert.deepEqual(obv(b), [0, 200, -100, -100, 400]);
});

test('linreg fits a straight line exactly', () => {
  const l = linreg([1, 3, 5, 7]);
  assert.equal(l.slope, 2);
  assert.equal(l.intercept, 1);
  assert.ok(Math.abs(l.r2 - 1) < 1e-9);
});

test('techScore: a steady climb on rising volume scores well above a steady slide', () => {
  const up = techScore(bars(250, '2026-10-23', (i) => 100 * 1.003 ** i + Math.sin(i) * 0.8, (i) => 1000 + i * 5))!;
  const down = techScore(bars(250, '2026-10-23', (i) => 300 * 0.997 ** i + Math.sin(i) * 0.8, (i) => 1000 + i * 5))!;
  assert.ok(up.total > 6, `up ${up.total}`);
  assert.ok(down.total < 4, `down ${down.total}`);
  assert.equal(up.pillars.length, 6);
  assert.ok(up.pillars.every((p) => p.score != null && p.why.length > 10));
  assert.ok(up.notes?.some((n) => /DMA/.test(n)));
  assert.equal(techScore(bars(40, '2026-10-23', () => 10)), null);
});

// ---------- Prices ----------

test('parseChart reads Yahoo’s chart reply, dropping empty days', () => {
  const json = {
    chart: {
      result: [
        {
          meta: { gmtoffset: 19800 },
          timestamp: [1792727100, 1792813500, 1792899900],
          indicators: { quote: [{ open: [10, null, 12], high: [11, null, 13], low: [9, null, 11], close: [10.5, null, 12.5], volume: [100, null, 300] }] },
          events: { dividends: { '1792727100': { amount: 2, date: 1792727100 } } },
        },
      ],
    },
  };
  const { bars: b, dividends } = parseChart(json);
  assert.equal(b.length, 2);
  assert.deepEqual(b[0], { date: '2026-10-23', low: 9, close: 10.5, high: 11, open: 10, volume: 100 });
  assert.equal(dividends[0].amount, 2);
  assert.deepEqual(parseChart(null), { bars: [], dividends: [] });
});

test('closeOn and changeOverDays', () => {
  const b = bars(10, '2026-10-23', (i) => 100 + i);
  assert.equal(closeOn(b, '2026-10-18'), 104); // Sunday: Friday's close
  assert.ok(Math.abs((changeOverDays(b, 7) as number) - (109 / 104 - 1)) < 1e-9);
});

// ---------- Daily update ----------

test('updateStock moves PE and market cap with the price and works out the 7-day move', () => {
  const b = bars(250, '2026-10-23', (i) => (i < 245 ? 100 : 110));
  const s = updateStock(stock({ pe: 10, marketCap: 1000, divYield: 2 }), b, '2026-10-16');
  assert.equal(s.close, 110);
  assert.equal(s.pe, 11);
  assert.equal(s.marketCap, 1100);
  assert.ok(Math.abs((s.divYield) - 2 / 1.1) < 0.01);
  assert.ok(Math.abs((s.chg7d as number) - 0.1) < 1e-9);
  assert.equal(s.priceDate, '2026-10-23');
  assert.ok(s.tech);
});

test('moveSince won’t carry PE across a split the source hasn’t adjusted for', () => {
  const b = bars(250, '2026-10-23', (i) => (i < 247 ? 500 : 100));
  assert.equal(moveSince(b, '2026-10-16'), null);
  assert.equal(updateStock(stock({ pe: 12 }), b, '2026-10-16').pe, 12);
});

test('updateEtf: price, returns, distance from the high', () => {
  const b = bars(260, '2026-10-23', (i) => 100 + i * 0.1);
  const e = updateEtf({ symbol: 'E', name: '', fundHouse: '', underlying: '', category: 'broad', price: 1, inav: 1, premium: 0, return1y: null, return30d: null, offHigh: null, vs200: null, tradedValue: null, indexPe: null, indexPb: null, indexDy: null }, b, '2026-10-16');
  assert.equal(e.price, 125.9);
  assert.ok((e.return7d as number) > 0);
  assert.ok((e.offHigh as number) >= 0 && (e.offHigh as number) < 1.5);
  assert.ok((e.vs200 as number) > 0);
});

test('extendValuation carries Nifty PE past the last reported day by the index’s moves', () => {
  const v = { dates: ['2026-10-15', '2026-10-16'], pe: [20, 21], pb: [3, 3], dy: [1.5, 1.4] };
  const nifty = bars(10, '2026-10-23', (i) => (i < 6 ? 25000 : 26250));
  const out = extendValuation(v, nifty)!;
  assert.equal(out.estimatedAfter, '2026-10-16');
  assert.equal(out.dates.at(-1), '2026-10-23');
  assert.equal(out.pe.at(-1), 22.05);
  // Running it again starts from the reported day, not from the estimates.
  assert.equal(extendValuation(out, nifty)!.dates.length, out.dates.length);
});

test('updateSnapshot reads every symbol, keeps what it can’t read, and fails only with no connection', async () => {
  const snap = fixtureSnapshot();
  const small: Snapshot = { ...snap, stocks: snap.stocks.slice(0, 3), excluded: snap.excluded.slice(0, 2), etfs: snap.etfs.slice(0, 2) };
  const asked: string[] = [];
  const getChart = async (sym: string) => {
    asked.push(sym);
    if (sym === `${small.stocks[2].symbol}.NS`) return null;
    return bars(300, '2026-10-26', (i) => 100 + i * 0.2);
  };
  let partial: Snapshot | null = null;
  const out = await updateSnapshot(small, { getChart, onPartial: (p) => (partial = p) });
  assert.equal(asked.length, 5 + 3 + 2 + 2);
  assert.equal(out.asOf, '2026-10-26');
  assert.ok(out.liveAt);
  assert.ok(partial);
  assert.ok(out.stocks[0].tech && out.excluded[0].tech);
  assert.deepEqual(out.stocks[2], small.stocks[2]);
  assert.equal(out.macro.nifty?.dates.at(-1), '2026-10-26');
  await assert.rejects(updateSnapshot(small, { getChart: async () => null }));
});

// ---------- PE ----------

test('checkPe corrects a PE far below what reported profit gives, and leaves a sound one', () => {
  // Bajaj-Consumer-like case: Yahoo 0.96, P/B 0.67 and ROE 2.9% give about 23.
  const bad = checkPe(0.96, 1e9, fund({ pb: 0.67, roe: 2.9 }));
  assert.equal(bad.corrected, true);
  assert.equal(Math.round(bad.pe), 23);
  assert.match(bad.note!, /doesn’t support/);
  const ok = checkPe(17.28, 1e9, fund({ pb: 8.32, roe: 45.9 }));
  assert.deepEqual(ok, { pe: 17.28, note: null, corrected: false });
  // With the last four quarters' profit, it's the yardstick either way.
  assert.equal(checkPe(30, 1000, null, 100).pe, 10);
  assert.equal(checkPe(10.5, 1000, null, 100).corrected, false);
  // Very low but supported by the accounts: kept, with a warning.
  const oneOff = checkPe(0.6, 1e9, fund({ pb: 0.5, roe: 80 }));
  assert.equal(oneOff.corrected, false);
  assert.match(oneOff.note!, /one-off/);
});

test('fixStatementCurrency spots statements in dollars', () => {
  const infy = fund({ pb: 480.61, roe: 33.9, dividendYield: 0.05 });
  const fixed = fixStatementCurrency(infy, 15.82, 94.96)!;
  assert.equal(fixed.pb, 5.06);
  assert.equal(fixed.dividendYield, 4.75);
  assert.equal(fixStatementCurrency(fund({}), 20, 94.96)!.pb, 3);
  assert.equal(statementPe(fund({ pb: 3, roe: 15 })), 20);
});

test('prepareSnapshot moves a stock whose corrected PE breaks the rule to the filtered-out list', () => {
  const snap = fixtureSnapshot();
  // Yahoo's PE of 0.96 doesn't match a company with P/B 0.67 and ROE 2.9% (about 23): the corrected PE is over the limit.
  snap.stocks.push(stock({ symbol: 'BYKE', name: 'Byke', pe: 0.96, de: 0.1, marketCap: 1e9, fund: fund({ pb: 0.67, roe: 2.9 }) }));
  snap.counts.passed = snap.stocks.length;
  const out = prepareSnapshot(snap, '2026-10-26');
  const byke = out.excluded.find((x) => x.symbol === 'BYKE');
  assert.ok(byke && byke.flags[0].group === 'pe' && byke.pe > 20);
  assert.ok(!out.stocks.some((s) => s.symbol === 'BYKE'));
  assert.equal(out.counts.passed, out.stocks.length);
  assert.ok(out.stocks.length > 0 && out.stocks.every((s) => s.pe < 20 && s.score));
  // Running it twice changes nothing more.
  assert.deepEqual(prepareSnapshot(out, '2026-10-26').counts, out.counts);
});

// ---------- Ages ----------

test('NSE dates, founding years and ages', () => {
  assert.equal(parseNseDate('06-OCT-2008'), '2008-10-06');
  assert.equal(parseNseDate('08-Jan-02'), '2002-01-08');
  assert.equal(parseNseDate('junk'), null);
  assert.equal(foundedYear('Tata Consultancy Services Limited was incorporated in 1968 and is based in Mumbai.'), 1968);
  assert.equal(foundedYear('The company was founded in 1897 and incorporated in 1946.'), 1897);
  assert.equal(foundedYear('Makes cement.'), null);
  assert.equal(ageYears({ founded: 1968, listed: '2004-08-25' }, '2026-10-26'), 58);
  assert.equal(ageYears({ listed: '2004-08-25' }, '2026-10-26'), 22);
  assert.equal(fmtAge(0.5), '6 mo');
  assert.equal(fmtAge(1), '1 yr');
  assert.equal(fmtAge(null), '–');
});

// ---------- Picks ----------

test('topPicks needs both scores and ranks on the blend', () => {
  const sc = (t: number) => ({ total: t, band: 'good' as const, pillars: [] });
  const list = [
    stock({ symbol: 'A', score: sc(8), tech: sc(8), chg7d: 0.03 }),
    stock({ symbol: 'B', score: sc(9), tech: sc(3), chg7d: 0.05 }),
    stock({ symbol: 'C', score: sc(7), tech: sc(7), chg7d: -0.02 }),
    stock({ symbol: 'D', score: sc(4), tech: sc(9), chg7d: 0.06 }),
    stock({ symbol: 'E', score: sc(7.5), tech: sc(6), chg7d: 0 }),
    stock({ symbol: 'F', score: sc(6.6), tech: sc(5.6), chg7d: 0 }),
  ];
  const { picks, withTech } = topPicks(list, 3);
  assert.equal(withTech, true);
  assert.deepEqual(picks.map((p) => p.stock.symbol), ['A', 'C', 'E']);
  assert.equal(weekLabel('2026-10-26'), '20–26 Oct');
  assert.equal(weekLabel('2026-11-02'), '27 Oct – 2 Nov');
});

test('trendsFrom reads Google’s related searches and matches them to NSE stocks', async () => {
  const { buildIndex, googleJson, relatedUrl, trendsFrom } = await import('../src/lib/trends.ts');
  const explore = googleJson(`)]}'\n{"widgets":[{"id":"TIMESERIES"},{"id":"RELATED_QUERIES","token":"T0K","request":{"restriction":{"time":"2026-10-22T00 2026-10-29T00"}}}]}`);
  const rel = relatedUrl(explore)!;
  assert.match(rel.url, /token=T0K/);
  const related = googleJson(`)]}',\n{"default":{"rankedList":[{"rankedKeyword":[{"query":"suzlon share price","value":100},{"query":"nifty share price","value":80},{"query":"suzlon energy share price","value":50},{"query":"acme widgets share price","value":10}]},{"rankedKeyword":[{"query":"tcs share price","value":250},{"query":"sbi share price","value":0,"formattedValue":"Breakout"}]}]}}`);
  const index = buildIndex([
    { symbol: 'SUZLON', name: 'Suzlon Energy', marketCap: 9e11 },
    { symbol: 'TCS', name: 'Tata Consultancy Services', marketCap: 9e12 },
    { symbol: 'SBIN', name: 'State Bank of India', marketCap: 7e12 },
  ]);
  const t = trendsFrom(related, rel.widget, index, '2026-10-29');
  assert.equal(t.from, '2026-10-22');
  assert.equal(t.to, '2026-10-29');
  assert.deepEqual(t.top.map((x) => x.symbol ?? x.query), ['SUZLON', 'acme widgets share price']);
  assert.deepEqual(t.rising.map((x) => [x.symbol, !!x.breakout]), [['TCS', false], ['SBIN', true]]);
});
