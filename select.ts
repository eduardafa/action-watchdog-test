// Picks the 50 most used JavaScript actions and records what is needed to rebuild them.
// Usage: node select.ts RANKING.json...   (pages from packages.ecosyste.ms, most used first)
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { posix } from 'node:path'
import { promisify } from 'node:util'

const WANTED = 50
// Checked by hand: these run source files directly, so there is nothing to rebuild.
const HANDWRITTEN = new Set(['stefanzweifel/git-auto-commit-action', 'ad-m/github-push-action'])
const run = promisify(execFile)
const gh = async (path: string, raw = false): Promise<any> => {
  try {
    const args = ['api', path, ...(raw ? ['-H', 'Accept: application/vnd.github.raw'] : [])]
    const { stdout } = await run('gh', args, { maxBuffer: 1 << 28 })
    return raw ? stdout : JSON.parse(stdout)
  } catch {
    return null
  }
}

const ranking = process.argv.slice(2).flatMap((f) => JSON.parse(readFileSync(f, 'utf8')))
const seen = new Set<string>()
const queue = ranking.filter((p: any) => {
  const repo = p.name.split('/').slice(0, 2).join('/').toLowerCase()
  return !seen.has(repo) && seen.add(repo)
})

async function inspect(p: any, rank: number) {
  const [owner, name, ...rest] = p.name.split('/')
  const repo = `${owner}/${name}`
  const dir = rest.join('/')
  const base = { rank, name: p.name, repo, dir, usedBy: p.dependent_repos_count }
  const release = await gh(`repos/${repo}/releases/latest`)
  // "Latest" can be a backport or an unrelated bundle, so take the higher version of the two.
  const version = (t?: string) => (t?.match(/^v?(\d+(?:\.\d+)*)$/)?.[1] ?? '-1').split('.').map(Number)
  const newer = (a: string, b: string) => {
    const [x, y] = [version(a), version(b)]
    for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
    return true
  }
  const [a, b] = [release?.tag_name, p.latest_release_number]
  const tag = a && b ? (newer(a, b) ? a : b) : (a ?? b)
  const commit = tag && (await gh(`repos/${repo}/commits/${encodeURIComponent(tag)}`))
  if (HANDWRITTEN.has(repo)) return { ...base, tag, skip: 'runs hand-written source, nothing to rebuild' }
  if (!commit) return { ...base, skip: `no commit for release ${tag}` }
  const sha: string = commit.sha
  const tree = await gh(`repos/${repo}/git/trees/${sha}?recursive=1`)
  const files = new Set<string>(tree?.tree.map((t: any) => t.path))
  const read = async (path: string) => (files.has(path) ? await gh(`repos/${repo}/contents/${path}?ref=${sha}`, true) : null)
  const at = (f: string) => posix.normalize(posix.join(dir, f))

  const yml = (await read(at('action.yml'))) ?? (await read(at('action.yaml')))
  if (!yml) return { ...base, tag, skip: 'no action.yml' }
  const using = yml.match(/^\s+using:\s*['"]?([\w-]+)/m)?.[1]
  if (!using?.startsWith('node')) return { ...base, tag, skip: `runs ${using}, not JavaScript` }
  const entries = ['main', 'pre', 'post']
    .map((k) => yml.match(new RegExp(`^\\s+${k}:\\s*['"]?([^'"\\s#]+)`, 'm'))?.[1])
    .filter(Boolean)
    .map((f) => at(f!))
    .map((f) => (files.has(f) ? f : files.has(f + '.js') ? f + '.js' : posix.join(f, 'index.js')))
  const missing = entries.filter((f) => !files.has(f))
  if (missing.length) return { ...base, tag, skip: `${missing} is not in the release` }

  // The package may live beside the action or at the top of the repo.
  const root = files.has(at('package.json')) ? dir : ''
  const inRoot = (f: string) => posix.normalize(posix.join(root, f))
  const pkg = JSON.parse((await read(inRoot('package.json'))) ?? 'null')
  const locks = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb']
  const versionFile = ['.nvmrc', '.node-version', '.tool-versions'].find((f) => files.has(f))
  const workflows = [...files].filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(f))
  const flows = Object.fromEntries(await Promise.all(workflows.map(async (f) => [f, await read(f)])))
  return {
    ...base, tag, sha, using, entries: [...new Set(entries)], root,
    lock: locks.find((l) => files.has(inRoot(l))) ?? locks.find((l) => files.has(l)) ?? null,
    packageManager: pkg?.packageManager, engines: pkg?.engines?.node, volta: pkg?.volta?.node,
    nodeFile: versionFile && `${versionFile}: ${(await read(versionFile))?.trim()}`,
    ciNode: [...new Set(Object.values(flows).flatMap((t) => [...((t as string) ?? '').matchAll(/node-version:\s*([^\n]+)/g)].map((m) => m[1].trim())))],
    distWorkflows: Object.entries(flows).filter(([f, t]) => /dist/i.test(f) || /git diff[^\n]*(dist|lib)/.test((t as string) ?? '')).map(([f]) => f),
    scripts: pkg?.scripts ?? null,
  }
}

const picked: any[] = []
const skipped: any[] = []
for (let i = 0; i < queue.length && picked.length < WANTED; i += 10) {
  const batch = await Promise.all(queue.slice(i, i + 10).map((p: any, j: number) => inspect(p, i + j + 1)))
  for (const r of batch) if ('skip' in r) skipped.push(r)
    else if (picked.length < WANTED) picked.push(r)
}
writeFileSync('data/actions.json', JSON.stringify(picked, null, 2) + '\n')
writeFileSync('data/skipped.json', JSON.stringify(skipped, null, 2) + '\n')
console.log(`${picked.length} picked, ${skipped.length} skipped`)
