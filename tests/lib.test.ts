import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shortAbout } from '../src/lib/about.ts';
import { categorize, fundHouse, indexKey, premium } from '../src/lib/etfs.ts';
import { fundamentals } from '../src/lib/fundamentals.ts';
import { buildIndex, matchQuery, searchTerm } from '../src/lib/trends.ts';
import { band, scale, scoreStock } from '../src/lib/score.ts';
import { fpiTrend, holdingChange, movers, parseNseFlows, parseNsdlMonthly, upsertDay } from '../src/lib/flows.ts';
import { changeOver, goldInRupees, median, moveOver, percentileRank, repoView, rupeeSignal, valuationOf, vixMood } from '../src/lib/macro.ts';
import { priceStats, rollingMean, tradedValue, type Bar } from '../src/lib/prices.ts';
import {
  balanceFlags,
  cashFlags,
  dividendYield,
  governanceFlags,
  promoterChange,
  promoterFlag,
  regulatoryFlags,
  roce,
  type Annual,
} from '../src/lib/redflags.ts';
import { below200, nearLows, passesScreen, sortStocks } from '../src/lib/screen.ts';
import { inGroup, OTHER, sectorGroups } from '../src/lib/sectors.ts';
import type { Series, Stock } from '../src/lib/types.ts';

/** `n` consecutive calendar days ending on `end`, with lows and closes from `price(i)`. */
function days(n: number, end: string, price: (i: number) => number): Bar[] {
  const last = Date.parse(end);
  return Array.from({ length: n }, (_, i) => {
    const p = price(i);
    return { date: new Date(last - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10), low: p - 1, close: p };
  });
}

const stock = (o: Partial<Stock>): Stock => ({
  symbol: 'X', name: 'X', sector: '', industry: '', pe: 10, de: 0.1, marketCap: 1,
  close: 100, low52: 50, low26: 60, low4: 90, sma200: 100,
  promoter: 55, promoterChange: 0, roce: 15, divYield: 1, financialsChecked: true,
  fii: null, dii: null, fiiChange: null, diiChange: null, fund: null, ...o,
});

test('passesScreen needs a positive PE under 20 and D/E under 0.5', () => {
  assert.equal(passesScreen(15, 0.2), true);
  assert.equal(passesScreen(20, 0.2), false);
  assert.equal(passesScreen(-5, 0.2), false);
  assert.equal(passesScreen(15, 0.5), false);
  assert.equal(passesScreen(15, 0), true);
  assert.equal(passesScreen(15, null), false);
  assert.equal(passesScreen(null, 0.1), false);
});

test('priceStats takes lows over 364, 182 and 28 days and a 200-session average', () => {
  // Price falls from 1000 to 601 over 400 days: each window's low is its last day's low.
  const bars = days(400, '2026-10-16', (i) => 1000 - i);
  const s = priceStats(bars)!;
  assert.equal(s.asOf, '2026-10-16');
  assert.equal(s.close, 601);
  assert.equal(s.low52, 600);
  // Rising instead: the low is the first day inside each window.
  const up = priceStats(days(400, '2026-10-16', (i) => i + 10))!;
  assert.equal(up.low52, 400 - 364 + 10 - 1);
  assert.equal(up.low26, 400 - 182 + 10 - 1);
  assert.equal(up.low4, 400 - 28 + 10 - 1);
  assert.equal(up.sma200, (210 + 409) / 2);
});

test('priceStats leaves out windows the history does not cover', () => {
  const s = priceStats(days(150, '2026-10-16', () => 10))!;
  assert.equal(s.sma200, null);
  assert.equal(s.low52, null);
  assert.equal(s.low26, null);
  assert.equal(s.low4, 9);
  assert.equal(priceStats([]), null);
});

test('priceStats starts after a one-day move no real session can make', () => {
  // A 1:5 split the source never adjusted: 500 → 100 overnight, 300 days ago.
  const bars = days(400, '2026-10-16', (i) => (i < 100 ? 500 : 100 + (i - 100) * 0.1));
  const s = priceStats(bars)!;
  assert.equal(s.low52, null);
  assert.equal(s.low26, Math.round((100 + 118 * 0.1 - 1) * 100) / 100);
  assert.notEqual(s.sma200, null);
  // A 20% circuit day is real and keeps the full history.
  const circuit = days(400, '2026-10-16', (i) => (i < 390 ? 100 : 80));
  assert.equal(priceStats(circuit)!.low52, 79);
});

test('nearLows puts each stock in the longest window it is near', () => {
  const at52 = stock({ symbol: 'A', close: 101, low52: 100, low26: 100, low4: 100 });
  const at26 = stock({ symbol: 'B', close: 101, low52: 50, low26: 100, low4: 100 });
  const at4 = stock({ symbol: 'C', close: 102, low52: 50, low26: 60, low4: 100 });
  const none = stock({ symbol: 'D', close: 120, low52: 50, low26: 60, low4: 100 });
  const out = nearLows([none, at4, at26, at52], 0.03);
  assert.deepEqual(out[52].map((d) => d.stock.symbol), ['A']);
  assert.deepEqual(out[26].map((d) => d.stock.symbol), ['B']);
  assert.deepEqual(out[4].map((d) => d.stock.symbol), ['C']);
  assert.ok(Math.abs(out[4][0].gap - 0.02) < 1e-9);
});

test('nearLows skips windows a stock has no history for', () => {
  const young = stock({ symbol: 'Y', close: 101, low52: null, low26: null, low4: 100 });
  const out = nearLows([young], 0.03);
  assert.deepEqual([out[52].length, out[26].length, out[4].length], [0, 0, 1]);
});

test('below200 lists stocks under their average, furthest first, skipping those without one', () => {
  const out = below200([
    stock({ symbol: 'A', close: 95, sma200: 100 }),
    stock({ symbol: 'B', close: 80, sma200: 100 }),
    stock({ symbol: 'C', close: 110, sma200: 100 }),
    stock({ symbol: 'D', close: 50, sma200: null }),
  ]);
  assert.deepEqual(out.map((d) => d.stock.symbol), ['B', 'A']);
});

test('sortStocks sorts either way and breaks ties by symbol', () => {
  const list = [stock({ symbol: 'B', pe: 5 }), stock({ symbol: 'A', pe: 5 }), stock({ symbol: 'C', pe: 2 })];
  assert.deepEqual(sortStocks(list, 'pe', 'asc').map((s) => s.symbol), ['C', 'A', 'B']);
  assert.deepEqual(sortStocks(list, 'pe', 'desc').map((s) => s.symbol), ['A', 'B', 'C']);
});

const series = (pairs: [string, number][]): Series => ({ dates: pairs.map((p) => p[0]), values: pairs.map((p) => p[1]) });

test('changeOver compares with the last value on or before the start', () => {
  const s = series([['2026-08-01', 80], ['2026-09-10', 90], ['2026-09-20', 95], ['2026-10-16', 99]]);
  assert.equal(changeOver(s, 30), 99 / 90 - 1);
  assert.equal(changeOver(s, 365), null);
});

test('rupeeSignal reads a half-percent monthly move as a trend', () => {
  assert.equal(rupeeSignal(series([['2026-09-01', 90], ['2026-10-16', 91]])), 'dollar-up');
  assert.equal(rupeeSignal(series([['2026-09-01', 90], ['2026-10-16', 89]])), 'dollar-down');
  assert.equal(rupeeSignal(series([['2026-09-01', 90], ['2026-10-16', 90.2]])), 'steady');
});

test('repoView follows the latest change, and holds after a year without one', () => {
  const history = [
    { date: '2025-06-06', rate: 5.5 },
    { date: '2025-12-05', rate: 5.25 },
    { date: '2026-10-07', rate: 5.5 },
  ];
  assert.deepEqual(repoView(history, 5.5, '2026-10-17'), { current: 5.5, trend: 'up', last: { date: '2026-10-07', bps: 25 } });
  assert.equal(repoView(history.slice(0, 2), 5.25, '2026-10-17').trend, 'down');
  assert.equal(repoView(history.slice(0, 2), 5.25, '2027-01-17').trend, 'hold');
});

test('goldInRupees uses the same or previous day’s rupee rate', () => {
  const gold = series([['2026-10-14', 3110.35], ['2026-10-15', 3110.35]]);
  const fx = series([['2026-10-14', 90], ['2026-10-15', 100]]);
  assert.deepEqual(goldInRupees(gold, fx).values, [90_000, 100_000]);
  assert.deepEqual(goldInRupees(series([['2026-10-13', 1]]), fx).values, []);
});

test('rollingMean averages each run of n values', () => {
  assert.deepEqual(rollingMean([1, 2, 3, 4, 5], 3), [2, 3, 4]);
  assert.deepEqual(rollingMean([1, 2], 3), []);
});

test('moveOver calls small changes steady', () => {
  const s = series([['2026-09-01', 100], ['2026-10-16', 106]]);
  assert.equal(moveOver(s, 30, 0.05), 'up');
  assert.equal(moveOver(s, 30, 0.1), 'steady');
  assert.equal(moveOver(series([['2026-09-01', 100], ['2026-10-16', 90]]), 30, 0.05), 'down');
});

test('Nifty valuation: percentile, median and bands', () => {
  const pe = [18, 20, 22, 24, 26];
  assert.equal(percentileRank(pe, 22), 0.4);
  assert.equal(median(pe), 22);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(valuationOf(0.1), 'cheap');
  assert.equal(valuationOf(0.5), 'fair');
  assert.equal(valuationOf(0.9), 'expensive');
});

test('vixMood bands at 13 and 20', () => {
  assert.equal(vixMood(11), 'calm');
  assert.equal(vixMood(15), 'normal');
  assert.equal(vixMood(24), 'nervous');
});

test('sectorGroups keeps the top sectors by count and folds the rest into Other', () => {
  const list = ['A', 'A', 'A', 'B', 'B', 'C', 'D', ''].map((sector, i) => stock({ symbol: `S${i}`, sector, marketCap: 10 }));
  const groups = sectorGroups(list, { top: 2 });
  assert.deepEqual(groups.map((g) => [g.key, g.count]), [['A', 3], ['B', 2], [OTHER, 3]]);
  assert.deepEqual(groups[2].sectors, ['C', 'D', 'Unclassified']);
  assert.equal(groups[2].marketCap, 30);
  assert.equal(inGroup(list[7], groups[2]), true);
  // Few enough sectors: no Other.
  assert.equal(sectorGroups(list.slice(0, 5), { top: 2 }).length, 2);
});

test('shortAbout keeps whole sentences and skips abbreviations', () => {
  const long =
    'Infosys Ltd. provides consulting and IT services in North America, Europe and India. ' +
    'The company offers application management, testing, cloud, data and analytics services to banks, insurers and retailers. ' +
    'It also licenses Finacle, a core banking suite used by banks in over a hundred countries, and runs a large training campus in Mysuru.';
  const out = shortAbout(long);
  assert.ok(out.startsWith('Infosys Ltd. provides'));
  assert.ok(out.endsWith('retailers.'));
  assert.ok(out.length <= 320);
  assert.equal(shortAbout('  Short   and simple. '), 'Short and simple.');
});

// ---------- Red flags ----------

const year = (y: number, o: Omit<Annual, 'year'>): Annual => ({ year: `${y}-03-31`, ...o });

test('promoterFlag keeps holdings from 40% to 75%', () => {
  assert.equal(promoterFlag(40), null);
  assert.equal(promoterFlag(75), null);
  assert.match(promoterFlag(39.9)!.text, /under 40%/);
  assert.match(promoterFlag(75.1)!.text, /over 75%/);
  assert.match(promoterFlag(null)!.text, /No promoter holding/);
});

test('cashFlags: profits that never become cash', () => {
  const weak = [year(2024, { netIncome: 100, cfo: 30 }), year(2025, { netIncome: 100, cfo: 40 }), year(2026, { netIncome: 100, cfo: 79 })];
  assert.match(cashFlags(weak, false)[0].text, /only 49% of reported profit over FY24–FY26/);
  const none = [year(2025, { netIncome: 10, cfo: -20 }), year(2026, { netIncome: 10, cfo: 5 })];
  assert.match(cashFlags(none, false)[0].text, /no operating cash inflow/);
  const sound = [year(2025, { netIncome: 100, cfo: 90 }), year(2026, { netIncome: 100, cfo: 80 })];
  assert.deepEqual(cashFlags(sound, false), []);
  // Lenders and brokers are skipped; a loss-making stretch isn't a cash disconnect.
  assert.deepEqual(cashFlags(weak, true), []);
  assert.deepEqual(cashFlags([year(2025, { netIncome: -5, cfo: -5 }), year(2026, { netIncome: -5, cfo: -5 })], false), []);
  // Only the last three years count.
  const old = [year(2022, { netIncome: 100, cfo: -500 }), ...sound, year(2024, { netIncome: 100, cfo: 100 })].sort((a, b) => a.year.localeCompare(b.year));
  assert.deepEqual(cashFlags(old, false), []);
});

test('cashFlags: other income carrying the profit', () => {
  assert.match(cashFlags([year(2026, { pretax: 100, otherIncome: 60 })], false)[0].text, /Other income was 60% of pre-tax profit in FY26/);
  assert.deepEqual(cashFlags([year(2026, { pretax: 100, otherIncome: 40 })], false), []);
});

test('balanceFlags: receivable and inventory days ballooning', () => {
  const slow = [year(2024, { revenue: 365, receivables: 50 }), year(2025, { revenue: 365, receivables: 70 }), year(2026, { revenue: 365, receivables: 100 })];
  assert.match(balanceFlags(slow, false)[0].text, /Customers now take 100 days to pay, up from 50 in FY24/);
  // Doubled but still quick to collect: fine.
  const quick = [year(2024, { revenue: 365, receivables: 20 }), year(2025, { revenue: 365, receivables: 30 }), year(2026, { revenue: 365, receivables: 40 })];
  assert.deepEqual(balanceFlags(quick, false), []);
  const stock = [year(2024, { revenue: 365, inventory: 80 }), year(2025, { revenue: 365, inventory: 100 }), year(2026, { revenue: 365, inventory: 130 })];
  assert.match(balanceFlags(stock, false)[0].text, /Inventory now covers 130 days of sales, up from 80/);
  assert.deepEqual(balanceFlags(slow.slice(1), false), []);
  assert.deepEqual(balanceFlags(slow, true), []);
});

test('governanceFlags: two years of announcements and promoter selling', () => {
  const news = [
    { date: '2026-08-12', desc: 'Resignation of Statutory Auditor', text: '' },
    { date: '2023-01-01', desc: 'Defaults on Payment of Interest/Principal', text: '' },
    { date: '2026-02-01', desc: 'Resignation', text: 'Resignation of M/s X as Internal Auditors' },
    { date: '2026-03-01', desc: 'Delay/default in the payment of fines/penalties/dues etc. to authority', text: '' },
  ];
  const flags = governanceFlags(news, [55, 56, 57, 58, 59], '2026-10-17');
  assert.deepEqual(flags.map((f) => f.text), ['Statutory auditor resigned (Aug 2026)']);
  const selling = governanceFlags([], [50, 52, 54, 56, 58], '2026-10-17');
  assert.match(selling[0].text, /Promoters cut their stake from 58.0% to 50.0% in a year/);
  // Meeting the 25% minimum public shareholding isn't selling out.
  assert.deepEqual(governanceFlags([], [74.9, 80, 85, 90, 95], '2026-10-17'), []);
  assert.equal(promoterChange([50, 52, 54, 56, 58]), -8);
  assert.equal(promoterChange([50, 52]), null);
});

test('regulatoryFlags and roce', () => {
  const lists = new Map([['BAD', 'Graded Surveillance Measure Stage I']]);
  assert.match(regulatoryFlags('BAD', lists)[0].text, /NSE surveillance: Graded/);
  assert.deepEqual(regulatoryFlags('GOOD', lists), []);
  assert.equal(roce([year(2025, { ebit: 10, totalAssets: 100, currentLiabilities: 20 }), year(2026, { ebit: 30, totalAssets: 200, currentLiabilities: 50 })]), 20);
  assert.equal(roce([year(2026, { ebit: 30 })]), null);
});

test('dividendYield sums the last year, skipping dividends before a price break', () => {
  const divs = [{ date: '2025-09-01', amount: 99 }, { date: '2026-01-10', amount: 5 }, { date: '2026-07-10', amount: 5 }];
  assert.equal(dividendYield(divs, '2026-10-16', '2025-10-16', 200), 5);
  assert.equal(dividendYield(divs, '2026-10-16', '2026-05-01', 200), 2.5);
});

// ---------- FII / DII flows ----------

test('parseNsdlMonthly reads the equity column and marks the month in progress', () => {
  const text = 'Calendar Year INR Crores Equity Debt January -35962 -7308 60 February 22615 5380 4772 October ** -52100 3387 -771 Total - 2026 -312402';
  assert.deepEqual(parseNsdlMonthly(text, 2026), [
    { month: '2026-01', fpi: -35962 },
    { month: '2026-02', fpi: 22615 },
    { month: '2026-10', fpi: -52100, partial: true },
  ]);
});

test('parseNseFlows and upsertDay', () => {
  const rows = [
    { category: 'DII', date: '16-Oct-2026', netValue: '-3661.28' },
    { category: 'FII/FPI', date: '16-Oct-2026', netValue: '1165.92' },
  ];
  const iso = (s: string) => (s === '16-Oct-2026' ? '2026-10-16' : '');
  const day = parseNseFlows(rows, iso)!;
  assert.deepEqual(day, { date: '2026-10-16', fii: 1165.92, dii: -3661.28 });
  assert.equal(parseNseFlows([{ category: 'DII', date: '16-Oct-2026', netValue: '1' }], iso), null);
  const history = [{ date: '2026-10-15', fii: 1, dii: 1 }, { date: '2026-10-16', fii: 0, dii: 0 }];
  assert.deepEqual(upsertDay(history, day).map((d) => d.fii), [1, 1165.92]);
  assert.equal(upsertDay(history, day, 1).length, 1);
});

test('fpiTrend reads the last three months', () => {
  const months = [-10, 20, -5, -30, -40, 10].map((fpi, i) => ({ month: `2026-0${i + 1}`, fpi }));
  assert.deepEqual(fpiTrend(months), { direction: 'selling', last3: -60, sellingMonths: 4, months: 6 });
  assert.equal(fpiTrend([{ month: '2026-01', fpi: 5 }])!.direction, 'buying');
  assert.equal(fpiTrend([]), null);
});

test('holdingChange and movers', () => {
  const h = holdingChange([['2026-06-30', [10, 5]], ['2026-09-30', [8.5, 6.25]]])!;
  assert.deepEqual(h, { fii: 8.5, dii: 6.25, fiiChange: -1.5, diiChange: 1.25, asOf: '2026-09-30' });
  assert.equal(holdingChange([['2026-09-30', [8, 6]]])!.fiiChange, null);
  const list = [
    stock({ symbol: 'A', fiiChange: -2, diiChange: 1 }),
    stock({ symbol: 'B', fiiChange: -0.5, diiChange: 3 }),
    stock({ symbol: 'C', fiiChange: 1, diiChange: -1 }),
    stock({ symbol: 'D', fiiChange: null, diiChange: null }),
  ];
  assert.deepEqual(movers(list, 'fii-cut').map((s) => s.symbol), ['A', 'B']);
  assert.deepEqual(movers(list, 'fii-added').map((s) => s.symbol), ['C']);
  assert.deepEqual(movers(list, 'dii-added').map((s) => s.symbol), ['B', 'A']);
  assert.deepEqual(movers(list, 'fii-cut', 1).map((s) => s.symbol), ['A']);
});

// ---------- Long-term score ----------

const fyear = (y: number, o: Omit<Annual, 'year'>): Annual => ({ year: `${y}-03-31`, ...o });

test('fundamentals: ROCE, margins, growth, cash, valuation figures', () => {
  const years = [
    fyear(2023, { revenue: 1000, ebit: 200, totalAssets: 1200, currentLiabilities: 200, netIncome: 150, cfo: 140, fcf: 100, shares: 100, equity: 900 }),
    fyear(2024, { revenue: 1100, ebit: 220, totalAssets: 1300, currentLiabilities: 200, netIncome: 160, cfo: 170, fcf: -10, shares: 100 }),
    fyear(2025, { revenue: 1210, ebit: 250, totalAssets: 1400, currentLiabilities: 200, netIncome: 180, cfo: 180, fcf: 120, shares: 100 }),
    fyear(2026, { revenue: 1331, ebit: 270, totalAssets: 1500, currentLiabilities: 250, netIncome: 200, cfo: 190, fcf: 130, shares: 110, equity: 1000, interest: 10, currentAssets: 500, dividendsPaid: -40 }),
  ];
  const f = fundamentals(years, 4000)!;
  assert.equal(f.span, 'FY23–FY26');
  assert.deepEqual(f.roce, [20, 20, 20.8, 21.6]);
  assert.deepEqual(f.margin, [20, 20, 20.7, 20.3]);
  assert.equal(f.revenueCagr, 10);
  assert.equal(f.roe, 20);
  assert.equal(f.interestCover, 27);
  assert.equal(f.currentRatio, 2);
  assert.equal(f.cashConversion, Math.round((540 / 540) * 100) / 100);
  assert.deepEqual([f.fcfPositive, f.fcfYears], [3, 4]);
  assert.equal(f.pb, 4);
  assert.equal(f.dividendYield, 1);
  assert.equal(f.dilution, 10);
  assert.equal(fundamentals([], 1), null);
});

test('scale runs either way and clamps', () => {
  assert.equal(scale(15, 8, 22), 5);
  assert.equal(scale(8, 20, 8), 10);
  assert.equal(scale(30, 20, 8), 0);
  assert.equal(scale(14, 20, 8), 5);
});

test('scoreStock: a compounder at a fair price scores well, with reasons', () => {
  const fund = fundamentals(
    [2023, 2024, 2025, 2026].map((y, i) =>
      fyear(y, { revenue: 1000 * 1.15 ** i, ebit: 250 * 1.15 ** i, totalAssets: 1000, currentLiabilities: 100, netIncome: 180 * 1.18 ** i, cfo: 190 * 1.18 ** i, fcf: 150, shares: 100, equity: 1000, currentAssets: 400, dividendsPaid: -30 }),
    ),
    2000,
  );
  const s = scoreStock({ pe: 10, de: 0.05, sector: 'Industrials', promoter: 65, promoterChange: 0.5, fund });
  assert.ok(s.total >= 8, `total ${s.total}`);
  assert.equal(s.band, 'strong');
  const q = s.pillars.find((p) => p.key === 'quality')!;
  assert.match(q.why, /ROCE averaged \d+% over FY23–FY26 \(15%\+ in 4 of 4 years\): high, lasting returns/);
  assert.match(s.pillars.find((p) => p.key === 'value')!.why, /PE 10.0; P\/B 2.0, so PE × P\/B is 20 \(Graham’s ceiling is 22.5, met\)/);
  assert.equal(s.pillars.reduce((n, p) => n + p.weight, 0).toFixed(2), '1.00');
});

test('scoreStock: weak figures score low; missing pillars are left out, not zeroed', () => {
  const weak = scoreStock({ pe: 19.5, de: 0.49, sector: 'Industrials', promoter: 41, promoterChange: -4, fund: null });
  assert.ok(weak.total < 5, `total ${weak.total}`);
  assert.equal(weak.pillars.find((p) => p.key === 'quality')!.score, null);
  // A lender isn't marked down for its cash flow.
  const bank = scoreStock({ pe: 10, de: 0.1, sector: 'Financial Services', promoter: 60, promoterChange: 0, fund: null });
  assert.equal(bank.pillars.find((p) => p.key === 'cash')!.score, null);
  assert.match(bank.pillars.find((p) => p.key === 'cash')!.why, /financial companies/);
  assert.deepEqual([band(8), band(6.5), band(5), band(4.9)], ['strong', 'good', 'fair', 'weak']);
});

// ---------- Google searches ----------

test('searchTerm strips the framing words', () => {
  assert.equal(searchTerm('Suzlon share price today'), 'suzlon');
  assert.equal(searchTerm('hdfc bank share'), 'hdfc bank');
  assert.equal(searchTerm('bse share price'), 'bse');
  assert.equal(searchTerm('l&t share price'), 'l&t');
});

test('matchQuery finds the stock a search means', () => {
  const index = buildIndex([
    { symbol: 'RELIANCE', name: 'Reliance Industries', marketCap: 200 },
    { symbol: 'RPOWER', name: 'Reliance Power', marketCap: 10 },
    { symbol: 'SBIN', name: 'State Bank of India', marketCap: 70 },
    { symbol: 'BSE', name: 'BSE', marketCap: 5 },
    { symbol: 'LT', name: 'Larsen & Toubro', marketCap: 50 },
    { symbol: 'TATAELXSI', name: 'Tata Elxsi', marketCap: 4 },
    { symbol: 'TATASTEEL', name: 'Tata Steel', marketCap: 20 },
    { symbol: 'VEDL', name: 'Vedanta', marketCap: 9 },
    { symbol: 'VAML', name: 'Vedanta Aluminium Metal', marketCap: 12 },
  ]);
  const sym = (q: string) => {
    const m = matchQuery(q, index);
    return m.kind === 'stock' ? m.stock.symbol : m.kind;
  };
  assert.equal(sym('reliance share price'), 'RELIANCE');
  assert.equal(sym('sbi share price'), 'SBIN');
  assert.equal(sym('bse share price'), 'BSE');
  assert.equal(sym('l&t share price'), 'LT');
  assert.equal(sym('tata elxsi share price'), 'TATAELXSI');
  assert.equal(sym('tata share price'), 'TATASTEEL');
  assert.equal(sym('vedanta share price'), 'VEDL');
  assert.equal(sym('nifty share price'), 'index');
  assert.equal(sym('sensex today'), 'index');
  assert.equal(sym('nse share price'), 'index');
  assert.equal(sym('tesla share price'), 'none');
});

// ---------- ETFs ----------

test('categorize ETFs by NSE group and index', () => {
  assert.equal(categorize('EQUITY', 'Nifty 50'), 'broad');
  assert.equal(categorize('EQUITY', 'Nifty Next 50'), 'broad');
  assert.equal(categorize('EQUITY', 'Nifty Midcap 150 Index'), 'broad');
  assert.equal(categorize('EQUITY', 'SENSEX'), 'broad');
  assert.equal(categorize('EQUITY', 'Nifty Bank'), 'sector');
  assert.equal(categorize('EQUITY', 'Nifty India Consumption Index'), 'sector');
  assert.equal(categorize('EQUITY', 'Nifty50 Value 20'), 'factor');
  assert.equal(categorize('EQUITY', 'Nifty200 Momentum 30'), 'factor');
  assert.equal(categorize('EQUITY', 'Nifty50 Equal Weight'), 'factor');
  assert.equal(categorize('COMMODITY', 'GOLD'), 'gold');
  assert.equal(categorize('COMMODITY', 'SILVER'), 'silver');
  assert.equal(categorize('DEBT', 'GSECS/GILT'), 'debt');
  assert.equal(categorize('GLOBAL INDICES', 'GLOBAL INDICES'), 'international');
  assert.equal(categorize('Hybrid', 'Equity/Debt'), 'hybrid');
});

test('fund house, index key, premium and traded value', () => {
  assert.equal(fundHouse('NIPINDETFNIFTYBEES'), 'Nippon India');
  assert.equal(fundHouse('MIRAEAMC - MAFANG'), 'Mirae Asset');
  assert.equal(fundHouse('UNKNOWNETF'), '');
  assert.equal(indexKey('Nifty Private Bank Index'), indexKey('NIFTY PRIVATE BANK'));
  assert.equal(indexKey('Nifty Metal Total Return Index'), indexKey('NIFTY METAL'));
  assert.equal(premium(120.2, 119.6557), 0.45);
  assert.equal(premium(100, null), null);
  const bars = [10, 20, 30].map((v, i) => ({ date: `2026-10-1${i}`, low: v, close: v, volume: 100 }));
  assert.equal(tradedValue(bars), 2000);
  assert.equal(tradedValue(bars, 1), 3000);
  assert.equal(tradedValue([{ date: '2026-10-10', low: 1, close: 1 }]), null);
});
