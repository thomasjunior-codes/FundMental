import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKUP_FORMAT, BACKUP_VERSION, IMPORTED_KEY, makeBackup, parseBackup, stateFiles, summarise, type StateFile } from '../src/backup.ts';
import { addMonths, pctAxis, spanDays, ticksFor, windowOf } from '../web/range.ts';
import { weekdays } from './helpers.ts';

const state: StateFile = {
  generatedAt: '2026-11-30T07:00:00Z',
  algorithm: { config: { startCash: 500000 }, rules: [{ label: 'Holdings', value: 'Up to 12' }], notes: ['a', 'b'] },
  ledger: { version: 1, startDate: '2026-11-30', cash: 100, positions: {}, pending: [], lastDate: '2026-11-30' },
  journal: [{ date: '2026-11-30', title: 'Opens', bullets: ['x'] }],
  newsLog: [{ date: '2026-11-30', headlines: 10 }],
  decision: { view: { why: 'Opening portfolio' } },
  calendar: { repo: [], budgets: [], elections: [] },
};
const fund = { asOf: '2026-11-30', startDate: '2026-11-30', nav: 498_700, rows: [{ date: '2026-11-30', nav: 498_700 }], trades: [{ id: 1, symbol: 'TCS' }, { id: 2, symbol: 'INFY' }], positions: [{ symbol: 'TCS' }] };
const make = (local: Record<string, string>) => makeBackup({ local, app: { version: '0.5.0', builtOn: '2026-11-30' }, invest: { fund, brain: { generatedAt: 'x' }, backtest: { generatedAt: 'y' }, state }, now: new Date('2026-11-30T08:00:00Z') });

test('a backup keeps your portfolio and settings but not caches or other sites’ keys', () => {
  const b = make({ 'fm.portfolio.v1': '[{"symbol":"TCS","quantity":3}]', 'fm.theme': 'dark', 'fm.live.v1': '{"big":"cache"}', [IMPORTED_KEY]: '{}', 'other.key': 'nope' });
  assert.equal(b.format, BACKUP_FORMAT);
  assert.deepEqual(Object.keys(b.local).sort(), ['fm.portfolio.v1', 'fm.theme']);
  assert.equal(b.createdAt, '2026-11-30T08:00:00.000Z');
});

test('a backup survives the round trip through text with everything in it', () => {
  const b = make({ 'fm.portfolio.v1': '[{"symbol":"TCS","quantity":3},{"symbol":"INFY","quantity":5}]' });
  const parsed = parseBackup(JSON.stringify(b));
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.backup.local, b.local);
  assert.deepEqual(parsed.backup.invest.fund, fund);
  assert.deepEqual(parsed.backup.invest.state, state);
  assert.equal(parsed.backup.app.version, '0.5.0');
  const lines = summarise(parsed.backup).join('\n');
  assert.match(lines, /2 holdings/);
  assert.match(lines, /2 trades/);
  assert.match(lines, /1 journal days/);
});

test('files that are not backups, or are from a newer app, are refused with a reason', () => {
  assert.equal(parseBackup('not json').ok, false);
  assert.match((parseBackup('{"hello":1}') as { error: string }).error, /not a FundMental backup/);
  assert.match((parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION + 1 })) as { error: string }).error, /newer version/);
  assert.equal(parseBackup('[1,2]').ok, false);
  // Keys that are not the app's own are dropped on the way in.
  const p = parseBackup(JSON.stringify({ ...make({}), local: { 'fm.theme': 'dark', evil: 'x', 'fm.live.v1': 'y' } }));
  assert.ok(p.ok);
  if (p.ok) assert.deepEqual(p.backup.local, { 'fm.theme': 'dark' });
  // A bare minimum file is accepted and filled in.
  const min = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1 }));
  assert.ok(min.ok);
  if (min.ok) assert.deepEqual(min.backup.invest, { fund: null, brain: null, backtest: null, state: null });
});

test('the fund’s files can be rebuilt from a backup, and only if it has the full state', () => {
  const b = make({});
  const files = stateFiles(b)!;
  assert.deepEqual(Object.keys(files).sort(), ['decision.json', 'journal.json', 'ledger.json', 'nav.json', 'news-log.json', 'trades.json']);
  assert.deepEqual(JSON.parse(files['ledger.json']), state.ledger);
  assert.deepEqual(JSON.parse(files['trades.json']), fund.trades);
  assert.deepEqual(JSON.parse(files['nav.json']), fund.rows);
  assert.deepEqual(JSON.parse(files['journal.json']), state.journal);
  assert.equal(files['nav.json'].split('\n').length, 4, 'one record a line, as the engine writes it');
  assert.equal(stateFiles({ ...b, invest: { ...b.invest, state: null } }), null);
  assert.equal(stateFiles({ ...b, invest: { ...b.invest, fund: null } }), null);
});

// ---------- Chart ranges ----------

test('a week, month, year and year-to-date are cut from the last day, with that day’s base', () => {
  const dates = weekdays('2025-12-01', 400); // about 1.5 years of weekdays, ending in mid-2027
  const end = dates.at(-1)!;
  const w1 = windowOf(dates, '1W');
  assert.equal(w1.complete, true);
  assert.ok(dates[w1.start] <= new Date(Date.parse(end) - 7 * 86_400_000).toISOString().slice(0, 10));
  assert.ok(dates.length - w1.start <= 8, 'about five or six trading days plus the base');
  assert.equal(windowOf(dates, 'All').start, 0);
  const ytd = windowOf(dates, 'YTD');
  assert.ok(dates[ytd.start] < `${end.slice(0, 4)}-01-01` && dates[ytd.start + 1] >= `${end.slice(0, 4)}-01-01`, 'the base is the last day of the year before');
  const y1 = windowOf(dates, '1Y');
  assert.ok(dates[y1.start] <= addMonths(end, -12));
  assert.ok(Math.abs(spanDays(dates.slice(y1.start)) - 365) < 6);
});

test('when the record is shorter than the range, everything is shown and it says so', () => {
  const dates = ['2026-11-29', '2026-11-30', '2026-12-01'];
  for (const r of ['1W', '1M', '1Y', 'YTD'] as const) {
    const w = windowOf(dates, r);
    assert.equal(w.start, 0, r);
    assert.equal(w.complete, r === 'YTD' ? false : false, r);
  }
  // After a week of trading the week is whole: it starts from the day the fund opened.
  const later = ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
  const w = windowOf(later, '1W');
  assert.equal(later[w.start], '2026-11-30');
  assert.equal(w.complete, true);
  assert.equal(windowOf(['2026-11-30'], '1W').start, 0);
});

test('months back are clamped to short months, and axes suit the span', () => {
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
  assert.equal(addMonths('2026-12-07', -12), '2025-12-07');
  assert.equal(addMonths('2024-03-31', -1), '2024-02-29');
  assert.equal(ticksFor(5), 'days');
  assert.equal(ticksFor(200), 'months');
  assert.equal(ticksFor(5000), 'years');
  assert.equal(pctAxis(0.01)(0.0123), '+1.23%');
  assert.equal(pctAxis(0.5)(-0.25), '−25%');
  assert.equal(pctAxis(0.05)(0), '0.0%');
});

test('date filters: the last 30 and 90 days, and this and the past Indian financial year', async () => {
  const { dateWindow } = await import('../web/range.ts');
  assert.equal(dateWindow('all', '2026-11-30'), null);
  assert.deepEqual(dateWindow('30d', '2026-11-30'), { from: '2026-10-31', to: '2026-11-30' });
  assert.deepEqual(dateWindow('90d', '2026-11-30'), { from: '2026-09-01', to: '2026-11-30' });
  assert.deepEqual(dateWindow('fy', '2026-11-30'), { from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual(dateWindow('pfy', '2026-11-30'), { from: '2025-04-01', to: '2026-03-31' });
  // January to March still belongs to the financial year that began the April before.
  assert.deepEqual(dateWindow('fy', '2027-02-10'), { from: '2026-04-01', to: '2027-03-31' });
  assert.deepEqual(dateWindow('pfy', '2027-04-01'), { from: '2026-04-01', to: '2027-03-31' });
});
