// Builds one release and saves the files it made. This machine runs strangers' code, so nothing it says is
// trusted: it only hands over files, and compare.ts gives the verdict on another machine.
// Usage: node rebuild/build.ts WORKDIR OUTDIR '{"name","tag","sha"}'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type Attempt, BEST_FIRST, type Verdict, build, compare, guesses, nodeMajor, recipes, worst } from '../lib.ts'
import { type Release, idOf, open } from './release.ts'

const [workArg, out, json] = process.argv.slice(2)
const release: Release = JSON.parse(json)
mkdirSync(workArg, { recursive: true })
mkdirSync(out, { recursive: true })
const work = realpathSync(workArg)
const lane = join(work, 'lanes', idOf(release))
const save = (info: any) => writeFileSync(join(out, 'build.json'), JSON.stringify(info, null, 1) + '\n')

const a = await open(release, join(lane, 'peek'))
rmSync(join(lane, 'peek'), { recursive: true, force: true })
if (typeof a !== 'string') {
  const list = guesses(a)
  const first: number = recipes[a.name]?.node ?? nodeMajor(a)
  const others = [...new Set([Number(a.using.slice(4)), 24, 20, 16])].filter((n) => n !== first)
  let next: Attempt | undefined = list.length ? { scripts: list.shift()!, node: first } : undefined
  let best: { looks: Verdict; files: Map<string, Buffer>; info: any } | undefined
  let attempts = 0
  if (!next) save({ failed: 'no build command' })
  while (next && attempts < 3) {
    const t: Attempt = next
    attempts++
    console.log(`attempt ${attempts}: ${t.scripts.join(', ')} on Node ${t.node}, ${a.lock}`)
    const b = await build(work, lane, a, t, join(out, 'build.log'))
    // Only decides whether another attempt is worth it.
    const looks = b.failed ?? worst([...b.files].map(([f, now]) => compare(b.released.get(f)!, now)))
    console.log(`  ${looks}`)
    if (!best || BEST_FIRST.indexOf(looks) < BEST_FIRST.indexOf(best.looks))
      best = { looks, files: b.files, info: { failed: b.failed, node: t.node, scripts: t.scripts, leftUntouched: b.notWritten.length } }
    if (looks === 'exact match') break
    next = looks !== 'install failed' && list.length ? { scripts: list.shift()!, node: t.node }
      : others.length ? { scripts: t.scripts, node: others.shift()! } : undefined
  }
  if (best) {
    for (const [f, bytes] of best.files) {
      mkdirSync(dirname(join(out, 'files', f)), { recursive: true })
      writeFileSync(join(out, 'files', f), bytes)
    }
    save({ ...best.info, attempts })
  }
} else save({ failed: a })
rmSync(lane, { recursive: true, force: true })
