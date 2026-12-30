import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Event } from '../watch/rules.ts'
import { type Incident, SITE, incidents, lines, pageOf, summary } from './incidents.ts'

const LABEL = 'version-moved'
const BOT = 'github-actions[bot]'
const TOO_MANY = 10
const ATTEMPTS = 3
type Settings = { repository: string; token: string; discord?: string; pause?: number }
type Notice = { key: string; title: string; body: string; mark: string }

async function call(url: string, options: RequestInit, name: string, pause: number): Promise<any> {
  let problem = ''
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await new Promise((done) => setTimeout(done, pause))
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20_000) }).catch(() => undefined)
    if (response?.ok) return response.status === 204 ? undefined : response.json()
    problem = response ? `answered ${response.status}` : 'did not answer'
    if (response && response.status < 500 && response.status !== 429) break
  }
  throw new Error(`${name} ${problem}`)
}

const facts = (i: Incident) => `\`\`\`\`\`\`text\n${lines(i, 50).replaceAll('``````', "''''''")}\n\`\`\`\`\`\``
const CAUTION = 'A moved or deleted version can be an innocent correction. This is a record of what changed, not an accusation.'

export function notices(found: Incident[]): Notice[] {
  const mark = (id: string) => `<!-- check ${id} -->`
  if (found.length > TOO_MANY) {
    const { time } = found[0]
    return [{
      key: 'Many projects', mark: mark(`many ${time}`), title: `Many projects: ${found.length} changed in one check`,
      body: `${found.length} projects had versions moved or deleted in the check at ${time}. That many at once may be a mistake on our side.\n\n\`\`\`\`\`\`text\n${found.slice(0, 100).map((i) => `${i.repo}: ${summary(i)}`).join('\n')}\n\`\`\`\`\`\`\n\n${CAUTION}`,
    }]
  }
  return found.map((i) => ({
    key: i.repo, mark: mark(`${i.repo} ${i.time}`), title: `${i.repo}: ${summary(i)}`,
    body: `Seen in the check at ${i.time}.\n\n${facts(i)}\n\n${CAUTION}\n\n[Current status and history](${pageOf(i.repo)})`,
  }))
}

async function openOrUpdateIssue(notice: Notice, { repository, token, pause = 5_000 }: Settings): Promise<string> {
  const github = (path: string, body?: object) => call(`https://api.github.com/repos/${repository}${path}`, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'action-watchdog' },
  }, 'GitHub', pause)
  const text = `${notice.mark}\n${notice.body}`
  const open: any[] = await github(`/issues?state=open&labels=${LABEL}&per_page=100`)
  const issue = open.find((x) => x.user.login === BOT && x.title.startsWith(`${notice.key}: `))
  if (!issue) return (await github('/issues', { title: notice.title, body: text, labels: [LABEL] })).html_url
  const comments: any[] = await github(`/issues/${issue.number}/comments?per_page=100`)
  const alreadySaid = [issue, ...comments].some((x) => x.user.login === BOT && x.body.startsWith(notice.mark))
  if (!alreadySaid) await github(`/issues/${issue.number}/comments`, { body: text })
  return issue.html_url
}

const RED = 0xb3201c
const AMBER = 0xe0a030
export function discordMessage(title: string, details: string, link: string, urgent: boolean) {
  return { allowed_mentions: { parse: [] }, embeds: [{ title: title.slice(0, 250), url: link, color: urgent ? RED : AMBER, description: `\`\`\`\n${details.replaceAll('`', "'").slice(0, 3500)}\n\`\`\`` }] }
}

export async function send(events: Event[], settings: Settings): Promise<void> {
  const problems: string[] = []
  const attempt = async (work: () => Promise<unknown>) => { try { return await work() } catch (e: any) { problems.push(e.message) } }
  const toDiscord = (...message: Parameters<typeof discordMessage>) => settings.discord && attempt(() => call(`${settings.discord}?wait=true`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(discordMessage(...message)),
  }, 'Discord', settings.pause ?? 5_000))

  const alerts = incidents(events, 'alert')
  for (const notice of notices(alerts)) {
    const link = (await attempt(() => openOrUpdateIssue(notice, settings))) as string | undefined
    const incident = alerts.find((i) => i.repo === notice.key)
    await toDiscord(notice.title, incident ? lines(incident, 15) : alerts.map((i) => `${i.repo}: ${summary(i)}`).join('\n'), link ?? SITE, true)
    console.log(`${notice.title}: ${link ?? 'no issue'}`)
  }
  const reviews = incidents(events, 'review')
  if (reviews.length) {
    await toDiscord(`To review: short tags moved in ${reviews.length} project${reviews.length === 1 ? '' : 's'}`, reviews.map((i) => `${i.repo}\n${lines(i, 5)}`).join('\n\n'), reviews.length === 1 ? pageOf(reviews[0].repo) : SITE, false)
    console.log(`${reviews.length} to review`)
  }
  if (!settings.discord) console.log('No Discord address set, so nothing was sent there.')
  if (problems.length) throw new Error(problems.join('; '))
}

if (import.meta.main) {
  const file = join(import.meta.dirname, '../watch/data/events.jsonl')
  const all: Event[] = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
  const { CHECKED_AT, GITHUB_REPOSITORY, GITHUB_TOKEN, DISCORD_WEBHOOK } = process.env
  if (!CHECKED_AT || !GITHUB_REPOSITORY || !GITHUB_TOKEN) throw new Error('CHECKED_AT, GITHUB_REPOSITORY and GITHUB_TOKEN are needed')
  await send(all.filter((e) => e.time === CHECKED_AT), { repository: GITHUB_REPOSITORY, token: GITHUB_TOKEN, discord: DISCORD_WEBHOOK || undefined })
}
