import type { Event } from '../watch/rules.ts'
import { SITE, incidents, lines, pageOf, summary } from './incidents.ts'

const MOST_ITEMS = 100
const MOST_LINES = 20

export function feed(events: Event[], h: (s: unknown) => string): string {
  const items = incidents(events, 'alert').sort((a, b) => (a.time < b.time ? 1 : -1)).slice(0, MOST_ITEMS)
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>Action Watchdog</title>
<link>${SITE}/</link>
<atom:link href="${SITE}/feed.xml" rel="self" type="application/rss+xml"/>
<description>Versions of popular GitHub Actions that moved or were deleted after release. That can be an innocent correction.</description>
<language>en</language>
${items.map((i) => `<item>
<title>${h(`${i.repo}: ${summary(i)}`)}</title>
<link>${h(pageOf(i.repo))}</link>
<guid isPermaLink="false">${h(`${i.repo}@${i.time}`)}</guid>
<pubDate>${new Date(i.time).toUTCString()}</pubDate>
<description>${h(`<pre>${h(lines(i, MOST_LINES))}</pre>`)}</description>
</item>`).join('\n')}
</channel>
</rss>
`
}
