// Rebuilds one past release with chosen settings, to explain a mismatch. Never changes data/history/.
// Usage: node diagnose.ts WORKDIR OUTDIR ACTION TAG LOCK|- NODE SCRIPT...
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { attempt, checkout, inspect, recipes } from './lib.ts'
const [work, out, name, tag, lock, major, ...scripts] = process.argv.slice(2)
const a = JSON.parse(readFileSync('data/actions.json', 'utf8')).find((x: any) => x.name === name)
const { sha } = JSON.parse(readFileSync(`data/history/${name.replaceAll('/', '__')}@${tag}.json`, 'utf8'))
const id = `${name.replaceAll('/', '__')}@${tag}-${lock}-${major}-${scripts.join('+')}`.replaceAll(':', '_')
const lane = join(work, 'diagnose', id)
mkdirSync(join(lane, 'peek'), { recursive: true })
mkdirSync(out, { recursive: true })
await checkout(join(lane, 'peek'), a.repo, sha)
if (lock !== '-') recipes[name] = { ...recipes[name], lock }
const found = inspect(join(lane, 'peek'), a.dir, recipes[name])
if (typeof found === 'string') throw new Error(found)
const r = await attempt(work, lane, { name, repo: a.repo, dir: a.dir, tag, sha, ...found }, { scripts, node: Number(major) }, join(out, `${id}.log`), join(out, id))
writeFileSync(join(out, `${id}.json`), JSON.stringify(r, null, 2))
console.log(id, r.verdict, JSON.stringify(r.differing?.map((d: any) => [d.released, d.rebuilt, d.changedLines])))
rmSync(lane, { recursive: true, force: true })
