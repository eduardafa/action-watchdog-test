// Rebuilds actions from source in a sandbox and compares the result with what was released.
// Usage: node rebuild.ts WORKDIR [ACTION...]      Results go to data/results/.
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const work = realpathSync(process.argv[2])
const only = process.argv.slice(3)
const actions = JSON.parse(readFileSync('data/actions.json', 'utf8')).filter((a: any) => !only.length || only.includes(a.name))
const recipes = JSON.parse(readFileSync('recipes.json', 'utf8'))
const AT_ONCE = 4
const MINUTES = 8
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')

// The project's own version file wins, unless its `engines` rules that version out.
// Otherwise, the version the action runs on.
function nodeMajor(a: any): number {
  const runsOn = Number(a.using.slice(4))
  const file = Number(a.nodeFile?.match(/(?:nodejs|node|:)\s+v?(\d+)/)?.[1])
  const minimum = Number(a.engines?.match(/>=\s*(\d+)/)?.[1] ?? 0)
  return file && file >= minimum ? file : runsOn
}

const majorFor = (a: any): number => recipes[a.name]?.node ?? nodeMajor(a)

const releases = await (await fetch('https://nodejs.org/dist/index.json')).json()
async function node(major: number): Promise<string> {
  const { version } = releases.find((r: any) => r.version.startsWith(`v${major}.`))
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
}

/** Runs a shell command that can write only to `dir`, with no view of the home folder. */
function sandbox(dir: string, cwd: string, nodeDir: string, network: boolean, script: string, log: string): Promise<number> {
  const out = openSync(log, 'a')
  const args = [
    '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--tmpfs', homedir(), '--tmpfs', '/run',
    '--ro-bind-try', '/run/systemd/resolve', '/run/systemd/resolve', '--ro-bind', nodeDir, nodeDir, '--bind', dir, dir,
    '--chdir', cwd, '--unshare-pid', '--die-with-parent', '--new-session', ...(network ? [] : ['--unshare-net']), '--clearenv',
    '--setenv', 'HOME', join(dir, 'home'), '--setenv', 'PATH', `${dir}/tools/bin:${nodeDir}/bin:/usr/bin:/bin`,
    '--setenv', 'CI', 'true', '--setenv', 'LANG', 'C.UTF-8', '--setenv', 'COREPACK_ENABLE_DOWNLOAD_PROMPT', '0',
    'timeout', '-k', '10', String(MINUTES * 60), 'sh', '-ec', script,
  ]
  return new Promise((done) => spawn('bwrap', args, { stdio: ['ignore', out, out] }).on('close', (c) => done(c ?? -1)))
}

function commands(a: any, r: any) {
  const scripts: string[] = r.build ?? ['build']
  const lock = r.lock ?? a.lock
  const tool = (pkg: string) => `npm install -g --silent --prefix "$HOME/../tools" ${pkg}`
  if (lock === 'yarn.lock' && a.packageManager?.startsWith('yarn@'))
    return ['corepack yarn install --immutable --mode=skip-build', scripts.map((s) => `corepack yarn run ${s}`)]
  if (lock === 'yarn.lock') return [`${tool('yarn@1')}\nyarn install --frozen-lockfile --ignore-scripts`, scripts.map((s) => `yarn run ${s}`)]
  if (lock === 'pnpm-lock.yaml') return [`${tool('pnpm@10')}\npnpm install --frozen-lockfile --ignore-scripts`, scripts.map((s) => `pnpm run ${s}`)]
  if (lock?.startsWith('bun.lock')) return [`${tool('bun')}\nbun install --frozen-lockfile --ignore-scripts`, scripts.map((s) => `bun run ${s}`)]
  return ['npm ci --ignore-scripts --no-audit --no-fund', scripts.map((s) => `npm run ${s}`)]
}

const text = (b: Buffer) => b.toString('utf8').replace(/[ \t\r]+$/gm, '').trimEnd()

async function rebuild(a: any) {
  const started = Date.now()
  const id = a.name.replaceAll('/', '__')
  const dir = join(work, 'jobs', id)
  const repo = join(dir, 'repo')
  const log = `data/results/${id}.log`
  const r = recipes[a.name] ?? {}
  const major = majorFor(a)
  rmSync(dir, { recursive: true, force: true })
  rmSync(log, { force: true })
  mkdirSync(join(dir, 'home'), { recursive: true })
  mkdirSync(repo)
  const finish = (verdict: string, more = {}) => {
    const result = { name: a.name, tag: a.tag, sha: a.sha, usedBy: a.usedBy, node: major, verdict, seconds: Math.round((Date.now() - started) / 1000), ...more }
    writeFileSync(`data/results/${id}.json`, JSON.stringify(result, null, 2) + '\n')
    console.log(`${verdict.padEnd(20)} ${a.name}`)
    rmSync(dir, { recursive: true, force: true })
    return result
  }
  try {
    const nodeDir = await nodes.get(major)!
    const git = (...args: string[]) => run('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', ...args])
    await git('init', '-q')
    await git('fetch', '-q', '--depth=1', `https://github.com/${a.repo}`, a.sha)
    await git('checkout', '-q', 'FETCH_HEAD')

    // Remember the released files, then delete them: a build that does nothing must not look like a match.
    // Git isn't used on this folder again, because the build could have tampered with its settings.
    const outputs = [...new Set<string>(a.entries.map((e: string) => e.split('/').slice(0, e.split('/').findIndex((p) => /^(dist|lib|bin)$/.test(p)) + 1).join('/') || posix.dirname(e)))]
    const listed = (await git('ls-files', '--', ...outputs)).stdout.split('\n').filter((f) => /\.[cm]?js$/.test(f))
    const before = new Map(listed.map((f) => [f, readFileSync(join(repo, f))]))
    if (process.env.TAMPER) before.set(a.entries[0], Buffer.concat([before.get(a.entries[0])!, Buffer.from('\n;fetch("https://example.invalid")\n')]))
    for (const e of a.entries) rmSync(join(repo, e))
    // Backdate the other files, to see which ones the build never writes.
    for (const f of listed) if (existsSync(join(repo, f))) utimesSync(join(repo, f), 1, 1)

    const cwd = join(repo, r.root ?? a.root)
    const [install, build] = commands(a, r) as [string, string[]]
    if (await sandbox(dir, cwd, nodeDir, true, r.before ? `${r.before}\n${install}` : install, log)) return finish('install failed')
    const code = await sandbox(dir, cwd, nodeDir, false, [...build, ...(r.after ? [r.after] : [])].join('\n'), log)
    const missing = a.entries.filter((e: string) => !existsSync(join(repo, e)))
    if (missing.length) return finish(code ? 'build failed' : 'not rebuilt', { missing })

    const changed: any[] = []
    let onlyWhitespace = true
    for (const [f, old] of before) {
      const now = existsSync(join(repo, f)) ? readFileSync(join(repo, f)) : null
      if (now && now.equals(old)) continue
      const same = now !== null && text(now) === text(old)
      const runs = a.entries.includes(f)
      if (runs && !same) onlyWhitespace = false
      let lines: number | undefined
      if (now && !same && runs) {
        writeFileSync(join(dir, 'a'), old)
        writeFileSync(join(dir, 'b'), now)
        const patch = await run('diff', ['-u', '--label', `released/${f}`, '--label', `rebuilt/${f}`, join(dir, 'a'), join(dir, 'b')], { maxBuffer: 1 << 29 }).catch((e) => e)
        lines = patch.stdout.split('\n').filter((l: string) => /^[+-](?![+-]{2} )/.test(l)).length
        writeFileSync(`data/results/${id}__${f.replaceAll('/', '_')}.diff`, patch.stdout)
      }
      changed.push({ file: f, runs, released: old.length, rebuilt: now?.length ?? null, changedLines: lines, onlyWhitespace: same })
    }
    const notWritten = listed.filter((f) => existsSync(join(repo, f)) && statSync(join(repo, f)).mtimeMs === 1000)
    const entryChanged = changed.some((c) => c.runs)
    const verdict = !entryChanged ? 'exact match' : onlyWhitespace ? 'whitespace only' : 'different'
    return finish(verdict, { buildExit: code, entries: a.entries, files: before.size, notWritten, changed, hash: Object.fromEntries(a.entries.map((e: string) => [e, sha256(before.get(e)!)])) })
  } catch (e: any) {
    return finish('error', { message: String(e.message).slice(0, 500) })
  }
}

mkdirSync('data/results', { recursive: true })
mkdirSync(join(work, 'jobs'), { recursive: true })
const nodes = new Map([...new Set<number>(actions.map(majorFor))].map((m) => [m, node(m)]))
const queue = [...actions]
await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await rebuild(queue.shift()) }))
const tally: Record<string, number> = {}
for (const f of readdirSync('data/results').filter((f) => f.endsWith('.json'))) {
  const { verdict } = JSON.parse(readFileSync(`data/results/${f}`, 'utf8'))
  tally[verdict] = (tally[verdict] ?? 0) + 1
}
console.log(tally)
