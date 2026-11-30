/**
 * Every number the fund's rules use, in one place. They are set from first principles and common practice (momentum
 * and trend-following in large caps, risk limits a fund manager would use), then tested once; none were tuned to
 * make the backtest look better. Changing one changes the behaviour of both the backtest and the live fund.
 */
export const CONFIG = {
  /** The simulated capital, rupees. */
  startCash: 500_000,

  // ---- What it may buy ----
  /** Smallest average daily traded value (20 days) a stock needs, rupees: keeps fills realistic. */
  minAdv: 5e7,
  /**
   * It only looks at the most heavily traded stocks at the time: a standing large-cap mandate. It also keeps the
   * backtest from picking companies that were still tiny then and only became index members later.
   */
  universeTop: 100,
  /** Cheapest share price it will touch, rupees. */
  minPrice: 30,

  // ---- Stock selection: a momentum score with a low-volatility tilt ----
  weightMom121: 0.5,
  weightMom61: 0.3,
  weightLowVol: 0.2,
  /**
   * Test only: a non-zero seed picks stocks at random (changing each month) from the same eligible list, with all the
   * same rules. It shows how much of a backtest comes from the universe and the risk rules rather than from the
   * stock-picking itself.
   */
  placeboSeed: 0,

  // ---- Portfolio shape ----
  maxPositions: 12,
  /** A holding is kept while it stays inside this rank, so the list doesn't churn on small score changes. */
  keepRank: 24,
  maxWeight: 0.12,
  minWeight: 0.03,
  /** Largest share of the NAV in one NSE industry. */
  sectorCap: 0.3,
  /** Share of the NAV in gold at most, in a risk-off market. */
  goldSleeveMax: 0.25,

  // ---- Risk exits, checked every day ----
  /** Sell if the price closes this far below the average cost. */
  hardStop: 0.12,
  /** Once a holding is up `trailArm`, sell if it closes this far below its peak. */
  trailStop: 0.18,
  trailArm: 0.1,
  /** Sell a holding that closes this far below its 200-day average. */
  trendBreak: 0.05,
  /** Trading days a holding is kept before a rank-based exit (stops and bad news can still act). */
  minHoldDays: 15,

  // ---- Rebalancing ----
  /** Rebalance on the first trading day of each month, or when the equity target moves this much. */
  rebalanceExposureMove: 0.2,
  /** Only trade if the change is at least this share of the NAV, and at least `minTrade` rupees. */
  bandPct: 0.02,
  minTrade: 5_000,

  // ---- Equity exposure from the market's state: points off a full 100% ----
  exposure: {
    floor: 0.3,
    trendBroken: 45,
    trendMixed: 15,
    vixOver20: 8,
    vixOver25: 15,
    vixOver30: 25,
    globalWeak: 10,
  },

  // ---- When it trades ----
  /**
   * 'session': it decides and trades in the same afternoon session, around 3:00 pm India time, at the live price, so
   * nothing waits overnight. 'next-open': it decides after the close and fills at the next day's open (the old way,
   * kept so the back-test can compare). 5-minute prices from 59 trading days showed why the afternoon: the price at
   * 3:00 pm is within about 0.4% (one standard deviation) of the day's close, while the opening price is within 1.5%,
   * and the price ten minutes later differs from it by only 0.2%.
   */
  execution: 'session' as 'session' | 'next-open',
  /** Earliest time of day (minutes after midnight, India) a session run may trade: after the morning's rush. */
  sessionFrom: 11 * 60,
  /** Price paid over the live price for a buy, and given up for a sell, in a session fill: the spread plus the drift in the minutes it takes to fill. */
  sessionSlippage: 0.002,

  // ---- Simulated market ----
  /** What idle cash earns a year (overnight and liquid-fund yields, a little under the repo rate). */
  cashYield: 0.05,
  /** Next-open mode: price paid over the open for a buy, and given up for a sell. */
  slippage: 0.001,
  /** Next-open mode: a buy is skipped if the stock opens this far above the previous close (the fund doesn't chase). */
  noChaseGap: 0.05,
  /** Days a stock that didn't trade is retried before the order is dropped. */
  maxAttempts: 3,

  // ---- What the learned layers may do ----
  /** Largest push, in percentage points of equity exposure, from the event playbook and from the forecast. */
  maxPlaybookPts: 10,
  maxForecastPts: 8,
  /** Largest score change for a sector from learned sector reactions, in score (z) units. */
  maxSectorTilt: 0.5,
  /** Events seen at least this many times before the playbook trusts them. */
  minEventSamples: 8,
};

export type Config = typeof CONFIG;
