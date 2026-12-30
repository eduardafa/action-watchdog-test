import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type Event, type Tags, kindOf } from '../watch/rules.ts'

const here = import.meta.dirname
const run = promisify(execFile)
export type Case = { repo: string; start: string; end: string; before: Tags; moved: Tags; beforeFrom: 'archive' | 'today'; archived?: string; snapshot?: string; sources: string[] }
export type Check = { alerts: number; reviews: number; normal: number }
export type Replay = {
  repo: string; start: string; end: string; tags: number; moved: number; versionsMoved: number; beforeFrom: string; archived?: string; snapshot?: string; sources: string[]
  quiet: Check; first: Check; second: Check; restored: Check; caught: 'alert' | 'review' | 'missed'; page: string; examples: { tag: string; from: string; to: string }[]
}
export const cases: Case[] = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8'))

export async function replay(attack: Case): Promise<Replay> {
  const attacked = { ...attack.before, ...attack.moved }
  let served = attack.before
  const server = createServer((request, response) => {
    if (request.url?.split('?')[0] !== `/${attack.repo}/info/refs`) return response.writeHead(404).end()
    response.writeHead(200, { 'Content-Type': 'text/plain' }).end(Object.entries(served).map(([tag, sha]) => `${sha}\trefs/tags/${tag}\n`).join(''))
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const root = mkdtempSync(join(tmpdir(), 'replay-'))
  try {
    const data = join(root, 'watch/data')
    mkdirSync(data, { recursive: true })
    mkdirSync(join(root, 'page'))
    copyFileSync(join(here, '../page/notes.json'), join(root, 'page/notes.json'))
    writeFileSync(join(data, 'repos.json'), JSON.stringify([attack.repo]))
    const eventFile = join(data, 'events.jsonl')
    const events = (): Event[] => (existsSync(eventFile) ? readFileSync(eventFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [])
    const check = async (tags: Tags): Promise<Check> => {
      served = tags
      const seenBefore = events().length
      await run(process.execPath, [join(here, '../watch/watch.ts'), data, `http://127.0.0.1:${(server.address() as AddressInfo).port}`])
      const count = (level: string) => events().slice(seenBefore).filter((e) => e.level === level).length
      return { alerts: count('alert'), reviews: count('review'), normal: count('info') }
    }
    await check(attack.before)
    const quiet = await check(attack.before)
    const first = await check(attacked)
    const second = await check(attacked)
    await run(process.execPath, [join(here, '../page/build.ts'), join(root, 'out'), root])
    const page = readFileSync(join(root, 'out/index.html'), 'utf8').match(/<tbody>\s*<tr>.*?<span class="status \w+">([^<]+)</s)![1]
    const restored = await check(attack.before)
    const moved = Object.keys(attack.moved)
    const versions = moved.filter((tag) => kindOf(tag, attack.before) === 'version')
    const { repo, start, end, beforeFrom, archived, snapshot, sources } = attack
    return {
      repo, start, end, tags: Object.keys(attack.before).length, moved: moved.length, versionsMoved: versions.length, beforeFrom, archived, snapshot, sources,
      quiet, first, second, restored, caught: first.alerts ? 'alert' : first.reviews || second.reviews ? 'review' : 'missed', page,
      examples: (versions.length ? versions : moved).slice(-3).map((tag) => ({ tag, from: attack.before[tag], to: attack.moved[tag] })),
    }
  } finally {
    server.close()
    rmSync(root, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const results = await Promise.all(cases.map(replay))
  writeFileSync(join(here, 'results.json'), JSON.stringify(results, null, 1) + '\n')
  for (const r of results) console.log(`${r.repo}: ${r.moved} of ${r.tags} tags moved, first check ${r.first.alerts} alerts, second check ${r.second.reviews} to review, page says "${r.page}"`)
}
