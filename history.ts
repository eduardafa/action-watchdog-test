// Rebuilds the 10 releases before the newest one of each action. See docs/past-releases-plan.md.
// Usage: node history.ts WORKDIR [ACTION...]     One JSON file per release goes to data/history/.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Action, type Attempt, BEST_FIRST, attempt, checkout, guesses, inspect, nodeMajor, recipes, run } from './lib.ts'

const HOW_MANY = 10
const AT_ONCE = 4
const work = realpathSync(process.argv[2])
const only = process.argv.slice(3)
const EXTRA = [{ name: 'tj-actions/changed-files', repo: 'tj-actions/changed-files', dir: '', tag: 'v46.0.4' }]
const actions = [...JSON.parse(readFileSync('data/actions.json', 'utf8')), ...EXTRA].filter((a: any) => !only.length || only.includes(a.name))

const parts = (t: string) => t.replace(/^v/, '').split('.').map(Number)
const newerFirst = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)]
  return y[0] - x[0] || y[1] - x[1] || (y[2] ?? 0) - (x[2] ?? 0)
}

async function past(a: any): Promise<{ tag: string; sha: string }[]> {
  const { stdout } = await run('git', ['ls-remote', '--tags', `https://github.com/${a.repo}`], { maxBuffer: 1 << 26 })
  const tags = new Map<string, string>()
  // Annotated tags appear twice; the line ending in ^{} has the commit.
  for (const [, sha, tag, peeled] of stdout.matchAll(/^(\w+)\trefs\/tags\/(v?\d+\.\d+(?:\.\d+)?)(\^\{\})?$/gm)) if (peeled || !tags.has(tag)) tags.set(tag, sha)
  const seen = new Set([tags.get(a.tag)])
  return [...tags].filter(([t]) => newerFirst(a.tag, t) < 0 && t !== a.tag).sort(([x], [y]) => newerFirst(x, y))
    .map(([tag, sha]) => ({ tag, sha })).filter(({ sha }) => !seen.has(sha) && seen.add(sha)).slice(0, HOW_MANY)
}

async function release(a: any, { tag, sha }: { tag: string; sha: string }) {
  const id = `${a.name.replaceAll('/', '__')}@${tag}`
  const file = `data/history/${id}.json`
  if (existsSync(file)) return
  const lane = join(work, 'lanes', a.name.replaceAll('/', '__'))
  const log = `data/history/${id}.log`
  rmSync(log, { force: true })
  const started = Date.now()
  const save = (more: any) => {
    writeFileSync(file, JSON.stringify({ name: a.name, tag, sha, ...more, seconds: Math.round((Date.now() - started) / 1000) }, null, 2) + '\n')
    console.log(`${(more.verdict ?? 'not scored').padEnd(16)} ${a.name} ${tag}${more.skip ? ` (${more.skip})` : ''}`)
  }
  let date: string | undefined
  try {
    const peek = join(lane, 'peek')
    rmSync(peek, { recursive: true, force: true })
    mkdirSync(peek, { recursive: true })
    date = await checkout(peek, a.repo, sha)
    const found = inspect(peek, a.dir, recipes[a.name])
    rmSync(peek, { recursive: true, force: true })
    if (typeof found === 'string') return save({ date, skip: found })
    const info: Action = { name: a.name, repo: a.repo, dir: a.dir, tag, sha, ...found }
    const list = guesses(info)
    if (!list.length) return save({ date, skip: 'no build command' })

    const first = nodeMajor(info)
    const others = [...new Set([Number(info.using.slice(4)), 24, 20, 16])].filter((n) => n !== first)
    let next: Attempt | undefined = { scripts: list.shift()!, node: first }
    let best: any
    const tried: any[] = []
    while (next && tried.length < 3) {
      const t: Attempt = next
      const result = await attempt(work, lane, info, t, log, `data/history/${id}`)
      tried.push({ ...t, verdict: result.verdict })
      if (!best || BEST_FIRST.indexOf(result.verdict) < BEST_FIRST.indexOf(best.verdict)) best = { ...result, ...t }
      if (result.verdict === 'exact match') break
      // A failed install points to the Node version; anything else, to the command.
      next = result.verdict !== 'install failed' && list.length ? { scripts: list.shift()!, node: t.node }
        : others.length ? { scripts: t.scripts, node: others.shift()! } : undefined
    }
    save({ date, ...best, tried })
  } catch (e: any) {
    save({ date, verdict: 'error', message: String(e.message).slice(0, 400) })
  }
  rmSync(join(lane, 'job'), { recursive: true, force: true })
}

mkdirSync('data/history', { recursive: true })
const queue = [...actions]
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  while (queue.length) {
    const a = queue.shift()
    // Same repo, one at a time, so its releases can share downloads.
    for (const r of await past(a)) await release(a, r)
    rmSync(join(work, 'lanes', a.name.replaceAll('/', '__')), { recursive: true, force: true })
  }
}))
console.log('finished')
