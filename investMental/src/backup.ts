// The backup file: everything the app holds, in one JSON file, so a reinstall or a failed update can't lose it.
// Shared by the page (export and import in the app) and by engine/backup.ts (the same file from the computer).

export const BACKUP_FORMAT = 'fundmental-backup';
export const BACKUP_VERSION = 1;

/** Where an imported backup keeps the fund's data on this device (used where it is newer than what is built in). */
export const IMPORTED_KEY = 'fm.invest.imported';

/** Where the app keeps the key (not the password) that opens the encrypted fund data, once it has been unlocked. */
export const UNLOCK_KEY = 'fm.invest.key';

/** Browser-storage keys that are caches, or secrets, so they are not carried in a backup. */
export const SKIP_KEYS = new Set(['fm.live.v1', IMPORTED_KEY, UNLOCK_KEY]);

/** How the fund decides and learns, in words, saved beside the numbers so the backup explains itself. */
export const ALGORITHM_NOTES: string[] = [
  'Once a day, in the afternoon session before the 3:30 pm close, it ranks the 100 most-traded Nifty 200 stocks that are liquid and above their 200-day average on 12-month and 6-month momentum (each skipping the latest month), with a tilt to steadier stocks, and trades at the live price.',
  'It holds up to 12 stocks, none over 12% and no industry over 30%, smaller in jumpier stocks. It rebalances on the first trading day of each month, or when the market state moves its equity target by 20 points.',
  'Stops sell at 12% below cost, at 18% below the peak once up 10%, and when a stock closes 5% under its 200-day average. A serious company headline or a FundMental red flag stops it holding a stock.',
  'The share in equities falls when the Nifty trend is weak, when India VIX is high and when the S&P 500 is below its 200-day average. The rest sits in cash or, in an uptrend, a gold ETF.',
  'Learning 1, the playbook: from 2007 prices it measures what the Nifty and each industry did after 16 kinds of event, using only what was known at each date, and nudges exposure and industry scores by the trusted part of each lesson.',
  'Learning 2, the macro forecast: nine readings describe today; the most similar past days give a chance that the next month rises. It moves the fund only after beating chance on days it had not seen.',
  'Learning 3, the news: headlines are sorted into events by fixed rules; an event counts only with two stories from two publishers or one official notice. Each day is logged and the market that followed is measured, so the fund learns from the news as cases build up.',
];

/** What the engine saves beside the logs the page already shows: the ledger, the full journal and news log, the rules. */
export interface StateFile {
  generatedAt: string;
  algorithm: { config: unknown; rules: { label: string; value: string }[]; notes: string[] };
  /** The fund's ledger: cash, every lot, pending orders. */
  ledger: unknown;
  journal: unknown[];
  /** The daily news log the live learning is measured from. */
  newsLog: unknown[];
  decision: unknown;
  calendar: unknown;
}

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: string;
  app: { version: string; builtOn: string };
  /** The page's own settings and your portfolio: browser-storage keys that begin "fm.". */
  local: Record<string, string>;
  invest: {
    fund: Record<string, unknown> | null;
    brain: Record<string, unknown> | null;
    backtest: Record<string, unknown> | null;
    state: StateFile | null;
  };
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function backupFileName(now: Date = new Date()): string {
  return `fundmental-backup-${now.toISOString().slice(0, 10)}.json`;
}

export function makeBackup(parts: { local: Record<string, string>; invest: Backup['invest']; app: Backup['app']; now?: Date }): Backup {
  const local: Record<string, string> = {};
  for (const [k, v] of Object.entries(parts.local)) if (k.startsWith('fm.') && !SKIP_KEYS.has(k) && typeof v === 'string') local[k] = v;
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: (parts.now ?? new Date()).toISOString(), app: parts.app, local, invest: parts.invest };
}

export type Parsed = { ok: true; backup: Backup } | { ok: false; error: string };

/** Reads a backup file's text. Refuses anything that isn't one, or that a newer app made. */
export function parseBackup(text: string): Parsed {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This is not a backup file (it is not valid JSON).' };
  }
  if (!isObject(raw) || raw.format !== BACKUP_FORMAT) return { ok: false, error: 'This file is not a FundMental backup.' };
  if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) return { ok: false, error: 'This backup was made by a newer version of the app. Update the app, then import it.' };
  const local: Record<string, string> = {};
  if (isObject(raw.local)) for (const [k, v] of Object.entries(raw.local)) if (k.startsWith('fm.') && !SKIP_KEYS.has(k) && typeof v === 'string') local[k] = v;
  const inv = isObject(raw.invest) ? raw.invest : {};
  const pick = (k: string) => (isObject(inv[k]) ? (inv[k] as Record<string, unknown>) : null);
  const app = isObject(raw.app) ? raw.app : {};
  return {
    ok: true,
    backup: {
      format: BACKUP_FORMAT,
      version: raw.version,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
      app: { version: typeof app.version === 'string' ? app.version : '?', builtOn: typeof app.builtOn === 'string' ? app.builtOn : '' },
      local,
      invest: { fund: pick('fund'), brain: pick('brain'), backtest: pick('backtest'), state: pick('state') as StateFile | null },
    },
  };
}

/** A few plain lines on what a backup holds, for the page to show before it is restored. */
export function summarise(b: Backup): string[] {
  const lines: string[] = [];
  const f = b.invest.fund as { asOf?: string; nav?: number; trades?: unknown[]; positions?: unknown[]; startDate?: string } | null;
  let holdings = 0;
  try {
    const h = JSON.parse(b.local['fm.portfolio.v1'] ?? 'null');
    holdings = Array.isArray(h) ? h.length : Array.isArray(h?.holdings) ? h.holdings.length : 0;
  } catch {
    /* not a portfolio we can count */
  }
  lines.push(`Made ${b.createdAt ? b.createdAt.slice(0, 16).replace('T', ' ') + ' UTC' : 'at an unknown time'} by FundMental ${b.app.version}.`);
  lines.push(`Your portfolio: ${holdings ? `${holdings} holding${holdings > 1 ? 's' : ''}` : 'none saved'}; ${Object.keys(b.local).length} settings and saved items in all.`);
  if (f) lines.push(`investMental fund: opened ${f.startDate ?? '?'}, value as of ${f.asOf ?? '?'}, ${f.trades?.length ?? 0} trades, ${f.positions?.length ?? 0} holdings.`);
  else lines.push('investMental fund: not in this backup.');
  if (b.invest.state) {
    const s = b.invest.state;
    lines.push(`Learning and reasoning: ${s.journal?.length ?? 0} journal days, ${s.newsLog?.length ?? 0} days of news log, the fund's rules and its ledger.`);
  }
  return lines;
}

/**
 * The files the engine keeps (investMental/data) rebuilt from a backup, as name → text, so a lost fund can be brought
 * back on the computer. Needs the full state, and the fund's NAV and trade lists. Null if the backup lacks them.
 */
export function stateFiles(b: Backup): Record<string, string> | null {
  const s = b.invest.state;
  const f = b.invest.fund as { rows?: unknown[]; trades?: unknown[] } | null;
  if (!s || !s.ledger || !f || !Array.isArray(f.rows) || !Array.isArray(f.trades)) return null;
  const lines = (rows: unknown[]) => (rows.length ? `[\n${rows.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n` : '[]\n');
  return {
    'ledger.json': `${JSON.stringify(s.ledger, null, 2)}\n`,
    'nav.json': lines(f.rows),
    'trades.json': lines(f.trades),
    'journal.json': lines(s.journal ?? []),
    'news-log.json': lines(s.newsLog ?? []),
    ...(s.decision ? { 'decision.json': `${JSON.stringify(s.decision, null, 2)}\n` } : {}),
  };
}
