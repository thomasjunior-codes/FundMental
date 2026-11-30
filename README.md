# FundMental (DashboardForStocks)

A dashboard for short-term fundamental trades. It lists NSE stocks with a **PE under 20**, **debt to equity under 0.5** and **promoters holding 40–75%**, and filters out companies with red flags (below). Built with Vite and TypeScript, it works on PC and on phones.

## Long-term score

Every stock, wherever it's listed, has a score out of 10 beside its ticker for a 5–10 year holding, in the Graham and Buffett tradition. Hover over it (or tap it on a phone) for the reasons. It's worked out in the page from the annual statements in the data file (`src/lib/score.ts`), so it's the same every time and explains itself.

| Pillar | Weight | Scored on |
|---|---|---|
| Quality & moat | 25% | ROCE averaged over the years reported (8% scores 0, 25% scores 10), how many years it was 15%+, and how steady the operating margin was |
| Valuation | 20% | PE (20 → 0, 8 → 10), Graham's PE × P/B test (45 → 0, 15 → 10; his ceiling is 22.5), dividend yield (4% scores 10) |
| Growth | 15% | Revenue and profit growth a year (15% and 18% score 10) |
| Financial strength | 15% | Debt to equity, interest cover, current ratio |
| Cash quality | 15% | Operating cash flow ÷ profit over three years, and years of positive free cash flow; not scored for financial companies |
| Shareholders | 10% | Promoter stake and its change in a year, and share dilution |

A pillar without figures is left out and the rest reweighted. 8+ is *Strong*, 6.5+ *Good*, 5+ *Fair*, below 5 *Weak*. It's a rules-based screen of reported numbers: it can't judge management, competition or the future, so treat it as a starting point for your own research, not advice. On the Stocks page, sort by it with *Score* in the stock column's header.

## Technical score

Beside the long-term score, every stock has a technical score out of 10, marked **T**, from the last year of daily prices and volumes (`src/lib/technical.ts`). Hover over it (or tap it) for the six readings:

| Reading | Weight | Scored on |
|---|---|---|
| Moving averages | 25% | Close above its 50, 100 and 200-day simple averages; 50-day EMA above the 200-day (golden-cross alignment); 50-day average rising. More than 35% above the 200-day counts as stretched |
| OBV & volume | 20% | On-balance volume trend over 20 days (does volume confirm the price?), volume on up days ÷ down days, and recent volume against the 50-day average |
| RSI (14) | 15% | Wilder's RSI: 55–65 scores best (momentum, not overbought); over 70 overbought, under 30 oversold |
| Support & resistance | 15% | Nearest swing low below and swing high above over six months, and the room to run against the risk to support; a close above the 3-month high is a breakout, below the 3-month low a breakdown |
| Trendline | 15% | A least-squares line through the last 60 closes: its slope a year, weighted by how cleanly prices follow it (R²) |
| Bollinger bands | 10% | Where the close sits in the 20-day, 2-σ bands (%B), and whether the bands are squeezed |

7+ is *Bullish*, 5.5+ *Positive*, 4+ *Neutral*, below 4 *Bearish*. It reads the chart, not the business, so pair it with the long-term score. On the Stocks page, sort by it with *Tech* in the stock column's header.

## Top picks this week

The first card on the dashboard: the eight stocks in the screen that are strongest on both scores now, ranked on the long-term score (45%), the technical score (40%) and the move over the last seven days (15%) (`src/lib/picks.ts`). A stock needs 6.5+ long-term and 5.5+ technical to make the list (a notch lower if fewer than four qualify), and one whose PE is inflated by a one-off gain is left out. Each pick shows its reasons, for instance *Strong cash quality · Above 50/100/200 DMA · OBV rising · RSI 62*. A shortlist to research, not advice.

## Top valuation & future-proof shares

Under the top picks: the eight stocks in the screen that are both fairly priced and built to last (`src/lib/futureproof.ts`). *Valuation* is the long-term score's valuation pillar (PE, Graham's PE × P/B, dividend yield). *Future-proof* blends the other five pillars: quality & moat 30%, growth 20%, financial strength 20%, cash quality 20%, shareholders 10% (a pillar with no figures is left out and the rest reweighted; a stock with no quality or growth figure isn't ranked). The two are combined with a harmonic mean, so the weaker one pulls the rank down. A stock needs 5.5+ valuation and 6.5+ future-proof (a point lower on each if fewer than four qualify), and one whose PE is inflated by a one-off gain is left out. A shortlist to research, not advice.

## Portfolio

The *Portfolio* tab (`#/portfolio`, `src/lib/portfolio.ts`, `src/screens/portfolio.ts`). Add any NSE stock or ETF by symbol or company name; **a security is all that's needed**, and quantity and average buy price are optional (add them when adding, or later with *Edit*). Holdings are saved in the browser (`localStorage`, key `fm.portfolio.v1`) and never uploaded. While `npm run dev` or `npm run preview` is running they are also written to **`data/portfolio.json`** in the project folder (`scripts/portfolioFile.ts`, git-ignored, so it never reaches GitHub). When that file exists it wins at start-up; a portfolio that so far lived only in the browser is written to it the first time. Hosted copies and the Android app have no such endpoint and keep using browser storage; *Import, export and backup* moves them between browsers (a JSON export, or pasted `SYMBOL, quantity, average price` lines from a broker).

What you get: where each holding stands against the screen (in the screen, filtered out and why, outside it, ETF), its long-term and technical scores, PE and last price. With quantities: value, weight and today's move; with average prices too: profit and loss. Insights: red flags, how much passes the screen, concentration by holding and sector, median PE against the Nifty's, average long-term score, chart checks (below the 200-day average, near lows), FII stake changes, profit and loss, and top valuation & future-proof shares you don't hold. A holding can be valued from the screen's data or from `public/data/quotes.json` (a price for every NSE equity and ETF, written by `npm run refresh` and `npm run market`), so stocks outside the screen are priced too, as of that file's date.

## PE checks

Yahoo's PE for Indian stocks is sometimes far off: after a split or bonus it can divide today's price by the old earnings per share (BYKE showed 0.96 and ZF Commercial Vehicle 2.3), and a few companies' statements come in US dollars. So every PE is checked against the company's own profit (`src/lib/pe.ts`):

- The refresh reads the last four quarters' profit; if market cap ÷ that profit differs from Yahoo's PE by more than 30%, it's used instead.
- Without it, a PE under 30% of what the latest annual profit gives is replaced by that figure.
- A PE under 3 that the accounts do support is kept, with a note that a one-off gain (an asset or stake sale) is probably behind it.
- Statements reported in dollars are converted, so P/B and the dividend yield (and the score) come out right.

A corrected PE is marked with * (hover for why). A stock whose corrected PE is 20 or more moves to *Filtered out* under *PE over the limit*; so does one whose PE has risen past 20 with its share price since the last refresh.

## Red flags

A stock that passes the numbers above is still filtered out for any one of these. The Stocks page lists every filtered-out stock with its reasons.

| Check | Rule | Source |
|---|---|---|
| Profits vs cash flow | Operating cash flow under 50% of net profit over the last three years, or other income above 50% of pre-tax profit | Yahoo annual statements |
| Balance sheet & working capital | Receivable days up 1.5× in two years to 90+ days, or inventory days up 1.5× to 120+ days | Yahoo annual statements |
| Governance | In the last two years: statutory auditor resigned, a default, fraud or arrest disclosed, or a forensic audit; or promoters cut their stake by 5+ points in a year (a sell-down from above 75% to meet the minimum public shareholding doesn't count) | NSE announcements and shareholding patterns |
| Regulatory | On NSE's long-term ASM, GSM (including insolvency) or ESM surveillance lists | NSE |

The cash-flow and balance-sheet checks are skipped for financial companies (Yahoo's *Financial Services* sector), whose cash flow swings with money lent or held for clients.

Not checked, because there's no free data to screen: **related-party transactions** (NSE and BSE publish them only as per-company filings), **promoter pledges** (NSE's pledge feed returns no data), and **global sanctions lists** (they don't map to NSE symbols). Late payment of fines or dues to an authority isn't counted either: NSE's category for it mostly catches routine tax and penalty delays.

**Dashboard: market and economy**
- **Nifty 50 valuation.** PE since April 2021, with its median, price to book, dividend yield and earnings yield. It reads *cheap* in the bottom quarter of that history and *expensive* in the top quarter.
- **Nifty 50 trend.** The index against its 200-day average, and how many stocks in the screen are above theirs (breadth).
- **FII / DII flows.** Whether foreign institutions are buying or selling Indian shares: the last day's FII and DII figures, monthly FPI flows for two years (blue bars buying, red selling), a short read of the trend, and daily FII and DII charts once a week of days is saved. Beside it, the top 10 stocks in the screen where FIIs or DIIs raised or cut their stake most in the latest quarter.
- **India VIX.** The market's fear gauge: under 13 is calm, over 20 is nervous.
- **Brent crude.** India imports most of its oil, so a rise of more than 5% in a month reads as bad for India, and a fall as good.
- **Rupee vs dollar.** USD/INR over the last year. If the dollar rose more than 0.5% this month, the card reads *good for exporters*; if it fell more than 0.5%, *bad for exporters*. It also lists the exporters in the screen: IT services, software, pharma and textiles.
- **RBI repo rate.** The current rate and its history since 2022, with what the trend means for vehicle stocks, bonds and gold, and the vehicle stocks in the screen.
- **Gold.** In rupees per 10 g, with how the rate trend tends to move it.
- **Below the 200-day average.** Stocks whose last close is under their 200-session average, furthest below first.

**Dashboard: stocks near their lows**
- **52-week, 26-week and 4-week lows.** Stocks closing within 1%, 3% or 5% of their low (you pick). Each stock appears only under the longest window it qualifies for. So the 26-week list is stocks not already near their 52-week low, and the 4-week list holds only fresh dips.

**Dashboard: on Google this week** (at the bottom)
- **Google searches this week.** The ten most searched and ten fastest-rising "*company* share price" searches in India over the past seven days, from Google Trends, each matched to its NSE stock and tagged *In your screen*, *Filtered out* or *Outside the screen*. Indices are left out. Searching measures attention after news or a big move, not quality.

In every table and long list the column names stay in view under the page header while you scroll (on a phone, where tables also scroll sideways, a copy of the heading row follows the table; `src/ui/stickyHead.ts`). Every widget can be collapsed to its header with the arrow at its top right; a collapsed widget still shows its signal. Every stock shows its symbol with PE and D/E. Hover over a symbol to see what the company does; on a phone, tap it once to see that and tap again (or use the link) to open it on NSE. Prices are only used for the calculations and are never shown.

**Age.** The Stocks and ETFs tables have an *Age* column. For a company it's the years since it was founded or incorporated, read from the company profile; when the profile doesn't say, it's the years since it listed on NSE (marked *Listed 2008* rather than *Est. 1968*). For an ETF it's the time since it listed on NSE, which is about when the fund started. A full `npm run refresh` fills in founding years; `node scripts/add-ages.ts` adds listing dates to an older data file.

**Stocks:** how stocks are picked (a funnel from all NSE equities to the screen, with each rule), a sector pie (top five sectors plus Other, by number of stocks or by market cap; pick a sector to filter the table), then every stock in the screen with PE, D/E, ROCE %, dividend yield %, promoter % and market cap, sortable by any of them, with a search box. Switch to *Filtered out* to see the stocks that were removed and why, filterable by reason.

ROCE is the latest year's operating profit (EBIT) ÷ (total assets − current liabilities). Dividend yield is the dividends paid in the last year, special dividends included, as a percent of the last close.

**ETFs:** every ETF on NSE, laid out like the Stocks page: a folded *How to read this page* card, a category pie (Broad market, Sector & theme, Factor & strategy, Gold, Silver, Debt & liquid, International), and a table split into *Liquid* (₹1 crore or more traded a day on average over 20 sessions) and *Thinly traded*. Columns: fund house, what it tracks, the PE of the index it follows (equity ETFs on NSE indices), premium or discount to iNAV, 1-year and 30-day returns, distance from the 52-week high, position against the 200-day average, and average daily traded value; all sortable, with a search box. Hover over a symbol for its price, iNAV and index PE, PB and dividend yield. Expense ratio and AUM aren't shown: there's no free daily source for them.

The header switches between the system theme, light and dark. Collapsed widgets, the theme, the lows threshold and the pie's measure are remembered per browser.

## Data

`npm run refresh` builds `public/data/snapshot.json` and `public/data/about.json` (what each company does), the only data the page reads. It takes about seven minutes and uses free sources with no API key:

| What | Source |
|---|---|
| List of NSE equities (EQ and BE series) | NSE's `EQUITY_L.csv`, falling back to `data/EQUITY_L.csv` if NSE refuses |
| PE, market cap | Yahoo Finance quote API, 100 stocks per request |
| Debt to equity, sector, industry, company description | Yahoo Finance, per stock, only for those with a PE under 20 |
| Promoter holding (each quarter) | NSE shareholding patterns, per stock passing PE and D/E |
| Surveillance lists (ASM, GSM, ESM) | NSE, three requests |
| Annual statements (cash flow, profit, receivables, inventory, EBIT, assets) | Yahoo Finance, per stock with promoters at 40–75% |
| Two years of company announcements | NSE, per stock with promoters at 40–75% |
| A year of daily prices and dividends | Yahoo Finance, per stock with promoters at 40–75% |
| Nifty 50, India VIX, Brent crude, USD/INR, gold | Yahoo Finance (`^NSEI`, `^INDIAVIX`, `BZ=F`, `INR=X`, `GC=F`); gold is converted to ₹ per 10 g before Indian duties |
| Nifty 50 PE, PB, dividend yield since April 2021 | niftyindices.com, a year per request; if it can't be reached, the card says so |
| Daily FII and DII net buying | NSE (`fiidiiTradeReact`), latest day only, when NSE answers; and Moneycontrol's FII/DII page (last thirty sessions), which fills any days a refresh missed. Both are kept in `data/fii-dii-daily.json`, so the history grows and heals itself |
| Monthly FPI net investment in equity | NSDL, this year and last |
| ETF list, category, fund house | NSE's `eq_etfseclist.csv`, falling back to `data/eq_etfseclist.csv` |
| ETF price, iNAV, 52-week high, 1-year and 30-day returns | NSE (`/api/etf`), one request |
| Index PE, PB, dividend yield for equity ETFs | NSE (`/api/allIndices`), one request |
| ETF scheme names; a year of prices and volumes (liquidity, 200-day average) | Yahoo Finance |
| Most searched and rising stocks | Google Trends related searches for "share price" in India over seven days. Google has no public Trends API, so this uses the two endpoints its website calls, once a day; if Google refuses (it limits unofficial use), the widget says so and the rest of the refresh carries on |
| FII and DII holding per stock | The shareholding XBRL each company files with NSE every quarter; the split for each filed quarter is kept in `data/holdings.json`, so only new filings are downloaded |
| Repo rate | Read from rbi.org.in; past changes are kept in `data/repo-history.json` |

A few details:

- A loss-making company (no PE) or one with negative equity is left out. So is a company with no debt figure on Yahoo, which mostly means banks and NBFCs.
- A one-day price move beyond NSE's 20% circuit limit means a split, bonus or demerger that Yahoo hasn't adjusted for. When the refresh sees one, it uses only the prices after it. A window the remaining history doesn't cover, such as the 52-week low of a recent listing, is left out.
- When RBI's site shows a new repo rate, the refresh adds it to `data/repo-history.json`, dated the day it was noticed.

## Locked app, public repository

The whole app is locked behind a username and password, so this repository and its website can be public. Every data file is published **encrypted** (AES-256-GCM): `npm run build` seals the app's data into `dist/data/app.enc.json` and the fund writes its own encrypted files, and the app decrypts on your device after you sign in. Make the login with `npm run invest:login` (saved to the git-ignored `investMental/.credentials.json`), and add the same two values as GitHub Actions secrets `INVEST_USER` and `INVEST_PASS`; without them the workflows' builds fail rather than publish anything readable. Details and what stays public are in the [investMental README](investMental/README.md#privacy-the-repository-can-be-public-because-the-funds-data-is-encrypted). `npm run dev` serves the plain local files and is not locked.

## Run it

Needs Node.js 22.18 or newer.

```bash
npm install
npm run refresh   # fetch today's data
npm run dev       # http://localhost:5174
```

Other scripts: `npm run market` (just the market widgets and `quotes.json`, under a minute, no NSE API), `npm run data` (`update` then `market`), `npm run update` (just the day's prices on the existing data file: closes, lows, averages, 7-day moves, technical scores, PE moved with the price, ETF returns and the market charts; a minute or two, no NSE), `npm test` (screening and indicator maths, and investMental's engine), `npm run invest` and `npm run invest:backtest` (see below), `npm run typecheck`, `npm run build` (writes `dist/`).

## Publish it, refreshed every day

`.github/workflows/publish.yml` runs every weekday at 18:00 IST (after the market closes), on every push to `main`, and on demand. It refreshes the data, builds the site and publishes it to GitHub Pages. Turn it on once under **Settings → Pages → Build and deployment → Source: GitHub Actions**. Open the Pages address on your phone and add it to the home screen. GitHub Pages is free for public repositories; a private repository needs a paid plan.

The full refresh needs NSE's APIs for promoter holdings and announcements. NSE sometimes blocks cloud servers. When it blocks GitHub's, the workflow doesn't publish a half-checked screen; it downloads the data already on the site, brings the prices up to date from Yahoo (`npm run update`) and publishes that, so the prices, technical scores and market charts keep moving while the company filings wait. Either way it then runs `npm run market`, which refreshes the widgets that don't need NSE's API: FII/DII flows, NSDL's FPI figures, Nifty's PE, the repo rate, Google Trends and the prices behind the Portfolio page. To refresh the company filings too, run `npm run refresh` and `npm run build` on your own computer.

## investMental: a simulated fund manager

The **investMental** tab is a sub-project (`investMental/`, with its own [README](investMental/README.md)): a pretend ₹5,00,000 fund that trades Nifty 200 stocks and a gold ETF to beat a Nifty 50 index fund. It reads the news and the macro picture, learns from how the market reacted to events in the past, logs every trade with its reason and a clean profit and loss report, and charts itself against the index fund. No real money is involved. The fund's data is encrypted (AES-256-GCM, with a username and password), so this repository and the website can be public: see "Privacy" in the [investMental README](investMental/README.md) for setting up the login and the two GitHub secrets, `INVEST_USER` and `INVEST_PASS`.

`npm run invest` runs it once. It decides and trades in the afternoon session at the live price, before the 3:30 pm close. The workflow `invest.yml` does this every weekday at 14:00 IST and commits the fund's files, so it trades without anyone checking; `npm run invest:backtest` replays its rules over 2012–today. The back-test is evidence the rules are sensible, not a promise: it flatters itself by using today's Nifty 200, and the page says by how much.

## Android app (phones, tablets, Android TV)

One APK runs on any Android phone or tablet (Android 7.0 and newer, any screen size, either orientation) and on Android TV / Google TV, where it appears on the home screen with its banner. It's the same page wrapped with Capacitor 8.

```bash
npm run refresh   # optional: fresh data to build into the APK
npm run apk       # builds builds/FundMental-<version>.apk
```

Needs JDK 21 and the Android SDK (platform 36), as for DividendMonitor; the script finds the SDK in its usual place if `ANDROID_HOME` isn't set.

- **Data.** The APK carries the data from when it was built, so it works offline. On every start it also fetches the published site's data (`https://thomasjunior-codes.github.io/FundMental/`, or `VITE_DATA_URL` at build time) and shows whichever is newer. GitHub Pages needs a public repository (or a paid plan), so for a private repository that fetch finds nothing.
- **Daily prices in the app.** So it never sits on old prices, the app reads the latest daily prices itself from Yahoo's chart API (through Android's native HTTP; a web page would be blocked) on start, when it's brought back to the front, and with the ↻ button in the header: about 900 small requests, a minute or so, run again once they're three hours old or older than the last market close (15:40 IST). It recomputes each stock's close, 52/26/4-week lows, 200-day average, 7-day move and technical score; moves PE, market cap and dividend yield with the price; updates ETF prices and returns; redraws the Nifty, VIX, crude, rupee and gold charts; and carries the Nifty PE past niftyindices.com's last day by the index's moves. The header shows the prices' date and when they were checked. After the prices it reads the past seven days' Google searches (at most once a day), matched against every NSE equity in `public/data/equities.json`; Google limits unofficial use, so when it doesn't answer the card says which week it's showing. That call goes through the app's own small native plugin (`android/app/src/main/java/com/buttermilkstudios/RawHttpPlugin.java`), because Capacitor's HTTP plugin can't read Google's replies; `scripts/android-plugins.mjs` lists it in `capacitor.plugins.json` after each `cap sync`. The result is kept on the phone, so it opens with the latest prices even offline. Company filings, promoter holdings, red flags and FII/DII flows change only with a full `npm run refresh` and a new APK.
- **TV remote.** The D-pad moves focus to the nearest button, link or chart in that direction (the same rules as Android's own focus finder), with a heavy focus ring; focusing a ticker or score opens its tooltip, Select presses, Back closes a tooltip, then returns to the dashboard, then leaves the app.
- **Install.** Copy the APK to the device and open it (allow installs from that source when asked), or `adb install builds/FundMental-0.1.0.apk`. On a TV, sideload with a USB stick and a file manager, or `adb connect <tv-ip>` then `adb install`.
- **Signing.** `npm run apk` makes a debug-signed APK, fine for installing on your own devices. Publishing on Google Play needs a release build signed with your own key.
- **Icons.** The launcher icon and splash use a vector mark (`android/app/src/main/res/drawable/ic_launcher_foreground.xml`); `npm run android:assets` redraws the PNG icons for older phones and the TV banner.

## Layout

```
scripts/refresh.ts     builds the snapshot (run by Node directly; no build step)
scripts/market.ts      refreshes only the widgets that don't need NSE's API (FII/DII, FPI, Nifty PE, repo, Trends, quotes.json)
scripts/sources.ts     those sources, shared by refresh.ts and market.ts
scripts/apk.mjs        builds the Android APK; android-assets.mjs draws its icons and TV banner
android/               the Android project (Capacitor), with TV launcher and banner in its manifest
data/                  repo rate history, daily FII/DII flows, FII/DII holding per quarter, fallback NSE list
                       (the refresh adds to the first three; the GitHub workflow commits them back)
src/
  main.ts              header, routing (#/, #/stocks, #/etfs, #/portfolio, #/invest), footer
  data.ts              loads the data file (in the app: the newer of live and built-in)
  native.ts            Android only: back button, system bars, reload when stale
  screens/home.ts      dashboard cards (screens/picks.ts: top picks this week; futureproof.ts: valuation & future-proof)
  screens/portfolio.ts the Portfolio page (lib/portfolio.ts: holdings, valuation, insights)
  screens/stocks.ts    sortable table
  live.ts              Android only: the app's own price update, kept on the phone
  lib/                 screen rules, lows and 200-day average, market and macro signals, sectors, formatting;
                       technical.ts (technical score), update.ts (daily price update), pe.ts (PE checks),
                       picks.ts (top picks), age.ts (company and fund age), prepare.ts (all of that before drawing)
  ui/                  DOM helpers, line chart, sector pie, collapsible cards, company tooltip, theme switch
  styles/              tokens (light and dark), layout
tests/                 node --test
investMental/          the simulated fund: engine/ (daily run), src/ (strategy, learning, news), web/ (its tab), data/, tests/
```

For information only; not investment advice.
