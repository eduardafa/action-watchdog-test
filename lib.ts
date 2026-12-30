// Shared parts: Node versions, the sandbox, and comparing a rebuild with a release.
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, sep } from 'node:path'
import { promisify } from 'node:util'

export const run = promisify(execFile)
export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')
export const recipes = JSON.parse(readFileSync(join(import.meta.dirname, 'recipes.json'), 'utf8'))

export type Action = {
  name: string; repo: string; dir: string; tag: string; sha: string; using: string; entries: string[]; root: string
  lock: string | null; packageManager?: string; engines?: string; nodeFile?: string; scripts: Record<string, string> | null
}
export type Verdict = 'exact match' | 'whitespace only' | 'order only' | 'folder path' | 'different' | 'not rebuilt' | 'build failed' | 'install failed' | 'error'
export const BEST_FIRST: Verdict[] = ['exact match', 'whitespace only', 'order only', 'folder path', 'different', 'not rebuilt', 'build failed', 'install failed', 'error']

const LOCKS: Record<string, string> = {
  'package-lock.json': 'npm', 'npm-shrinkwrap.json': 'npm', 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun',
}
/** Some projects keep an outdated second lock file, so go by the tool their package.json and workflows use. */
function pickLock(repo: string, root: string, pkg: any): string | null {
  const found = Object.keys(LOCKS).filter((l) => existsSync(join(repo, root, l)))
  if (new Set(found.map((l) => LOCKS[l])).size < 2) return found[0] ?? null
  const dir = join(repo, '.github/workflows')
  const workflows = existsSync(dir) ? readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n') : ''
  const uses = (l: string) => (workflows.match(new RegExp(`\\b${LOCKS[l]} (install|ci|i)\\b`, 'g')) ?? []).length
  return found.find((l) => pkg?.packageManager?.startsWith(`${LOCKS[l]}@`)) ?? found.sort((a, b) => uses(b) - uses(a))[0]
}

/** Reads how to rebuild an action from a checked-out release. Returns a reason if it can't be tested. */
export function inspect(repo: string, dir: string, recipe: any = {}): Omit<Action, 'name' | 'repo' | 'dir' | 'tag' | 'sha'> | string {
  const read = (f: string) => (existsSync(join(repo, f)) ? readFileSync(join(repo, f), 'utf8') : null)
  const at = (f: string) => posix.normalize(posix.join(dir, f))
  const yml = read(at('action.yml')) ?? read(at('action.yaml'))
  if (!yml) return 'no action.yml'
  const using = yml.match(/^\s+using:\s*['"]?([\w-]+)/m)?.[1]
  if (!using?.startsWith('node')) return `runs ${using}, not JavaScript`
  const isFile = (f: string) => existsSync(join(repo, f)) && statSync(join(repo, f)).isFile()
  const entries = ['main', 'pre', 'post']
    .map((k) => yml.match(new RegExp(`^\\s+${k}:\\s*['"]?([^'"\\s#]+)`, 'm'))?.[1])
    .filter((f) => f !== undefined)
    .map((f) => [at(f), at(f) + '.js', posix.join(at(f), 'index.js')].find(isFile) ?? null)
  if (!entries.length || entries.includes(null)) return 'the compiled file is not in the release'
  const root = recipe.root ?? (existsSync(join(repo, at('package.json'))) ? dir : '')
  const pkg = JSON.parse(read(posix.join(root, 'package.json')) ?? 'null')
  const versionFile = ['.nvmrc', '.node-version', '.tool-versions'].find((f) => existsSync(join(repo, f)))
  return {
    using, entries: [...new Set(entries as string[])], root,
    lock: recipe.lock ?? pickLock(repo, root, pkg),
    packageManager: pkg?.packageManager, engines: pkg?.engines?.node,
    nodeFile: versionFile && `${versionFile}: ${read(versionFile)?.trim()}`, scripts: pkg?.scripts ?? null,
  }
}

/** The project's own version file wins, unless `engines` rules it out. Otherwise, what the action runs on. */
export function nodeMajor(a: Pick<Action, 'using' | 'nodeFile' | 'engines'>): number {
  const file = Number(a.nodeFile?.match(/(?:nodejs|node|:)\s+v?(\d+)/)?.[1])
  const minimum = Number(a.engines?.match(/>=\s*(\d+)/)?.[1] ?? 0)
  return file && file >= minimum ? file : Number(a.using.slice(4))
}

const downloads = new Map<number, Promise<string>>()
let index: Promise<any> | undefined
/** Downloads the newest release of a Node major version once, checking its checksum. */
export function node(work: string, major: number): Promise<string> {
  if (!downloads.has(major)) downloads.set(major, (async () => {
    index ??= fetch('https://nodejs.org/dist/index.json').then((r) => r.json())
    const version = (await index).find((r: any) => r.version.startsWith(`v${major}.`))?.version
    if (!version) throw new Error(`no Node ${major}`)
    const name = `node-${version}-linux-x64`
    const dir = join(work, 'node', name)
    if (existsSync(dir)) return dir
    mkdirSync(join(work, 'node'), { recursive: true })
    const get = async (f: string) => Buffer.from(await (await fetch(`https://nodejs.org/dist/${version}/${f}`)).arrayBuffer())
    const [tar, sums] = await Promise.all([get(`${name}.tar.gz`), get('SHASUMS256.txt')])
    if (!sums.toString().includes(`${sha256(tar)}  ${name}.tar.gz`)) throw new Error(`bad checksum for ${name}`)
    writeFileSync(`${dir}.tar.gz`, tar)
    await run('tar', ['-xzf', `${dir}.tar.gz`, '-C', join(work, 'node')])
    rmSync(`${dir}.tar.gz`)
    return dir
  })())
  return downloads.get(major)!
}

type Box = { cwd: string; home: string; nodeDir: string; tools: string; write: string[]; readOnly: string[]; network: boolean; corepack: string }
const MINUTES = 8
/** Runs a script that can write only to the given folders, with no view of the home folder. */
export function sandbox(b: Box, script: string, log: string): Promise<number> {
  const out = openSync(log, 'a')
  const args = [
    '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--tmpfs', homedir(), '--tmpfs', '/run',
    '--ro-bind-try', '/run/systemd/resolve', '/run/systemd/resolve', '--ro-bind', b.nodeDir, b.nodeDir,
    ...b.readOnly.flatMap((d) => ['--ro-bind', d, d]), ...b.write.flatMap((d) => ['--bind', d, d]),
    '--chdir', b.cwd, '--unshare-pid', '--die-with-parent', '--new-session', ...(b.network ? [] : ['--unshare-net']), '--clearenv',
    '--setenv', 'HOME', b.home, '--setenv', 'PATH', `${b.tools}/bin:${b.nodeDir}/bin:/usr/bin:/bin`, '--setenv', 'TOOLS', b.tools,
    '--setenv', 'COREPACK_HOME', b.corepack, '--setenv', 'COREPACK_ENABLE_DOWNLOAD_PROMPT', '0', '--setenv', 'CI', 'true', '--setenv', 'LANG', 'C.UTF-8',
    'timeout', '-k', '10', String(MINUTES * 60), 'sh', '-ec', script,
  ]
  return new Promise((done) => spawn('bwrap', args, { stdio: ['ignore', out, out] }).on('close', (c) => { closeSync(out); done(c ?? -1) }))
}

export function commands(a: Pick<Action, 'lock' | 'packageManager'>, lockOverride: string | undefined, scripts: string[]): [string, string[]] {
  const lock = lockOverride ?? a.lock
  const tool = (pkg: string) => `npm install -g --silent --prefix "$TOOLS" ${pkg}`
  const via = (start: string) => scripts.map((s) => `${start} ${s}`)
  if (lock === 'yarn.lock' && a.packageManager?.startsWith('yarn@') && !a.packageManager.startsWith('yarn@1.'))
    return ['corepack yarn install --immutable --mode=skip-build', via('corepack yarn run')]
  if (lock === 'yarn.lock') return [`${tool('yarn@1')}\nyarn install --frozen-lockfile --ignore-scripts`, via('yarn run')]
  if (lock === 'pnpm-lock.yaml') return [`${tool('pnpm@10')}\npnpm install --frozen-lockfile --ignore-scripts`, via('pnpm run')]
  if (lock?.startsWith('bun.lock')) return [`${tool('bun')}\nbun install --frozen-lockfile --ignore-scripts`, via('bun run')]
  return ['npm ci --ignore-scripts --no-audit --no-fund', via('npm run')]
}

const text = (b: Buffer) => b.toString('utf8').replace(/[ \t\r]+$/gm, '').trimEnd()
const EMBEDDED = /"_(args|from|where|resolved|id|requiredBy)":/
/** Names the kind of difference between a released file and its rebuild. */
export function compare(old: Buffer, now: Buffer): Verdict {
  if (now.equals(old)) return 'exact match'
  const [a, b] = [text(old), text(now)]
  if (a === b) return 'whitespace only'
  const sorted = (s: string) => s.split('\n').map((l) => l.trimEnd()).sort()
  const [x, y] = [sorted(a), sorted(b)]
  if (x.length === y.length && x.every((l, i) => l === y[i])) return 'order only'
  const [m, n] = [a.split('\n'), b.split('\n')]
  if (m.length === n.length && m.every((l, i) => l === n[i] || EMBEDDED.test(l))) return 'folder path'
  return 'different'
}

export type Attempt = { scripts: string[]; node: number }
const BUNDLER = /\b(ncc|esbuild|rollup|webpack|tsup|vite|rolldown|parcel|microbundle)\b|build[\w-]*\.m?js/
/** Script combinations worth trying, best guess first. */
export function guesses(a: Action): string[][] {
  const scripts = a.scripts ?? {}
  const has = (list: string[]) => list.every((s) => scripts[s])
  const bundles = Object.keys(scripts).filter((s) => BUNDLER.test(scripts[s]) && !/watch|debug|test|start|dev/.test(s))
  const tsc = scripts.build && !BUNDLER.test(scripts.build)
  const all = [
    recipes[a.name]?.build ?? ['build'],
    ...['build', 'package', 'release', 'prepare', 'bundle', 'dist'].filter((s) => bundles.includes(s)).flatMap((s) => (tsc && s !== 'build' ? [['build', s], [s]] : [[s]])),
    ...bundles.map((s) => [s]),
    ['build'],
  ].filter(has)
  return [...new Map(all.map((s) => [s.join(' '), s])).values()]
}

const MAX_FILE = 50 * 1024 * 1024
/** Reads a file that untrusted code may have made. Refuses links that lead out of `root`, and huge files. */
export function readInside(root: string, file: string): Buffer {
  const path = realpathSync(join(root, file))
  if (!path.startsWith(realpathSync(root) + sep)) throw new Error(`${file} leads outside the folder`)
  const s = lstatSync(path)
  if (!s.isFile() || s.size > MAX_FILE) throw new Error(`${file} is not a normal file`)
  return readFileSync(path)
}

export type Built = { failed?: Verdict; buildExit?: number; released: Map<string, Buffer>; files: Map<string, Buffer>; notWritten: string[] }
/**
 * Builds a release once, in a fresh checkout. `lane` keeps downloads between releases of the same repo. Only
 * the install step can write to it; the untrusted build sees it read-only.
 */
export async function build(work: string, lane: string, a: Action, t: Attempt, log: string): Promise<Built> {
  const r = recipes[a.name] ?? {}
  const job = join(lane, 'job')
  const repo = join(job, 'repo')
  const [home, tools, buildHome] = [join(lane, 'home'), join(lane, `tools-${t.node}`), join(job, 'home')]
  rmSync(job, { recursive: true, force: true })
  for (const d of [repo, home, tools, buildHome]) mkdirSync(d, { recursive: true })
  await checkout(repo, a.repo, a.sha)
  const nodeDir = await node(work, t.node)

  const top = (e: string) => {
    const parts = e.split('/')
    return parts.slice(0, parts.findIndex((p) => /^(dist|lib|bin)$/.test(p)) + 1).join('/') || posix.dirname(e)
  }
  const { stdout } = await run('git', ['-C', repo, 'ls-files', '--', ...new Set(a.entries.map(top))], { maxBuffer: 1 << 26 })
  const listed = stdout.split('\n').filter((f) => /\.[cm]?js$/.test(f))
  const released = new Map(a.entries.map((e) => [e, readInside(repo, e)]))
  // Take away the released files and the git history they could be copied from. A build that does nothing,
  // or that cheats, must not look like a match.
  for (const e of a.entries) rmSync(join(repo, e))
  rmSync(join(repo, '.git'), { recursive: true, force: true })
  for (const f of listed) if (existsSync(join(repo, f))) utimesSync(join(repo, f), 1, 1)

  const base = { cwd: join(repo, a.root), nodeDir, tools, corepack: join(home, 'corepack') }
  const [install, steps] = commands(a, undefined, t.scripts)
  const none = { released, files: new Map(), notWritten: [] }
  if (await sandbox({ ...base, home, write: [home, tools, job], readOnly: [], network: true }, install, log)) return { ...none, failed: 'install failed' }
  const after = r.after ? [r.after] : []
  const buildExit = await sandbox({ ...base, home: buildHome, write: [job], readOnly: [home, tools], network: false }, [...steps, ...after].join('\n'), log)
  if (a.entries.some((e) => !existsSync(join(repo, e)))) return { ...none, failed: buildExit ? 'build failed' : 'not rebuilt', buildExit }
  const files = new Map(a.entries.map((e) => [e, readInside(repo, e)]))
  const notWritten = listed.filter((f) => existsSync(join(repo, f)) && statSync(join(repo, f)).mtimeMs === 1000)
  return { buildExit, released, files, notWritten }
}

export const worst = (list: Verdict[]) => list.reduce((a, b) => (BEST_FIRST.indexOf(b) > BEST_FIRST.indexOf(a) ? b : a), 'exact match')

/** Builds and compares on one machine, saving diffs. For experiments; the service compares elsewhere. */
export async function attempt(work: string, lane: string, a: Action, t: Attempt, log: string, diffPrefix: string) {
  const b = await build(work, lane, a, t, log)
  if (b.failed) return { verdict: b.failed, buildExit: b.buildExit }
  const differing: any[] = []
  for (const [e, now] of b.files) {
    const old = b.released.get(e)!
    const kind = compare(old, now)
    if (kind === 'exact match') continue
    const [x, y] = [join(lane, 'a'), join(lane, 'b')]
    writeFileSync(x, old)
    writeFileSync(y, now)
    const patch = await run('diff', ['-u', '--label', `released/${e}`, '--label', `rebuilt/${e}`, x, y], { maxBuffer: 1 << 29 }).catch((err) => err)
    if (kind === 'different') writeFileSync(`${diffPrefix}__${e.replaceAll('/', '_')}.diff`, patch.stdout)
    differing.push({ file: e, kind, released: old.length, rebuilt: now.length, changedLines: patch.stdout.split('\n').filter((l: string) => /^[+-](?![+-]{2} )/.test(l)).length })
  }
  return { verdict: worst(differing.map((d) => d.kind)), buildExit: b.buildExit, differing, notWritten: b.notWritten }
}

export async function checkout(repo: string, name: string, sha: string) {
  const git = (...args: string[]) => run('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', ...args])
  await git('init', '-q')
  await git('fetch', '-q', '--depth=1', `${process.env.GIT_BASE ?? 'https://github.com'}/${name}`, sha)
  await git('checkout', '-q', 'FETCH_HEAD')
  return (await git('log', '-1', '--format=%cI')).stdout.trim()
}
