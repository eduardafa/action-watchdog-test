// What the build, compare and plan steps share: which release to check, and its folder name.
import { type Action, checkout, inspect, recipes } from '../lib.ts'
import { mkdirSync } from 'node:fs'

export type Release = { name: string; tag: string; sha: string }
export type Result = Release & {
  checked: string; verdict: string; reason?: string; node?: number; scripts?: string[]; attempts?: number
  files?: { file: string; kind: string; released: string; rebuilt: string }[]; leftUntouched?: number
}
/** The highest plain version, like v1.2.3. Betas and odd names don't count. */
export function newest(tags: Record<string, string>): string | undefined {
  const parts = (t: string) => t.match(/^v?(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number)
  return Object.keys(tags).filter(parts).sort((a, b) => {
    const [x, y] = [parts(a)!, parts(b)!]
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]
  })[0]
}
const SAFE = /^[\w.@+-]+$/
/** Folder-safe name. Tags can contain slashes; anything stranger is refused. */
export function idOf({ name, tag, sha }: Release): string {
  const id = `${name}@${tag}`.replaceAll('/', '__')
  if (!SAFE.test(id) || !/^[0-9a-f]{40}$/.test(sha)) throw new Error(`strange release: ${JSON.stringify({ name, tag, sha })}`)
  return id
}
/** Checks a release out into `dir` and reads how it is built. Never runs its code. */
export async function open(r: Release, dir: string): Promise<Action | string> {
  const [owner, repo, ...rest] = r.name.split('/')
  const action = { ...r, repo: `${owner}/${repo}`, dir: rest.join('/') }
  mkdirSync(dir, { recursive: true })
  await checkout(dir, action.repo, r.sha)
  const found = inspect(dir, action.dir, recipes[r.name])
  return typeof found === 'string' ? found : { ...action, ...found }
}
