// The fund's saved state: ONE encrypted file, investMental/data/state.enc.json, committed to git so each run continues
// from the last one. It holds the ledger, NAV history, trade log, journal, news log and last decision. The repository
// and the site are public, so nothing about the fund is ever written readable: see src/crypto.ts and engine/secret.ts.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { DayNews } from '../src/brain/newsDesk.ts';
import { open, seal, type Envelope } from '../src/crypto.ts';
import type { FundState, NavRow, Trade } from '../src/types.ts';
import type { DecisionView, Journal } from '../src/fund/view.ts';
import { DATA, path } from './common.ts';
import { fundKey } from './secret.ts';

const file = (name: string) => path(new URL(name, DATA));
const SEALED = 'state.enc.json';
/** The readable files an earlier version kept. They are read once to migrate, then deleted. */
const LEGACY = ['ledger.json', 'nav.json', 'trades.json', 'journal.json', 'news-log.json', 'decision.json'];

export function readJson<T>(name: string, fallback: T): T {
  const f = file(name);
  if (!existsSync(f)) return fallback;
  try {
    return JSON.parse(readFileSync(f, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Writes through a temporary file, so an interrupted run can't leave a half-written file. */
function write(name: string, text: string): void {
  const f = file(name);
  mkdirSync(path(DATA), { recursive: true });
  writeFileSync(`${f}.tmp`, text);
  renameSync(`${f}.tmp`, f);
}

/** What the last processed day decided, kept so a run on a non-trading day can still show it. */
export interface SavedDecision {
  view: DecisionView;
  macro: unknown;
  exposure: { rules: number; playbook: number; forecast: number; live: number; final: number };
}

export interface Stored {
  state: FundState | null;
  rows: NavRow[];
  trades: Trade[];
  journal: Journal[];
  newsLog: DayNews[];
  decision: SavedDecision | null;
}

export async function loadStored(): Promise<Stored> {
  if (existsSync(file(SEALED))) {
    const env = JSON.parse(readFileSync(file(SEALED), 'utf8')) as Envelope;
    try {
      return await open<Stored>(await fundKey(), env);
    } catch {
      throw new Error('Could not open investMental/data/state.enc.json with this username and password. Is it the login the file was made with?');
    }
  }
  // Migration: the readable files from before encryption.
  return {
    state: readJson<FundState | null>('ledger.json', null),
    rows: readJson<NavRow[]>('nav.json', []),
    trades: readJson<Trade[]>('trades.json', []),
    journal: readJson<Journal[]>('journal.json', []),
    newsLog: readJson<DayNews[]>('news-log.json', []),
    decision: readJson<SavedDecision | null>('decision.json', null),
  };
}

export async function saveStored(s: Stored): Promise<void> {
  write(SEALED, JSON.stringify(await seal(await fundKey(), s, new Date().toISOString())));
  for (const n of LEGACY) rmSync(file(n), { force: true });
}

/** Forgets the fund so the next run starts again from the opening cash. For development. */
export function resetStored(): void {
  for (const n of [SEALED, ...LEGACY]) rmSync(file(n), { force: true });
}
