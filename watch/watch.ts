// Lists the tags of every watched repository and records what changed since the last run.
// Usage: node watch/watch.ts [DATA_DIR] [BASE_URL]
import { execFile } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type Event, type Repo, type Tags, check } from './rules.ts'

const AT_ONCE = 8
const data = process.argv[2] ?? join(import.meta.dirname, 'data')
const base = process.argv[3] ?? 'https://github.com'
const run = promisify(execFile)
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }

/** The commit behind every tag. Throws if the repository can't be listed. */
async function list(repo: string): Promise<Tags> {
  const { stdout } = await run('git', ['ls-remote', '--tags', `${base}/${repo}`], { env, timeout: 60_000, maxBuffer: 1 << 26 })
  const tags = new Map<string, string>()
  // Annotated tags come twice. The second line, ending in ^{}, has the commit.
  for (const [, sha, tag, commit] of stdout.matchAll(/^([0-9a-f]{40,64})\trefs\/tags\/(.+?)(\^\{\})?$/gm)) if (commit || !tags.has(tag)) tags.set(tag, sha)
  return Object.fromEntries([...tags].sort(([a], [b]) => (a < b ? -1 : 1)))
}

type State = { repos: Record<string, Repo>; unreachable: Record<string, string>; checked: string }
const file = (name: string) => join(data, name)
const read = (name: string, fallback: any) => (existsSync(file(name)) ? JSON.parse(readFileSync(file(name), 'utf8')) : fallback)
const time = new Date().toISOString()
const watched: string[] = read('repos.json', null) ?? (() => { throw new Error(`no repos.json in ${data}`) })()
const old: State = read('state.json', { repos: {}, unreachable: {}, checked: '' })
const next: State = { repos: {}, unreachable: {}, checked: time }
const events: Event[] = []

const queue = [...watched]
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let repo = queue.shift(); repo; repo = queue.shift()) {
    const before = old.repos[repo]
    let now: Tags
    try {
      now = await list(repo).catch(() => list(repo))
    } catch (e: any) {
      // A failed request says nothing about the tags, so keep what we knew.
      if (before) next.repos[repo] = before
      next.unreachable[repo] = old.unreachable[repo] ?? time
      console.log(`unreachable  ${repo}: ${String(e.stderr || e.message).trim().split('\n')[0]}`)
      continue
    }
    if (!before) {
      next.repos[repo] = { tags: now, waiting: {}, deleted: {}, since: time }
      console.log(`first look   ${repo}: ${Object.keys(now).length} tags`)
      continue
    }
    const result = check(repo, before, now, time)
    next.repos[repo] = result.after
    events.push(...result.events)
  }
}))
// GitHub being down must not look like a quiet hour.
if (Object.keys(next.unreachable).length === watched.length) throw new Error('no repository could be reached; nothing saved')

const order = { alert: 0, review: 1, info: 2 }
events.sort((a, b) => order[a.level] - order[b.level] || (a.repo + a.tag < b.repo + b.tag ? -1 : 1))
const short = (sha?: string) => sha?.slice(0, 8) ?? 'none'
for (const e of events) console.log(`${e.level.padEnd(7)} ${e.what.padEnd(8)} ${e.repo}@${e.tag} (${e.kind}) ${short(e.from)} -> ${short(e.to)}${e.note ? `, ${e.note}` : ''}`)

const ordered = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)))
// Events first: if the run dies in between, the next one reports them again instead of losing them.
if (events.length) appendFileSync(file('events.jsonl'), events.map((e) => JSON.stringify(e) + '\n').join(''))
writeFileSync(file('state.json.new'), JSON.stringify({ checked: time, unreachable: ordered(next.unreachable), repos: ordered(next.repos) }, null, 1) + '\n')
renameSync(file('state.json.new'), file('state.json'))
const count = (l: string) => events.filter((e) => e.level === l).length
console.log(`${watched.length} repositories, ${Object.values(next.repos).reduce((n, r) => n + Object.keys(r.tags).length, 0)} tags: ${count('alert')} alerts, ${count('review')} to review, ${count('info')} normal, ${Object.keys(next.unreachable).length} unreachable`)
