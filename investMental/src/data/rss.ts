/** A news item from an RSS or Atom feed. */
export interface FeedItem {
  title: string;
  link: string;
  /** Publisher, when the feed names one per item (Google News does). */
  source: string;
  /** ISO time, or '' if the feed gave none. */
  published: string;
  summary: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…' };

/** Decodes the XML and HTML entities that turn up in headlines (&amp; &#39; &#x2019; &nbsp;). */
export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

const unwrap = (s: string) => s.replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '');
const text = (s: string) => decodeEntities(unwrap(s)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** One element's text inside `block`, ignoring namespace prefixes' case. */
function field(block: string, name: string): string {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  return m ? text(m[1]) : '';
}

/** ISO time from RFC 822 ("Mon, 30 Nov 2026 09:58:03 +0530") or ISO text; '' if it can't be read. */
export function parseDate(s: string): string {
  if (!s) return '';
  const t = Date.parse(s.trim());
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
}

/** Items from an RSS 2.0 or Atom feed. Tolerates stray markup and CDATA; returns [] for anything else. */
export function parseFeed(xml: string): FeedItem[] {
  const blocks = [...xml.matchAll(/<(item|entry)[\s>]([\s\S]*?)<\/\1>/gi)].map((m) => m[2]);
  const out: FeedItem[] = [];
  for (const b of blocks) {
    let title = field(b, 'title');
    if (!title) continue;
    let source = field(b, 'source');
    // Google News ends each title with " - Publisher".
    const cut = title.lastIndexOf(' - ');
    if (!source && cut > 20) {
      source = title.slice(cut + 3).trim();
      title = title.slice(0, cut).trim();
    } else if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)).trim();
    const href = /<link[^>]*href="([^"]+)"/i.exec(b)?.[1];
    out.push({
      title,
      link: href ?? field(b, 'link'),
      source,
      published: parseDate(field(b, 'pubDate') || field(b, 'published') || field(b, 'updated') || field(b, 'dc:date')),
      summary: field(b, 'description').slice(0, 300),
    });
  }
  return out;
}
