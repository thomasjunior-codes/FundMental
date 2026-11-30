# investMental

A simulated fund manager that lives inside FundMental (the **investMental** tab). It runs a pretend ₹5,00,000 in Nifty 200 stocks and a gold ETF with one aim: beat a Nifty 50 index fund (Nifty BeES, dividends reinvested) by more than it costs to try. It reads the news and the macro picture, trades by itself after every market close, logs every trade and rupee of profit, and learns from how the market has reacted to events in the past. **No real money and no broker are involved.** It is for learning, not investment advice.

```bash
npm run invest             # one daily run: read the live prices and news, decide, and trade at the live price
npm run invest -- --reset  # start the fund again from ₹5,00,000 (also --no-news to skip headlines)
npm run invest:backtest    # replay the rules over 2012–today and write investMental/data/backtest.json
npm test                   # includes investMental/tests
```

`.github/workflows/invest.yml` runs it every weekday at 14:00 IST (GitHub often starts scheduled jobs 10–40 minutes late, so the trades land around 14:30–15:00, before the 3:30 pm close) and commits the fund's files, so it keeps trading when nobody is looking. `publish.yml` runs it again at 18:00 IST, which restates the day's value with the closing prices and publishes the site. Each run continues from the saved ledger: a missed day is replayed in order (without that day's news, which can't be fetched afterwards, and at that day's closing price) and a day is never counted twice. Running it twice in a day changes nothing but the news and the day's closing value. A run before 11:00 IST waits; a run after 3:30 pm still trades if the day wasn't done, at the closing price, and the journal says it was late.

## What it does

- **Strategy** (`src/fund`, `src/signals`). Each day after the close it ranks the 100 most-traded Nifty 200 stocks (at least ₹5 crore a day, above their 200-day average) on 12-month and 6-month momentum, each skipping the latest month, with a tilt to steadier stocks. It holds up to 12, none over 12% and no industry over 30%, in smaller sizes for jumpier stocks. It rebalances monthly, or sooner when the market's state moves its equity target by 20 points. Stops sell at 12% below cost, at 18% below the peak once up 10%, and when a stock closes 5% under its 200-day average.
- **Market state.** The share held in shares drops when the Nifty's 50-day average is below its 200-day, when India VIX is above 20, 25 and 30, and when the S&P 500 is below its 200-day average, with a floor of 30%. The rest sits in cash (earning 5%) or, if gold is in an uptrend, a gold ETF.
- **When it trades.** Once a day, in the afternoon session. It reads the live prices (today's bar holds the latest price as its close), decides, and fills the orders in the same run at the live price plus 0.2% slippage, using 2025 Indian delivery charges (brokerage, STT, exchange and SEBI fees, stamp duty, GST, depository). Nothing waits overnight. The timing comes from 59 trading days of 5-minute prices for 30 liquid stocks: the 3:00 pm price is within about 0.44% (one standard deviation) of the close, the opening price within 1.5%, and the price ten minutes after 3:00 pm differs from it by 0.18%. The "best price" is not the day's low, which nobody can know in advance and which would be hindsight; it is a fair price late enough that the day's information is in it, early enough to be filled before 3:30 pm. A stock that didn't trade is retried. Lots are first in, first out; dividends are credited on the ex-date; splits are applied live. `execution: 'next-open'` in `src/fund/config.ts` restores the old way (decide after the close, fill at the next open), which the back-test reports as a variant.
- **Learning** (`src/brain`).
  1. *The playbook.* From 2007 prices it finds 12 kinds of event (oil, rupee, VIX, Wall Street, US yields, dollar, Nifty shock days) plus the RBI's rate changes, Budget days and election results from `data/calendar.json`, and measures what the Nifty and each industry did over the next day, week and month. Lessons are shrunk by sample size, gated on a t-statistic, and capped, then nudge equity exposure and industry scores.
  2. *The macro forecast.* Nine readings describe today; the 40 most similar past days (at most one per fortnight, only days whose outcome was known) give a probability that the next month rises. It is tested on days it had not seen, and moves the fund only if it beats chance there (rank correlation ≥ 0.05 and ≥ 1.5 standard errors). Today it has not, so it is shown but ignored.
  3. *The news.* `src/data/feeds.ts` reads 26 feeds (Google News searches, major business publishers, RBI and Fed releases). `src/brain/classify.ts` sorts headlines into events by fixed rules, so a headline always reads the same way. An event counts as in force only with two stories from two publishers, or one official notice; forecasts of a decision ("RBI likely to hike") never count as the decision. A serious headline about a company named in full (fraud, insolvency, a SEBI ban, an auditor quitting) stops the fund buying it, and sells it if held. Each day's news is logged and the market's following 5 and 20 days are measured, so the fund learns from the news itself as cases build up.
  4. *FundMental.* Red-flagged companies from the main dashboard are avoided, and a high long-term score adds a small bonus.
- **No hindsight.** Every lesson on a day uses only what was known by then. A test (`tests/fund.test.ts`, `tests/brain.test.ts`) rewrites all prices after a date and checks that nothing before it changes.

## Reading the back-test honestly

`data/backtest.json` is the same rules over 2012–2026, filling each day's trades at that day's close as a stand-in for the 3:00 pm price. At its last run: **16.8% a year against 12.8%** for the index fund, with a shallower worst fall (−28% against −36%). The old way (decide after the close, fill at the next open) gave 16.9%, so the afternoon timing costs nothing measurable. But:

- It uses today's Nifty 200, so failures and delisted companies are missing; that flatters it. Holding every one of those stocks equally returned 24.5% a year, which shows how much hindsight alone is worth.
- Random picks from the same stocks made 8.6% a year (6.5%–11.2% over 20 runs), so stock selection adds roughly 8 points over chance in this sample. The random picks also churn more and pay more in costs, which makes them a slightly easy bar.
- The edge is sensitive to trading costs: the fund turns over its portfolio several times a year, and with 0.5% slippage on every trade (instead of 0.2%) it made 13.7%, barely ahead of the index fund.
- The learned layers made no measurable difference over price rules alone (16.8% with them, 17.1% without). The market-state rules cost return in this sample (21.2% a year always fully invested) in exchange for a shallower fall.
- Changing one choice (the stop-loss, the number of holdings, how many stocks it may pick from) moves the result between 13% and 23%.
- The live record starts on the day the fund opens and is the only unbiased test.

## Privacy: the repository can be public because the fund's data is encrypted

The code and the website are public; the whole app is locked behind one login, and everything it shows is published encrypted: the fund's holdings, trades, journal, news log and learning, and also the stock screen, scores, prices and company notes of the main dashboard.

- **What is encrypted.** The fund's saved state (`investMental/data/state.enc.json`), the fund's data for the page (`public/data/invest/invest.enc.json`), and the main app's data (`app.enc.json`, made by `npm run build`: `scripts/seal.ts` seals `snapshot`, `about`, `equities` and `quotes` into one file and deletes the readable copies from the built site). All are gzip-compressed, then sealed with AES-256-GCM, which also detects any change. Nothing readable is ever written to a place git or the site can see (`.gitignore`, `tests/secrets.test.ts` and `tests/seal.test.ts` enforce it; the workflows run them before publishing, and the build fails without the login rather than publish anything readable).
- **The lock screen.** Until the login is entered, the app shows only a sign-in box: no header, no pages, no data. The same key then opens the investMental tab. The header's padlock button locks it again and clears the app's saved readable price cache. A development server (`npm run dev`) serves the plain local files and is not locked; it is only on your computer.
- **The login.** A username and a password. The key is worked out from both (PBKDF2-SHA256, 600,000 rounds, the username in the salt), so neither opens anything alone. `npm run invest:login` makes a long random pair into `investMental/.credentials.json` (git-ignored) and prints it once. Keep it in a password manager: **without it the encrypted data cannot be read, by anyone, including you.**
- **GitHub.** Add the same two values as repository secrets `INVEST_USER` and `INVEST_PASS` (Settings → Secrets and variables → Actions). The workflows use them to open and re-seal the fund's state each run. If they are missing the engine stops instead of writing anything readable.
- **The app.** It asks for the username and password once and keeps only the derived key on that device (not your password). A wrong password just fails; nothing is sent anywhere, because the decryption happens on your device. The key survives app updates but not an uninstall, so keep the login handy.
- **Changing the password.** Run `npm run invest:backup` first (this writes a readable file: keep it private), then `npm run invest:login -- --new`, delete `investMental/data/state.enc.json`, run `npm run invest:restore -- <backup file>`, then `npm run invest`, and update the two GitHub secrets.
- **What this does not hide.** The code (including the strategy's rules), the back-test (`data/backtest.json`), and the public market data in `data/` (RBI rate history, FII/DII flows, NSE lists) are public. Anyone can see that the app exists and how it works, but not what it holds or recommends. The backup file the app exports is **not** encrypted. And a long password stops guessing but not a phone that is already unlocked.

## Files

```
src/
  types.ts, util.ts        shared shapes and numeric helpers
  data/                    yahoo.ts (prices), clean.ts (bad bars, unadjusted splits), universe.ts, panel.ts (aligning
                           Indian and foreign series without lookahead), rss.ts, feeds.ts
  signals/                 indicators.ts, macro.ts (market state and equity target), stock.ts (ranking)
  fund/                    config.ts (every rule in one place), costs.ts, ledger.ts (FIFO lots, fills), strategy.ts
                           (decide), sim.ts (a day, a back-test), report.ts, bias.ts, view.ts, journal.ts
  brain/                   events.ts, playbook.ts, forecast.ts, classify.ts, newsDesk.ts, brain.ts
engine/                    run.ts (the daily run), backtest.ts, store.ts (the encrypted state), secret.ts and credentials.ts
                           (the login), backup.ts (export and restore), common.ts
data/                      calendar.json, universe.json (fallback), backtest.json, and the live fund's state.enc.json (encrypted)
web/                       the investMental tab: screen.ts and one file per page, load.ts, ui.ts, invest.css
tests/                     node --test: costs, FIFO and fills, strategy, no-lookahead, data cleaning, news, playbook, forecast
```

The engine writes `public/data/invest/invest.enc.json` (the fund, the brain, the back-test and the full state in one encrypted file), which the page opens with the login. Every number on the page comes from it.
