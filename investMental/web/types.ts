// The shapes of the three files the engine writes to public/data/invest/ (type-only, so nothing here reaches the bundle).
import type { Skill } from '../src/brain/forecast.ts';
import type { FundView, BrainJson } from '../src/fund/view.ts';
import type { Performance, Period } from '../src/fund/report.ts';

export type { BrainJson, FundView };

export interface VariantRow {
  label: string;
  cagr: number;
  maxDrawdown: number;
  sharpe: number;
  trades: number;
}

export interface BacktestFile {
  generatedAt: string;
  from: string;
  to: string;
  startCash: number;
  performance: Performance;
  years: Period[];
  /** Weekly points: the fund, the index fund, and the hindsight gauge (every Nifty 200 stock held equally). */
  nav: { dates: string[]; fund: number[]; bench: number[]; equalWeight: number[] };
  trades: {
    trades: number;
    buys: number;
    sells: number;
    wins: number;
    losses: number;
    winRate: number | null;
    avgWin: number | null;
    avgLoss: number | null;
    profitFactor: number | null;
    realized: number;
    charges: number;
    avgHeldDays: number | null;
    turnover: number | null;
    averageExposure: number;
  };
  variants: VariantRow[];
  placebo: { runs: number; mean: number; min: number; max: number };
  bias: { equalWeightCagr: number; indexCagr: number };
  forecast: Skill;
  caveats: string[];
}

export interface InvestData {
  fund: FundView | null;
  brain: BrainJson | null;
  backtest: BacktestFile | null;
}
