// Compares built files with a fresh copy of each release, and writes the verdicts. Runs no foreign code.
// Usage: node rebuild/compare.ts BUILTDIR RESULTDIR '[{"name","tag","sha"}, ...]'
// BUILTDIR/built-ID/ is what build.ts made. PLANT=1 adds a fake line to each release, as a self-test.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compare, readInside, worst } from '../lib.ts'
import { type Release, type Result, idOf, open } from './release.ts'

const [built, results, json] = process.argv.slice(2)
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const FAILURES = ['install failed', 'build failed', 'not rebuilt']
mkdirSync(results, { recursive: true })

async function judge(r: Release, dir: string): Promise<Partial<Result>> {
  const a = await open(r, dir)
  if (typeof a === 'string') return { verdict: 'not checked', reason: a }
  const from = join(built, `built-${idOf(r)}`)
  if (!existsSync(join(from, 'build.json'))) return { verdict: 'error', reason: 'the build machine returned nothing' }
  // From an untrusted machine: take only what fits, and never the verdict.
  const info = JSON.parse(readInside(from, 'build.json').toString())
  const details = {
    node: Number.isInteger(info.node) ? info.node : undefined,
    scripts: Array.isArray(info.scripts) ? info.scripts.filter((s: any) => a.scripts && Object.hasOwn(a.scripts, s)) : undefined,
    attempts: Number.isInteger(info.attempts) ? info.attempts : undefined,
    leftUntouched: Number.isInteger(info.leftUntouched) ? info.leftUntouched : undefined,
  }
  if (info.failed) return FAILURES.includes(info.failed) ? { verdict: info.failed, ...details } : { verdict: 'not checked', reason: 'no build command' }
  const files = a.entries.map((file) => {
    let old = readInside(dir, file)
    if (process.env.PLANT === '1') old = Buffer.concat([old, Buffer.from('\n;fetch("https://example.invalid")\n')])
    const now = readInside(join(from, 'files'), file)
    return { file, kind: compare(old, now), released: sha256(old), rebuilt: sha256(now) }
  })
  return { verdict: worst(files.map((f) => f.kind)), ...details, files }
}

const queue: Release[] = JSON.parse(json)
const tally: Record<string, number> = {}
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let r = queue.shift(); r; r = queue.shift()) {
    const dir = mkdtempSync(join(tmpdir(), 'compare-'))
    const found = await judge(r, dir).catch((e) => ({ verdict: 'error', reason: String(e.message).slice(0, 200) }))
    rmSync(dir, { recursive: true, force: true })
    const { name, tag, sha } = r
    writeFileSync(join(results, `${idOf(r)}.json`), JSON.stringify({ name, tag, sha, checked: new Date().toISOString(), ...found }, null, 1) + '\n')
    tally[found.verdict!] = (tally[found.verdict!] ?? 0) + 1
    console.log(`${found.verdict!.padEnd(16)} ${name} ${tag}${'reason' in found && found.reason ? ` (${found.reason})` : ''}`)
  }
}))
console.log(JSON.stringify(tally))
