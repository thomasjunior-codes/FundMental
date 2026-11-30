import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FeedItem } from '../src/data/rss.ts';
import { buildBrain } from '../src/brain/brain.ts';
import { buildStockIndex, classify, sentiment } from '../src/brain/classify.ts';
import { detectEvents, forward, recordEvents, type Calendar, type EventRecord } from '../src/brain/events.ts';
import { buildFeatures, MIN_TRAIN, predict, skillAt, type SkillTest } from '../src/brain/forecast.ts';
import { groupStories, readNews, type RawItem } from '../src/brain/newsDesk.ts';
import { activeAt, overlayFromPlaybook, playbookAt, trustedEffect } from '../src/brain/playbook.ts';
import { CONFIG } from '../src/fund/config.ts';
import type { Meta } from '../src/types.ts';
import { hash01 } from '../src/util.ts';
import { panel, walk } from './helpers.ts';

const universe: Meta[] = [
  { symbol: 'RELIANCE', name: 'Reliance Industries Limited', sector: 'Oil Gas & Consumable Fuels', cls: 'stock' },
  { symbol: 'INFY', name: 'Infosys Limited', sector: 'Information Technology', cls: 'stock' },
  { symbol: 'SUPREMEIND', name: 'Supreme Industries Limited', sector: 'Chemicals', cls: 'stock' },
  { symbol: 'INDIANB', name: 'Indian Bank', sector: 'Financial Services', cls: 'stock' },
  { symbol: 'YESBANK', name: 'Yes Bank Limited', sector: 'Financial Services', cls: 'stock' },
];
const stocks = buildStockIndex(universe);
const item = (title: string, source = 'ET', extra: Partial<RawItem> = {}): RawItem => ({ title, link: '', source, published: '2026-11-30T05:00:00.000Z', summary: '', ...extra });
const cls = (title: string) => classify(item(title) as FeedItem, stocks);
const NOW = new Date('2026-11-30T06:00:00Z');

test('headlines: decisions are read as events, forecasts of decisions are not', () => {
  assert.ok(cls('RBI hikes repo rate by 25 bps').events.includes('rbi-hike'));
  assert.ok(cls('RBI cuts repo rate by 25 bps to 5.25%').events.includes('rbi-cut'));
  assert.ok(cls('RBI keeps repo rate unchanged at 5.5%').events.includes('rbi-hold'));
  for (const t of ['RBI likely to hike repo rate, poll shows', 'Economists expect RBI to cut repo rate this week', 'Ahead of RBI policy: what to expect on repo rate']) {
    const e = cls(t).events;
    assert.ok(!e.includes('rbi-hike') && !e.includes('rbi-cut') && !e.includes('rbi-hold'), t);
  }
  assert.ok(cls('RBI policy decision expected on Friday, repo rate in focus').events.includes('rbi-expected'));
  assert.ok(cls('Union Budget 2027: FM presents Union Budget in Parliament').events.includes('budget-day'));
  assert.ok(!cls('Budget 2027 expectations: what taxpayers hope for').events.includes('budget-day'));
});

test('headlines: market moves, opposing rules and sentiment', () => {
  assert.ok(cls('Sensex crashes 1,200 points as global selloff deepens').events.includes('nifty-crash-day'));
  assert.ok(cls('Brent crude surges past $90 on supply fears').events.includes('crude-spike'));
  assert.ok(cls('Rupee slides to record low against dollar').events.includes('rupee-slide'));
  assert.ok(cls('FIIs pull out Rs 5,000 crore from Indian equities').events.includes('fii-selling'));
  // A headline that fits both a rise and a fall rule keeps only one.
  const mixed = cls('Crude oil surges then falls back as traders weigh supply').events;
  assert.ok(!(mixed.includes('crude-spike') && mixed.includes('crude-slump')));
  assert.ok(sentiment('Sensex surges to record high, banks rally') > 0.5);
  assert.ok(sentiment('Markets plunge as recession fears and sell-off grow') < -0.5);
  assert.equal(sentiment('Quarterly results announced on Tuesday'), 0);
});

test('company names: only a full name can put a stock on the avoid list', () => {
  const fraud = cls('SEBI bars Yes Bank Limited promoters over fraud in loan books');
  assert.equal(fraud.severe, true);
  assert.deepEqual(fraud.severeSymbols, ['YESBANK']);
  const court = cls('Supreme Court rejects plea; SEBI order stays, fraud case to continue');
  assert.equal(court.severe, false, '"Supreme Court" is not Supreme Industries');
  assert.deepEqual(court.severeSymbols, []);
  const shares = cls('Indian shares fall as fraud fears hit lenders');
  assert.deepEqual(shares.severeSymbols, [], '"Indian shares" is not Indian Bank');
  assert.deepEqual(cls('Infosys wins big deal; Reliance Industries plans new unit').symbols.sort(), ['INFY', 'RELIANCE']);
  assert.equal(cls('Reliance Industries shares rise on retail growth').severe, false);
});

test('similar headlines are grouped as one story and count their publishers', () => {
  const items = [
    item('RBI hikes repo rate by 25 bps in surprise move', 'ET'),
    item('RBI hikes repo rate by 25 bps in a surprise move', 'Mint'),
    item('RBI hikes repo rate 25 bps in surprise move: what it means', 'BS'),
    item('Infosys wins large cloud contract', 'ET'),
  ];
  const s = groupStories(items, stocks);
  assert.equal(s.length, 2);
  const rbi = s.find((x) => x.events.includes('rbi-hike'))!;
  assert.equal(rbi.copies, 3);
  assert.deepEqual(rbi.sources.sort(), ['BS', 'ET', 'Mint']);
});

test('an event needs two stories from two publishers, or one official notice, to count', () => {
  const one = readNews([item('RBI cuts repo rate by 25 bps', 'ET')], stocks, NOW);
  assert.equal(one.active.length, 0, 'one headline can be wrong');
  const same = readNews([item('RBI cuts repo rate by 25 bps', 'ET'), item('Repo rate cut: RBI lowers policy rate 25 bps, announces governor', 'ET')], stocks, NOW);
  assert.equal(same.active.length, 0, 'two stories, one publisher');
  const two = readNews([item('RBI cuts repo rate by 25 bps', 'ET'), item('Reserve Bank lowers repo rate by 0.25%, policy rate cut', 'Mint')], stocks, NOW);
  assert.deepEqual(two.active.map((a) => a.type), ['rbi-cut']);
  assert.equal(two.active[0].sources, 2);
  const official = readNews([item('RBI cuts repo rate by 25 bps', 'RBI', { official: true })], stocks, NOW);
  assert.deepEqual(official.active.map((a) => a.type), ['rbi-cut']);
  assert.ok(official.active[0].weight >= 0.75);
  // A "rally" headline on a price event (read from prices, not news) never switches an event on.
  const price = readNews([item('Sensex surges 900 points on strong buying', 'ET'), item('Nifty jumps to record high as banks rally', 'Mint')], stocks, NOW);
  assert.equal(price.active.length, 0);
  assert.ok(price.sentiment > 0);
});

test('a serious headline about a named company puts it on the avoid list, unless it is old', () => {
  const fresh = readNews([item('ED raids Yes Bank Limited offices in money laundering probe', 'ET')], stocks, NOW);
  assert.deepEqual(Object.keys(fresh.avoid), ['YESBANK']);
  assert.match(fresh.avoid.YESBANK, /ED raids Yes Bank/);
  const old = readNews([item('ED raids Yes Bank Limited offices in money laundering probe', 'ET', { published: '2026-11-20T05:00:00.000Z' })], stocks, NOW);
  assert.deepEqual(old.avoid, {});
});

// ---------- Learning from the past ----------

const noCal: Calendar = { repo: [], budgets: [], elections: [] };

test('events are found from the price moves that define them, with a cooldown', () => {
  const n = 400;
  const brent = Array(n).fill(60);
  for (let t = 200; t < n; t++) brent[t] = 70; // +16.7% in a day, then flat
  const p = panel(n, [], { brent });
  const hits = detectEvents(p, noCal).filter((h) => h.type === 'crude-spike');
  assert.ok(hits.length >= 1 && hits.length <= 3, `${hits.length} hits`);
  assert.ok(hits[0].t === 200, 'seen on the day it happened, not before');
  assert.equal(detectEvents(panel(n, []), noCal).filter((h) => h.type === 'crude-spike').length, 0);
});

test('calendar events land on the first trading day on or after the date', () => {
  const p = panel(300, []);
  const d = p.dates[100];
  const cal: Calendar = { repo: [{ date: p.dates[50], rate: 6 }, { date: d, rate: 6.5 }, { date: p.dates[150], rate: 6 }], budgets: [p.dates[120]], elections: [] };
  const hits = detectEvents(p, cal);
  assert.deepEqual(hits.filter((h) => h.type === 'rbi-hike').map((h) => h.t), [100]);
  assert.deepEqual(hits.filter((h) => h.type === 'rbi-cut').map((h) => h.t), [150]);
  assert.deepEqual(hits.filter((h) => h.type === 'budget-day').map((h) => h.t), [120]);
});

test('forward returns are NaN until they are known', () => {
  const xs = [100, 110, 121];
  assert.ok(Math.abs(forward(xs, 0, 2) - 0.21) < 1e-12);
  assert.ok(Number.isNaN(forward(xs, 1, 2)));
  assert.ok(Number.isNaN(forward(xs, 2, 1)));
});

test('shrinkage: a few cases are trusted less than many, noise is trusted not at all', () => {
  const few = trustedEffect([0.05, 0.06, 0.04], 0.01);
  const many = trustedEffect(Array.from({ length: 60 }, (_, i) => 0.05 + (i % 3) * 0.01), 0.01);
  assert.ok(few.effect > 0 && many.effect > few.effect);
  assert.ok(many.effect < many.excess, 'always pulled towards zero');
  const noise = trustedEffect([0.1, -0.1, 0.1, -0.1, 0.1, -0.1, 0.1, -0.1, 0.1, -0.12], 0);
  assert.ok(Math.abs(noise.effect) < 0.003, 'a mean indistinguishable from nothing earns almost nothing');
  assert.equal(trustedEffect([], 0).effect, 0);
  assert.equal(trustedEffect([0.05], 0).effect, 0);
});

function planted(): { records: EventRecord[]; type: string } {
  // Thirty occasions of an event, each followed by +4% over 20 days with a little spread.
  const type = 'crude-spike';
  const records: EventRecord[] = Array.from({ length: 30 }, (_, i) => ({ type, t: 100 + i * 40, date: '', fwd1: 0.002, fwd5: 0.01, fwd20: 0.04 + ((i % 5) - 2) * 0.004, sector: {} }));
  return { records, type };
}

test('the playbook at day t only uses outcomes that were complete by t', () => {
  const { records, type } = planted();
  const at = (t: number) => playbookAt(records, t, 0.01, 8).find((s) => s.type === type)!;
  assert.equal(at(100).n, 0);
  assert.equal(at(100 + 20 - 1).n, 0, 'the first outcome is not known until 20 days later');
  assert.equal(at(100 + 20).n, 1);
  assert.equal(at(100 + 40 * 29 + 20).n, 30);
  const early = at(100 + 40 * 5 + 20);
  assert.equal(early.n, 6);
  assert.equal(early.usable, false, 'six cases is too few to act on');
  assert.equal(early.effect, 0);
  const late = at(100 + 40 * 29 + 20);
  assert.equal(late.usable, true);
  assert.ok(late.effect > 0.01 && late.effect < 0.04);
  assert.ok(late.hit20 === 1);
  // Changing a future outcome changes nothing that was known earlier.
  const changed = records.map((r, i) => (i === 29 ? { ...r, fwd20: -0.5 } : r));
  assert.deepEqual(playbookAt(changed, 100 + 40 * 20 + 20, 0.01, 8), playbookAt(records, 100 + 40 * 20 + 20, 0.01, 8));
});

test('an event in force moves exposure only once it has enough history, and fades with age', () => {
  const { records, type } = planted();
  const stats = playbookAt(records, 100 + 40 * 29 + 20, 0.01, 8);
  const fresh = overlayFromPlaybook(stats, new Map([[type, 1]]), { maxPts: 10, maxSectorTilt: 0.5 });
  const half = overlayFromPlaybook(stats, new Map([[type, 0.5]]), { maxPts: 10, maxSectorTilt: 0.5 });
  assert.ok(fresh.exposurePts > 0 && half.exposurePts < fresh.exposurePts && half.exposurePts > 0);
  assert.ok(fresh.exposurePts <= 10);
  const young = overlayFromPlaybook(playbookAt(records, 100 + 40 * 3 + 20, 0.01, 8), new Map([[type, 1]]), { maxPts: 10, maxSectorTilt: 0.5 });
  assert.equal(young.exposurePts, 0);
  assert.match(young.notes[0], /too few/);
  const act = activeAt(records, 100 + 2);
  assert.ok(Math.abs(act.get(type)! - 0.6) < 1e-12);
  assert.equal(activeAt(records, 100 + 6).size, 0, 'a week later it is no longer in force');
});

test('recordEvents measures the Nifty after each event', () => {
  const nifty = Array.from({ length: 100 }, (_, i) => 1000 * 1.001 ** i);
  const p = panel(100, [], { nifty });
  const [r] = recordEvents(p, [{ type: 'crude-spike', t: 10 }]);
  assert.ok(Math.abs(r.fwd1 - 0.001) < 1e-9 && Math.abs(r.fwd20 - (1.001 ** 20 - 1)) < 1e-9);
  const [late] = recordEvents(p, [{ type: 'crude-spike', t: 95 }]);
  assert.ok(Number.isNaN(late.fwd20) && Number.isFinite(late.fwd1) === false || Number.isNaN(late.fwd20));
});

// ---------- The forecaster ----------

const tests = (n: number, rule: (i: number) => [number, number]): SkillTest[] =>
  Array.from({ length: n }, (_, i) => {
    const [pred, real] = rule(i);
    return { t: i * 5, predicted21: pred, edge: pred, realized21: real };
  });

test('the forecast is trusted only if it has predicted unseen days better than chance', () => {
  const t = 5 * 200 + 100;
  // Skill: the predictions rank the outcomes.
  const good = skillAt(tests(200, (i) => [((i * 37) % 101) / 1000 - 0.05, ((i * 37) % 101) / 1000 - 0.05 + (hash01(`g${i}`) - 0.5) * 0.04]), t);
  assert.ok(good.trust > 0 && good.ic! > 0.3, `trust ${good.trust}, ic ${good.ic}`);
  assert.ok(good.quartiles[3] > good.quartiles[0], 'higher forecasts were followed by higher returns');
  // No skill: predictions unrelated to outcomes.
  const noise = skillAt(tests(200, (i) => [hash01(`p${i}`) - 0.5, (hash01(`r${i}`) - 0.5) * 0.1]), t);
  assert.equal(noise.trust, 0);
  // Too few tests so far: no trust either.
  assert.equal(skillAt(tests(200, (i) => [i, i]), 5 * 20).trust, 0);
  // Outcomes still unfolding at `t` are not counted.
  assert.equal(skillAt(tests(200, (i) => [i, i]), 5 * 100).n, Math.floor((5 * 100 - 21) / 5) + 1);
});

test('predict needs enough history, never uses outcomes that are still unfolding, and finds look-alikes', () => {
  const n = 900;
  const p = panel(n, []);
  const fm = buildFeatures(p);
  assert.equal(predict(fm, p.dates, 150), null, 'too little history');
  const t = 800;
  const a = predict(fm, p.dates, t)!;
  assert.ok(a.k > 0 && a.k <= 40);
  assert.ok(a.pUp21 >= 0 && a.pUp21 <= 1);
  assert.ok(a.analogs.every((x) => x.date <= p.dates[t - 63]), 'every look-alike day is at least 63 days old');
  assert.ok(MIN_TRAIN >= 500);
  // The same forecast if the future is rewritten.
  const q = panel(n, [], { nifty: [...p.macro.nifty.slice(0, t + 1), ...walk(n - t - 1, 1, 0.01, 0.05, 'other').map((x) => x * 1000)] });
  const b = predict(buildFeatures(q), q.dates, t)!;
  assert.deepEqual(a.analogs, b.analogs);
  assert.equal(a.pUp21, b.pUp21);
});

test('the whole brain never looks ahead: its view on a day is the same if later prices change', () => {
  const n = 1000;
  const a = panel(n, []);
  const t = 900;
  const b = panel(n, [], {
    nifty: [...a.macro.nifty.slice(0, t + 1), ...a.macro.nifty.slice(t + 1).map((x, i) => x * (1 + 0.3 * Math.sin(i)))],
    vix: [...a.macro.vix.slice(0, t + 1), ...Array(n - t - 1).fill(45)],
    brent: [...a.macro.brent.slice(0, t + 1), ...a.macro.brent.slice(t + 1).map((x, i) => x * (1 + 0.5 * (i % 2)))],
  });
  // A crude spike late on so there is something to react to at the cut.
  for (const x of [a, b]) for (let i = t - 3; i <= t; i++) x.macro.brent[i] = 75;
  const cal: Calendar = { repo: [], budgets: [], elections: [] };
  const [ba, bb] = [buildBrain(a, cal, CONFIG), buildBrain(b, cal, CONFIG)];
  assert.deepEqual(ba.overlayAt(t), bb.overlayAt(t));
  const [va, vb] = [ba.view(t), bb.view(t)];
  assert.deepEqual(va.playbook, vb.playbook);
  assert.deepEqual(va.forecast, vb.forecast);
  assert.deepEqual(va.active, vb.active);
  assert.ok(va.active.some((x) => x.type === 'crude-spike'), 'the spike is seen');
  // News can switch on an event the prices do not show, and it is read with the same playbook.
  const live = ba.view(t, { newsActive: new Map([['rbi-cut', 0.8]]), avoid: { INFY: 'News: fraud' }, bonus: {}, notes: ['x'] });
  assert.ok(live.active.some((x) => x.type === 'rbi-cut' && x.from === 'news'));
  assert.equal(live.overlay.avoid.INFY, 'News: fraud');
});
