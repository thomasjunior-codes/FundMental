import { fetchEnvelope, savedKey } from '../../src/lib/vault.ts';
import { IMPORTED_KEY, type StateFile } from '../src/backup.ts';
import { open } from '../src/crypto.ts';
import type { BacktestFile, BrainJson, FundView, InvestData } from './types.ts';

/** Everything the engine publishes, once opened. */
interface Bundle {
  fund: FundView | null;
  brain: BrainJson | null;
  backtest: BacktestFile | null;
  state: StateFile | null;
}

type Name = keyof Bundle;

/** What an imported backup left on this device (see backup.ts): the fund's files as they were when it was made. */
function imported(): Partial<Record<Name, { generatedAt: string }>> {
  try {
    return JSON.parse(localStorage.getItem(IMPORTED_KEY) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

const newest = <T extends { generatedAt: string }>(...candidates: (T | null | undefined)[]): T | null =>
  candidates.filter((c): c is T => !!c).sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))[0] ?? null;

export interface Loaded extends InvestData {
  /** The fund's data is encrypted and this device has no working key yet. */
  locked: boolean;
  state: StateFile | null;
}

/**
 * The fund's data for the page: the newest of the encrypted bundle (opened with the key saved by unlocking the app)
 * and what an imported backup brought, so a backup never hides newer data and never loses older data.
 */
export async function loadAll(): Promise<Loaded> {
  const env = await fetchEnvelope('invest');
  let bundle: Bundle | null = null;
  let locked = false;
  if (env) {
    const key = savedKey();
    if (!key) locked = true;
    else {
      try {
        bundle = await open<Bundle>(key, env);
      } catch {
        locked = true;
      }
    }
  }
  const imp = imported();
  const pick = <K extends Name>(k: K) => newest(bundle?.[k] as { generatedAt: string } | null, imp[k]) as Bundle[K];
  return { fund: pick('fund'), brain: pick('brain'), backtest: pick('backtest'), state: pick('state'), locked };
}

export const loadInvest = async (): Promise<InvestData & { locked: boolean }> => {
  const { fund, brain, backtest, locked } = await loadAll();
  return { fund, brain, backtest, locked };
};

/** The fund's full saved state (ledger, journal, news log, rules), read only when a backup is made. */
export const loadState = async (): Promise<StateFile | null> => (await loadAll()).state;
