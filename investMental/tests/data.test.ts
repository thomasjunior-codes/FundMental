import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanHistory } from '../src/data/clean.ts';
import { alignAsOf, buildAsset } from '../src/data/panel.ts';
import { decodeEntities, parseFeed } from '../src/data/rss.ts';
import { dropIncompleteBar, parseChart } from '../src/data/yahoo.ts';
import { drawdownSeries, performance, periodReturns, tradeStats } from '../src/fund/report.ts';
import { indicators, rollingMean } from '../src/signals/indicators.ts';
import type { History, NavRow, Trade } from '../src/types.ts';
import { hash01, lastIndexAtOrBefore, ranks, spearman, zscore } from '../src/util.ts';
import { weekdays } from './helpers.ts';

function history(closes: number[], symbol = 'X.NS', tz = 'Asia/Kolkata', start = '2020-01-06'): History {
  const dates = weekdays(start, closes.length);
  return { symbol, tz, dates, open: closes, high: closes, low: closes, close: closes, adj: closes, volume: closes.map(() => 1000), dividends: [], splits: [] };
}

test('cleanHistory drops a few bad bars but keeps real moves', () => {
  const c = Array.from({ length: 40 }, (_, i) => 100 + i * 0.2);
  const bad = [...c];
  bad[20] = 10;
  bad[21] = 10.5;
  const r = cleanHistory(history(bad));
  assert.equal(r.history.dates.length, 38);
  assert.ok(r.history.close.every((x) => x > 90));
  assert.match(r.notes[0], /dropped 2 bad bars/);
  // A real 8% fall in a day stays.
  const real = [...c];
  for (let i = 20; i < 40; i++) real[i] *= 0.92;
  assert.equal(cleanHistory(history(real)).history.dates.length, 40);
  // A clean series is returned untouched.
  const h = history(c);
  assert.equal(cleanHistory(h).history, h);
});

test('cleanHistory cuts the history before an unadjusted split', () => {
  const c = [...Array.from({ length: 30 }, () => 1000), ...Array.from({ length: 30 }, () => 500)];
  const r = cleanHistory(history(c));
  assert.equal(r.history.dates.length, 30);
  assert.ok(r.history.close.every((x) => x === 500));
  assert.match(r.notes[0], /history before .* dropped/);
});

test('parseChart builds a history, merges repeated dates, and reads dividends and splits', () => {
  const day = 86_400;
  const t0 = Date.UTC(2026, 10, 2, 3, 45) / 1000; // 09:15 IST on 2 Nov 2026
  const json = {
    chart: {
      result: [
        {
          meta: { gmtoffset: 19_800, exchangeTimezoneName: 'Asia/Kolkata' },
          timestamp: [t0, t0 + day, t0 + day + 60, t0 + 2 * day],
          indicators: {
            quote: [{ open: [100, 101, 101, null], close: [101, 102, 103, 104], high: [102, 103, 104, 105], low: [99, 100, 100, 103], volume: [10, 20, 30, 40] }],
            adjclose: [{ adjclose: [100.5, 101.5, 102.5, 103.5] }],
          },
          events: { dividends: { a: { amount: 5, date: t0 + day } }, splits: { b: { date: t0, numerator: 2, denominator: 1 } } },
        },
      ],
    },
  };
  const h = parseChart('X.NS', json)!;
  assert.deepEqual(h.dates, ['2026-11-02', '2026-11-03'], 'the bar with no open is skipped, the repeat replaces the first');
  assert.equal(h.close[1], 103);
  assert.equal(h.adj[1], 102.5);
  assert.deepEqual(h.dividends, [{ date: '2026-11-03', amount: 5 }]);
  assert.deepEqual(h.splits, [{ date: '2026-11-02', ratio: 2 }]);
  assert.equal(parseChart('X', { chart: { result: null } }), null);
});

test("an Indian bar for today is dropped until the close has settled, but other markets' bars are kept", () => {
  // 10:00 IST on 27 Nov 2026 = 04:30 UTC; 17:00 IST = 11:30 UTC.
  const during = new Date('2026-11-27T04:30:00Z');
  const after = new Date('2026-11-27T11:30:00Z');
  const h = history([100, 101, 102], 'X.NS', 'Asia/Kolkata', '2026-11-25');
  assert.equal(h.dates.at(-1), '2026-11-27');
  assert.equal(dropIncompleteBar(h, during).dates.length, 2);
  assert.equal(dropIncompleteBar(h, after).dates.length, 3);
  const us = history([100, 101, 102], '^GSPC', 'America/New_York', '2026-11-25');
  assert.equal(dropIncompleteBar(us, during).dates.length, 3);
});

test('foreign series line up on the previous day, Indian ones on the same day', () => {
  const master = ['2026-11-02', '2026-11-03', '2026-11-04'];
  const h: History = { ...history([10, 20, 30], '^GSPC', 'America/New_York', '2026-11-02'), dates: ['2026-11-02', '2026-11-03', '2026-11-04'] };
  assert.deepEqual(alignAsOf(master, h, 'close', 'same'), [10, 20, 30]);
  const prior = alignAsOf(master, h, 'close', 'prior');
  assert.ok(Number.isNaN(prior[0]));
  assert.deepEqual(prior.slice(1), [10, 20]);
});

test('buildAsset forward-fills closes, marks non-trading days, and places dividends on trading days', () => {
  // 3 Nov is a market holiday (not in the calendar); the stock itself skips 4 Nov and 6 Nov.
  const master = ['2026-11-02', '2026-11-04', '2026-11-05', '2026-11-06'];
  const h: History = { ...history([100, 110], 'X.NS'), dates: ['2026-11-02', '2026-11-05'], dividends: [{ date: '2026-11-03', amount: 3 }], splits: [{ date: '2026-11-05', ratio: 2 }] };
  const a = buildAsset(master, { symbol: 'X', name: 'X Ltd', sector: 'Banks', cls: 'stock' }, h);
  assert.deepEqual(a.traded, [true, false, true, false]);
  assert.deepEqual(a.close, [100, 100, 110, 110]);
  assert.ok(Number.isNaN(a.open[1]));
  assert.deepEqual(a.div, [0, 3, 0, 0], 'a dividend dated on a closed day goes to the next trading day');
  assert.deepEqual(a.split, [1, 1, 2, 1]);
});

test('parseFeed reads RSS and Atom, decodes entities, and splits the Google News publisher off', () => {
  const rss = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[Sensex jumps 800 points as FIIs return &amp; crude cools - The Economic Times]]></title><link>https://x/1</link><pubDate>Mon, 30 Nov 2026 09:58:03 +0530</pubDate><description>&lt;p&gt;Markets rally&lt;/p&gt;</description></item>
    <item><title>RBI keeps repo rate unchanged</title><source url="https://rbi.org.in">RBI</source><link>https://x/2</link></item>
    <item><title></title></item>
  </channel></rss>`;
  const items = parseFeed(rss);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Sensex jumps 800 points as FIIs return & crude cools');
  assert.equal(items[0].source, 'The Economic Times');
  assert.equal(items[0].published, '2026-11-30T04:28:03.000Z');
  assert.equal(items[0].summary, 'Markets rally');
  assert.equal(items[1].source, 'RBI');
  const atom = `<feed><entry><title>Fed holds rates</title><link href="https://x/3"/><updated>2026-11-30T10:00:00Z</updated></entry></feed>`;
  assert.deepEqual(parseFeed(atom).map((i) => [i.title, i.link, i.published]), [['Fed holds rates', 'https://x/3', '2026-11-30T10:00:00.000Z']]);
  assert.deepEqual(parseFeed('<html>not a feed</html>'), []);
  assert.equal(decodeEntities('S&amp;P &#8377;5 &#x2019;'), 'S&P ₹5 ’');
});

test('indicators: averages, momentum, volatility and drawdown on a known series', () => {
  const close = Array.from({ length: 300 }, (_, i) => 100 * 1.001 ** i);
  const ind = indicators({ close, adj: close, volume: close.map(() => 1000) });
  assert.ok(Number.isNaN(ind.sma200[198]) && Number.isFinite(ind.sma200[199]));
  assert.ok(Math.abs(ind.sma50[100] - rollingMean(close, 50)[100]) < 1e-9);
  // 12-1 momentum: price 21 days ago over price 252 days ago.
  assert.ok(Math.abs(ind.mom121[290] - (close[269] / close[38] - 1)) < 1e-12);
  assert.ok(Math.abs(ind.mom61[290] - (close[269] / close[164] - 1)) < 1e-12);
  assert.ok(ind.vol60[290] < 1e-9, 'a steady climb has no volatility');
  assert.equal(ind.drawdown[290], 0);
  assert.ok(Math.abs(ind.adv20[50] - close[50] * 1000) < close[50] * 1000 * 0.03);
  const fall = [...close.slice(0, 280), ...Array.from({ length: 20 }, () => close[279] * 0.8)];
  const f = indicators({ close: fall, adj: fall, volume: fall.map(() => 1) });
  assert.ok(Math.abs(f.drawdown[299] + 0.2) < 1e-9);
});

test('helpers: hash01, ranks, spearman, zscore, date search', () => {
  assert.equal(hash01('a'), hash01('a'));
  assert.notEqual(hash01('a'), hash01('b'));
  const xs = Array.from({ length: 2000 }, (_, i) => hash01(`k${i}`));
  assert.ok(xs.every((x) => x >= 0 && x < 1));
  assert.ok(Math.abs(xs.reduce((a, b) => a + b, 0) / xs.length - 0.5) < 0.03);
  assert.deepEqual(ranks([10, 30, 20, 20]), [1, 4, 2.5, 2.5]);
  assert.ok(Math.abs(spearman([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]) - 1) < 1e-12);
  const z = zscore([1, 2, 3, NaN, 1000]);
  assert.ok(Number.isNaN(z[3]) && z[4] <= 3 + 1e-12, 'clipped at 3');
  assert.deepEqual(zscore([5, 5, 5]), [0, 0, 0]);
  const d = ['2026-01-01', '2026-01-05', '2026-01-09'];
  assert.equal(lastIndexAtOrBefore(d, '2026-01-05'), 1);
  assert.equal(lastIndexAtOrBefore(d, '2026-01-05', true), 0);
  assert.equal(lastIndexAtOrBefore(d, '2025-12-31'), -1);
});

const rows = (navs: number[], benches: number[], start = '2025-01-02'): NavRow[] => {
  const dates = weekdays(start, navs.length);
  return navs.map((nav, i) => ({ date: dates[i], nav, cash: 0, exposure: 1, bench: benches[i] }));
};

test('performance: returns, drawdown, beta and capture against the index fund', () => {
  const bench = Array.from({ length: 500 }, (_, i) => 100 * (1 + 0.0004 * i + 0.01 * Math.sin(i / 5)));
  // A fund that is exactly the index fund has beta 1, captures everything, and does not beat it.
  const same = performance(rows(bench, bench))!;
  assert.ok(Math.abs(same.beta! - 1) < 1e-9);
  assert.ok(Math.abs(same.upCapture! - 1) < 1e-9 && Math.abs(same.downCapture! - 1) < 1e-9);
  assert.equal(same.excess, 0);
  assert.ok(same.years > 1.9 && same.fund.cagr! > 0);
  // A fund that ends 20% above has a positive excess and a smaller drawdown if it falls less.
  const better = bench.map((x, i) => x * (1 + 0.2 * (i / 499)));
  const p = performance(rows(better, bench))!;
  assert.ok(p.excess > 0.15 && p.excess < 0.25);
  assert.ok(performance(rows([100], [100])) === null);
  assert.deepEqual(drawdownSeries([100, 120, 90, 130]).map((x) => Math.round(x * 1000) / 1000), [0, 0, -0.25, 0]);
  // Under a year, no annualised figure.
  assert.equal(performance(rows(bench.slice(0, 100), bench.slice(0, 100)))!.fund.cagr, null);
});

test('periodReturns chain together and the first period is flagged as partial', () => {
  const nav = Array.from({ length: 120 }, (_, i) => 100 * 1.001 ** i);
  const r = rows(nav, nav, '2026-01-15');
  const months = periodReturns(r, 'month');
  assert.equal(months[0].label, '2026-01');
  assert.equal(months[0].partial, true);
  assert.equal(months[1].partial, false);
  const compounded = months.reduce((x, m) => x * (1 + m.fund), 1);
  assert.ok(Math.abs(compounded - nav.at(-1)! / nav[0]) < 1e-9);
});

test('tradeStats: wins, losses, profit factor, charges and turnover', () => {
  const charges = { brokerage: 0, stt: 0, exchange: 0, sebi: 0, stamp: 0, gst: 0, dp: 0, total: 10 };
  const t = (id: number, side: 'BUY' | 'SELL', value: number, realized?: number): Trade => ({ id, date: '2026-01-01', decidedOn: '2025-12-31', symbol: `S${id}`, name: 'S', sector: 'X', side, qty: 1, price: value, value, charges, cash: 0, reason: '', tag: 'entry', realized, heldDays: realized == null ? undefined : 30 });
  const trades = [t(1, 'BUY', 1000), t(2, 'SELL', 1200, 150), t(3, 'SELL', 900, -50), t(4, 'SELL', 800, 50)];
  const s = tradeStats(trades, rows(Array(300).fill(100_000), Array(300).fill(100_000)));
  assert.equal(s.trades, 4);
  assert.equal(s.buys, 1);
  assert.equal(s.sells, 3);
  assert.equal(s.wins, 2);
  assert.equal(s.losses, 1);
  assert.ok(Math.abs(s.winRate! - 2 / 3) < 1e-12);
  assert.equal(s.avgWin, 100);
  assert.equal(s.avgLoss, -50);
  assert.equal(s.profitFactor, 4);
  assert.equal(s.realized, 150);
  assert.equal(s.charges, 40);
  assert.equal(s.avgHeldDays, 30);
  assert.equal(s.best?.id, 2);
  assert.equal(s.worst?.id, 3);
  assert.ok(s.turnover! > 0);
  assert.equal(tradeStats([], []).winRate, null);
});
