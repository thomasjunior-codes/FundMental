import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowsAgeDays, mergeDays, parseMoneycontrolFlows } from '../src/lib/flows.ts';
import { futureProofScore, harmonic, topValueFuture } from '../src/lib/futureproof.ts';
import {
  addBuy,
  buildReference,
  cleanSymbol,
  editHolding,
  fmtMoney,
  insights,
  mergeImport,
  parseHoldings,
  parseImport,
  positive,
  resolve,
  searchSecurities,
  totals,
  type Holding,
} from '../src/lib/portfolio.ts';
import { scoreStock } from '../src/lib/score.ts';
import type { Fundamentals, Snapshot, Stock } from '../src/lib/types.ts';

const fund = (o: Partial<Fundamentals> = {}): Fundamentals => ({
  span: 'FY23–FY26', years: 4, roce: [22, 22, 22, 22], margin: [15, 15, 15, 15], roe: 18, revenueCagr: 12, profitCagr: 14,
  interestCover: 25, currentRatio: 2, cashConversion: 1, fcfPositive: 4, fcfYears: 4, pb: 1.5, dividendYield: 2, dilution: 0, ...o,
});

function stock(symbol: string, o: Partial<Stock> = {}, f: Fundamentals | null = fund()): Stock {
  const s: Stock = {
    symbol, name: `${symbol} Ltd`, sector: 'Technology', industry: 'Software', pe: 10, de: 0.1, marketCap: 1e11,
    close: 100, low52: 50, low26: 60, low4: 90, sma200: 95, promoter: 55, promoterChange: 0, roce: 20, divYield: 2,
    financialsChecked: true, fii: null, dii: null, fiiChange: null, diiChange: null, fund: f, priceDate: '2026-11-20', chg1d: 0.01, ...o,
  };
  s.score = scoreStock({ ...s, fund: f });
  return s;
}

function snapshot(stocks: Stock[], extra: Partial<Snapshot> = {}): Snapshot {
  return {
    generatedAt: '2026-11-20T10:00:00Z', asOf: '2026-11-20',
    criteria: { maxPE: 20, maxDE: 0.5, minPromoter: 25, maxPromoter: 75 },
    counts: { universe: 100, peOk: 50, deMissing: 0, deOk: 40, promoterOk: 30, passed: stocks.length },
    stocks, excluded: [], etfs: [], trends: null, flows: { monthly: null, daily: [] },
    macro: {
      usdinr: { dates: [], values: [] }, gold: { dates: [], values: [] }, repo: { current: 5.5, history: [] },
      niftyValuation: { dates: ['2026-11-20'], pe: [21], pb: [3.4], dy: [1.3] }, nifty: null, vix: { dates: [], values: [] }, brent: { dates: [], values: [] },
    },
    ...extra,
  };
}

// ---------- Moneycontrol and daily flows ----------

const page = (rows: unknown[]) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { FiiDiiChartData: { fiiDiiChartData: rows } } } })}</script></html>`;

test('parseMoneycontrolFlows reads the cash-market FII and DII figures, oldest first, and skips bad rows', () => {
  const days = parseMoneycontrolFlows(
    page([
      { date: '2026-11-20', fiiCM: '10,308.42', diiCM: '-4,859.80' },
      { date: '2026-11-19', fiiCM: '7,411.41', diiCM: '-1,356.57' },
      { date: 'soon', fiiCM: '1', diiCM: '2' },
      { date: '2026-11-18', fiiCM: '', diiCM: '5' },
      { date: '2026-11-17', diiCM: '5' },
    ]),
  );
  assert.deepEqual(days, [
    { date: '2026-11-19', fii: 7411.41, dii: -1356.57 },
    { date: '2026-11-20', fii: 10308.42, dii: -4859.8 },
  ]);
});

test('parseMoneycontrolFlows returns nothing for a page without the data', () => {
  assert.deepEqual(parseMoneycontrolFlows('<html>Access denied</html>'), []);
  assert.deepEqual(parseMoneycontrolFlows('<script id="__NEXT_DATA__">{not json</script>'), []);
});

test('mergeDays fills missing days, refreshes the last few, and leaves older saved days alone', () => {
  const saved = [
    { date: '2026-11-01', fii: 1, dii: 1 },
    { date: '2026-11-19', fii: 2, dii: 2 },
  ];
  const extra = [
    { date: '2026-11-01', fii: 999, dii: 999 },
    { date: '2026-11-19', fii: 5, dii: 5 },
    { date: '2026-11-20', fii: 6, dii: 6 },
  ];
  assert.deepEqual(mergeDays(saved, extra, '2026-11-22'), [
    { date: '2026-11-01', fii: 1, dii: 1 },
    { date: '2026-11-19', fii: 5, dii: 5 },
    { date: '2026-11-20', fii: 6, dii: 6 },
  ]);
  assert.equal(flowsAgeDays(saved, '2026-11-22'), 3);
  assert.equal(flowsAgeDays([], '2026-11-22'), null);
});

// ---------- Future-proof ----------

test('futureProofScore needs quality and growth, and reweights missing pillars', () => {
  const good = stock('A');
  const s = futureProofScore(good.score);
  assert.ok(s != null && s > 7, `got ${s}`);
  assert.equal(futureProofScore(stock('B', {}, null).score), null);
  assert.equal(futureProofScore(undefined), null);
});

test('harmonic mean punishes imbalance', () => {
  assert.equal(harmonic(0, 9), 0);
  assert.ok(harmonic(9, 5) < 7);
  assert.equal(harmonic(7, 7), 7);
});

test('topValueFuture ranks strong, cheap businesses first and drops weak or one-off ones', () => {
  const strong = stock('STRONG');
  const dear = stock('DEAR', { pe: 19.5 }, fund({ pb: 2.4 }));
  const weak = stock('WEAK', {}, fund({ roce: [6, 6, 6, 6], revenueCagr: 0, profitCagr: -3, cashConversion: 0.4, fcfPositive: 0 }));
  const oneOff = stock('ONEOFF', { peNote: 'one-off gain' });
  const { picks } = topValueFuture([dear, weak, oneOff, strong], 8);
  assert.equal(picks[0].stock.symbol, 'STRONG');
  assert.ok(!picks.some((p) => p.stock.symbol === 'WEAK' || p.stock.symbol === 'ONEOFF'));
  assert.ok(picks[0].reasons.length > 0 && picks[0].reasons.length <= 4);
  assert.ok(picks[0].total <= Math.min(10, Math.max(picks[0].value, picks[0].future)));
});

// ---------- Holdings ----------

test('cleanSymbol and positive tidy what people type', () => {
  assert.equal(cleanSymbol(' tcs.ns '), 'TCS');
  assert.equal(cleanSymbol('NSE: m&m'), 'M&M');
  assert.equal(cleanSymbol('bajaj-auto'), 'BAJAJ-AUTO');
  assert.equal(cleanSymbol('not a symbol!'), '');
  assert.equal(positive('1,250.50'), 1250.5);
  assert.equal(positive('₹ 99'), 99);
  assert.equal(positive(''), undefined);
  assert.equal(positive('0'), undefined);
  assert.equal(positive('-4'), undefined);
  assert.equal(positive('abc'), undefined);
});

test('a holding needs only a security; quantity and price are optional', () => {
  const list = addBuy([], { symbol: 'TCS' });
  assert.deepEqual(list, [{ symbol: 'TCS' }]);
  assert.deepEqual(addBuy(list, { symbol: 'INFY', quantity: 10 }), [{ symbol: 'TCS' }, { symbol: 'INFY', quantity: 10 }]);
});

test('buying the same security again adds quantity and weights the average price', () => {
  const once = addBuy([], { symbol: 'TCS', quantity: 10, avgPrice: 3000 });
  const twice = addBuy(once, { symbol: 'TCS', quantity: 30, avgPrice: 3400 });
  assert.deepEqual(twice, [{ symbol: 'TCS', quantity: 40, avgPrice: 3300 }]);
  // A figure given later fills a gap rather than replacing what's there.
  assert.deepEqual(addBuy([{ symbol: 'TCS' }], { symbol: 'TCS', quantity: 5 }), [{ symbol: 'TCS', quantity: 5 }]);
  assert.deepEqual(addBuy([{ symbol: 'TCS', quantity: 5, avgPrice: 100 }], { symbol: 'TCS' }), [{ symbol: 'TCS', quantity: 5, avgPrice: 100 }]);
});

test('editHolding replaces both figures, and a blank one clears it', () => {
  const list: Holding[] = [{ symbol: 'TCS', quantity: 10, avgPrice: 3000 }, { symbol: 'INFY' }];
  assert.deepEqual(editHolding(list, 'TCS', { quantity: 12 }), [{ symbol: 'TCS', quantity: 12 }, { symbol: 'INFY' }]);
});

test('parseHoldings drops bad rows and merges repeats', () => {
  const list = parseHoldings({ holdings: [{ symbol: 'tcs', quantity: '5' }, { symbol: '', quantity: 2 }, { symbol: 'TCS', quantity: 5, avgPrice: 'x' }, 'junk', { symbol: 'ITC', quantity: -1 }] });
  assert.deepEqual(list, [{ symbol: 'TCS', quantity: 10 }, { symbol: 'ITC' }]);
  assert.deepEqual(parseHoldings(null), []);
  assert.deepEqual(parseHoldings('x'), []);
});

test('parseImport reads lines from a broker paste, with or without a header, and JSON exports', () => {
  assert.deepEqual(parseImport('Symbol,Qty,Avg\nTCS,10,3,450.5\n'), [{ symbol: 'TCS', quantity: 10, avgPrice: 3 }]);
  assert.deepEqual(parseImport('Instrument\tQty\tAvg\nINFY\t5\t1400\nHDFCBANK\nITC  20  410.25'), [
    { symbol: 'INFY', quantity: 5, avgPrice: 1400 },
    { symbol: 'HDFCBANK' },
    { symbol: 'ITC', quantity: 20, avgPrice: 410.25 },
  ]);
  assert.deepEqual(parseImport(JSON.stringify({ holdings: [{ symbol: 'TCS', quantity: 2 }] })), [{ symbol: 'TCS', quantity: 2 }]);
  assert.deepEqual(parseImport('   '), []);
});

test('mergeImport overwrites a security already held instead of doubling it', () => {
  const list: Holding[] = [{ symbol: 'TCS', quantity: 10, avgPrice: 3000 }];
  assert.deepEqual(mergeImport(list, [{ symbol: 'TCS', quantity: 10, avgPrice: 3000 }, { symbol: 'ITC' }]), [{ symbol: 'TCS', quantity: 10, avgPrice: 3000 }, { symbol: 'ITC' }]);
});

// ---------- Valuing holdings ----------

const ref = buildReference(
  [['TCS', 'Tata Consultancy Services', 1400000], ['RELIANCE', 'Reliance Industries', 1800000], ['ZZZ', 'Zed Ltd', 10]],
  { at: '2026-11-21T00:00:00Z', date: '2026-11-20', rows: [['TCS', 3000, 28, 1.5, '2026-11-20'], ['RELIANCE', 2400, 24, -0.5, '2026-11-20'], ['ZZZ', 10, null, null, '2026-11-20'], ['NIFTYBEES', 260, null, 0.2, '2026-11-20']] },
);

test('resolve values holdings from the screen, from quotes, and says what it cannot find', () => {
  const snap = snapshot([stock('INFY', { close: 1500, chg1d: 0.02 })]);
  const rows = resolve(
    [{ symbol: 'INFY', quantity: 10, avgPrice: 1000 }, { symbol: 'TCS', quantity: 2, avgPrice: 2800 }, { symbol: 'RELIANCE' }, { symbol: 'NOPE' }],
    snap,
    ref,
  );
  const by = Object.fromEntries(rows.map((r) => [r.holding.symbol, r]));
  assert.equal(by.INFY.kind, 'screen');
  assert.equal(by.INFY.value, 15000);
  assert.equal(by.INFY.pnl, 5000);
  assert.equal(by.INFY.pnlPct, 0.5);
  assert.equal(by.TCS.kind, 'equity');
  assert.equal(by.TCS.price, 3000);
  assert.equal(by.TCS.value, 6000);
  assert.equal(by.TCS.pe, 28);
  assert.equal(by.RELIANCE.value, null);
  assert.equal(by.RELIANCE.price, 2400);
  assert.equal(by.NOPE.kind, 'unknown');
  assert.equal(by.NOPE.price, null);
  assert.ok(Math.abs((by.INFY.weight as number) - 15000 / 21000) < 1e-9);
  assert.equal(by.RELIANCE.weight, null);
});

test('resolve takes a quote newer than the data file’s price, and keeps the file’s when it is newer', () => {
  const snap = snapshot([stock('TCS', { close: 2900, priceDate: '2026-11-13' }), stock('ITC', { close: 400, priceDate: '2026-11-21' })]);
  const rows = resolve([{ symbol: 'TCS' }, { symbol: 'ITC' }], snap, ref);
  assert.equal(rows[0].price, 3000);
  assert.equal(rows[1].price, 400);
});

test('totals count only holdings with a quantity and a price, and profit only where a cost is known', () => {
  const snap = snapshot([stock('INFY', { close: 1500, chg1d: 0 })]);
  const t = totals(resolve([{ symbol: 'INFY', quantity: 10, avgPrice: 1000 }, { symbol: 'TCS', quantity: 2 }, { symbol: 'ITC' }], snap, ref));
  assert.equal(t.value, 21000);
  assert.equal(t.valued, 2);
  assert.equal(t.invested, 10000);
  assert.equal(t.investedValue, 15000);
  assert.equal(t.pnl, 5000);
  assert.equal(t.pnlPct, 0.5);
  assert.equal(t.withCost, 1);
});

test('fmtMoney writes lakh and crore', () => {
  assert.equal(fmtMoney(52300), '₹52,300');
  assert.equal(fmtMoney(340000), '₹3.40 L');
  assert.equal(fmtMoney(12500000), '₹1.25 Cr');
  assert.equal(fmtMoney(-340000), '−₹3.40 L');
});

// ---------- Insights ----------

test('a portfolio of bare securities still gets insights, and asks for quantities to do more', () => {
  const snap = snapshot([stock('INFY')]);
  const items = insights(resolve([{ symbol: 'INFY' }, { symbol: 'TCS' }], snap, ref), snap);
  const titles = items.map((i) => i.title).join(' | ');
  assert.match(titles, /1 of 2 stocks pass the screen/);
  assert.match(titles, /Add quantities/);
  assert.match(titles, /Median PE/);
  assert.ok(!items.some((i) => /on what you paid/.test(i.title)));
});

test('insights flag concentration, red flags and profit', () => {
  const infy = stock('INFY', { close: 1000 });
  const snap = snapshot([infy], {
    excluded: [
      {
        symbol: 'BADCO', name: 'Bad Co', sector: 'Industrials', industry: '', pe: 12, de: 0.2, marketCap: 1e10, promoter: 50, promoterChange: 0,
        flags: [{ group: 'governance', text: 'Statutory auditor resigned (Mar 2026).' }], fund: fund(),
      },
    ],
  });
  const rows = resolve([{ symbol: 'INFY', quantity: 90, avgPrice: 800 }, { symbol: 'TCS', quantity: 1, avgPrice: 3000 }, { symbol: 'BADCO' }], snap, ref);
  const items = insights(rows, snap);
  const flagged = items.find((i) => /filtered out by the screen/.test(i.title));
  assert.equal(flagged?.tone, 'bad');
  assert.match(flagged?.text ?? '', /auditor resigned/i);
  assert.equal(items[0].tone, 'bad', 'red flags come first');
  const conc = items.find((i) => /Concentrated/.test(i.title));
  assert.ok(conc, 'INFY is 97% of the value');
  assert.match(conc?.text ?? '', /INFY is 9\d%/);
  const pnl = items.find((i) => /on what you paid/.test(i.title));
  assert.match(pnl?.title ?? '', /^Up /);
});

test('insights offer top picks the person does not hold', () => {
  const snap = snapshot([stock('INFY'), stock('WIPRO'), stock('HCLTECH'), stock('LTIM'), stock('TECHM')]);
  const items = insights(resolve([{ symbol: 'INFY' }], snap, ref), snap);
  const idea = items.find((i) => /don’t hold/.test(i.title));
  assert.ok(idea);
  assert.ok(!idea.symbols?.includes('INFY'));
});

test('searchSecurities finds by symbol, by name, and ranks the exact symbol first', () => {
  const snap = snapshot([stock('INFY', {}, fund())], { etfs: [{ symbol: 'NIFTYBEES', name: 'Nippon India ETF Nifty 50 BeES', fundHouse: 'Nippon', underlying: 'Nifty 50', category: 'broad', price: 260, inav: 260, premium: 0, return1y: 10, return30d: 1, offHigh: 2, vs200: 3, tradedValue: 1e8, indexPe: 21, indexPb: 3, indexDy: 1.3 }] });
  assert.equal(searchSecurities('tcs', snap, ref)[0].symbol, 'TCS');
  assert.equal(searchSecurities('tata cons', snap, ref)[0].symbol, 'TCS');
  assert.equal(searchSecurities('niftyb', snap, ref)[0].kind, 'etf');
  assert.equal(searchSecurities('INFY', snap, ref)[0].kind, 'screen');
  assert.deepEqual(searchSecurities('   ', snap, ref), []);
  assert.deepEqual(searchSecurities('qqqqqq', snap, ref), []);
});

// ---------- Portfolio file (dev server) ----------

import { mkdtempSync, readFileSync as readText } from 'node:fs';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { portfolioMiddleware, readPortfolio } from '../scripts/portfolioFile.ts';

test('portfolio file: GET is empty at first, PUT writes the file, GET returns it', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pf-')), 'data', 'portfolio.json');
  const mw = portfolioMiddleware(file);
  const call = (method: string, body?: unknown) =>
    new Promise<{ code: number; json: any }>((ok) => {
      const req: any = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
      req.url = '/api/portfolio';
      req.method = method;
      const res: any = {
        statusCode: 200,
        setHeader() {},
        end(s: string) {
          ok({ code: res.statusCode, json: JSON.parse(s) });
        },
      };
      void mw(req, res, () => ok({ code: 404, json: null }));
    });
  const first = await call('GET');
  assert.equal(first.json.file, null);
  const put = await call('PUT', { holdings: [{ symbol: 'TCS', quantity: 3 }] });
  assert.equal(put.code, 200);
  assert.deepEqual((readPortfolio(file) as any).holdings, [{ symbol: 'TCS', quantity: 3 }]);
  assert.match(readText(file, 'utf8'), /"app": "FundMental"/);
  const got = await call('GET');
  assert.equal(got.json.file.holdings[0].symbol, 'TCS');
  assert.equal((await call('PUT', { holdings: 'nope' })).code, 400);
});
