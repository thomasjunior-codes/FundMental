import { parseFeed, type FeedItem } from './rss.ts';
import { sleep } from '../util.ts';
import { UA } from './yahoo.ts';

export interface Feed {
  name: string;
  url: string;
  /** Official sources count for more: one RBI or Fed notice is enough to act on. */
  official?: boolean;
}

/** Searches on Google News: it gathers the headlines of many publishers, which lets the desk see how widely a story runs. */
const SEARCHES = [
  'Sensex Nifty',
  'RBI repo rate monetary policy',
  'India inflation CPI GDP',
  'FII FPI selling buying',
  'crude oil Brent price',
  'rupee dollar',
  'US Federal Reserve interest rates',
  'Wall Street stocks',
  'India stock market',
  'tariff trade India US',
  'war Middle East markets oil',
  'SEBI order stock',
  'India company fraud default probe',
  'India budget GST tax',
];

const google = (q: string): Feed => ({ name: `Google News: ${q}`, url: `https://news.google.com/rss/search?q=${encodeURIComponent(q)}+when:2d&hl=en-IN&gl=IN&ceid=IN:en` });

export const FEEDS: Feed[] = [
  ...SEARCHES.map(google),
  { name: 'Economic Times Markets', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms' },
  { name: 'Economic Times Top Stories', url: 'https://economictimes.indiatimes.com/rssfeedstopstories.cms' },
  { name: 'Economic Times Economy', url: 'https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms' },
  { name: 'Mint Markets', url: 'https://www.livemint.com/rss/markets' },
  { name: 'Mint Economy', url: 'https://www.livemint.com/rss/economy' },
  { name: 'BusinessLine Markets', url: 'https://www.thehindubusinessline.com/markets/feeder/default.rss' },
  { name: 'BusinessLine Economy', url: 'https://www.thehindubusinessline.com/economy/feeder/default.rss' },
  { name: 'Business Standard Markets', url: 'https://www.business-standard.com/rss/markets-106.rss' },
  { name: 'Business Standard Economy', url: 'https://www.business-standard.com/rss/economy-102.rss' },
  { name: 'Times of India Business', url: 'https://timesofindia.indiatimes.com/rssfeeds/1898055.cms' },
  { name: 'RBI press releases', url: 'https://www.rbi.org.in/pressreleases_rss.xml', official: true },
  { name: 'US Federal Reserve press releases', url: 'https://www.federalreserve.gov/feeds/press_all.xml', official: true },
];

/** Headlines older than this are left out. */
export const MAX_AGE_HOURS = 72;

export interface Fetched {
  items: (FeedItem & { official: boolean })[];
  ok: number;
  failed: string[];
}

/** Reads every feed (failures are skipped, not fatal) and returns the recent items, each tagged with its publisher. */
export async function fetchFeeds(now: Date = new Date()): Promise<Fetched> {
  const read = async (feed: Feed) => {
    const res = await fetch(feed.url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = parseFeed(await res.text());
    if (!items.length) throw new Error('no items');
    return items;
  };
  const results = await Promise.all(
    FEEDS.map(async (feed) => {
      // One retry: a feed that is briefly busy shouldn't cost the day its headlines.
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          return { feed, items: await read(feed) };
        } catch {
          if (attempt < 2) await sleep(2_000);
        }
      }
      return { feed, items: null };
    }),
  );
  const cutoff = now.getTime() - MAX_AGE_HOURS * 3_600_000;
  const items: Fetched['items'] = [];
  const failed: string[] = [];
  let ok = 0;
  for (const { feed, items: got } of results) {
    if (!got) {
      failed.push(feed.name);
      continue;
    }
    ok++;
    const publisher = feed.name.startsWith('Google News') ? '' : feed.name.replace(/ (Markets|Economy|Top Stories|press releases|Business)$/, '');
    for (const it of got) {
      if (it.published && Date.parse(it.published) < cutoff) continue;
      items.push({ ...it, source: it.source || publisher, official: !!feed.official });
    }
  }
  return { items, ok, failed };
}
