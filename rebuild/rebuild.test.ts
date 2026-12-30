// Runs small made-up actions, honest and hostile, through the real sandbox. Needs bwrap.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'rebuild-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const work = process.env.WORK ?? join(dir, 'work')
const env = { ...process.env, GIT_BASE: `file://${dir}/remotes`, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
const built = 'console.log("hello")\n'
const honest = `require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.js',${JSON.stringify(built)})`

/** Publishes an action whose build runs `script`, then returns the service's verdict on it. */
function verdict(name: string, script: string, released = built, more: any = {}, files: Record<string, string> = {}) {
  const repo = join(dir, 'remotes/o', name)
  mkdirSync(join(repo, 'dist'), { recursive: true })
  const put = (f: string, s: string) => { mkdirSync(join(repo, f, '..'), { recursive: true }); writeFileSync(join(repo, f), s) }
  put('action.yml', "name: x\nruns:\n  using: 'node24'\n  main: 'dist/index.js'\n")
  put('build.js', script)
  put('package.json', JSON.stringify({ name: 'x', version: '1.0.0', scripts: { build: 'node build.js' } }))
  put('package-lock.json', JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'x', version: '1.0.0' } } }))
  put('dist/index.js', released)
  for (const [f, s] of Object.entries(files)) put(f, s)
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { env, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'uploadpack.allowAnySHA1InWant', 'true')
  git('add', '-A')
  git('commit', '-qm', 'x')
  const r = { name: `o/${name}`, tag: 'v1.0.0', sha: git('rev-parse', 'HEAD') }
  const node = (file: string, ...a: string[]) => execFileSync(process.execPath, [join(import.meta.dirname, file), ...a], { env: { ...env, ...more }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const id = `o__${name}@v1.0.0`
  try { node('build.ts', work, join(dir, 'built', `built-${id}`), JSON.stringify(r)) } catch { /* the compare step must cope */ }
  node('compare.ts', join(dir, 'built'), join(dir, 'results'), JSON.stringify([r]))
  return JSON.parse(readFileSync(join(dir, 'results', `${id}.json`), 'utf8')).verdict
}

test('an honest release matches', () => assert.equal(verdict('honest', honest), 'exact match'))
test('code hidden in the released file is caught', () => assert.equal(verdict('hidden', honest, `${built}steal()\n`), 'different'))
test('the self-test plants a change', () => assert.equal(verdict('planted', honest, built, { PLANT: '1' }), 'different'))
test('a build that does nothing does not match', () => assert.equal(verdict('lazy', ''), 'not rebuilt'))
test('a build cannot copy the release from git history', () =>
  assert.equal(verdict('cheat', "require('child_process').execSync('git show HEAD:dist/index.js > /dev/null && git checkout HEAD -- dist')"), 'build failed'))
test('a build cannot reach the network or the home folder', () => {
  const probe = `const fs=require('fs');const home=fs.readdirSync(${JSON.stringify(process.env.HOME)}).length;
    fetch('https://github.com').then(()=>1,()=>0).then(net=>{if(home>1||net)process.exit(1);${honest}})`
  assert.equal(verdict('probe', probe), 'exact match')
})
test('a link to a file outside is refused', () =>
  assert.equal(verdict('link', "require('fs').rmSync('dist',{recursive:true});require('fs').mkdirSync('dist');require('fs').symlinkSync('/etc/hostname','dist/index.js')"), 'error'))
test('the lock file the project uses wins over a leftover one', async () => {
  const { inspect } = await import('../lib.ts')
  const d = join(dir, 'locks')
  for (const [f, s] of Object.entries({ 'action.yml': "runs:\n  using: 'node24'\n  main: 'dist/index.js'\n", 'dist/index.js': '', 'package.json': '{}', 'package-lock.json': '', 'bun.lock': '', '.github/workflows/t.yml': '- run: bun install' })) {
    mkdirSync(join(d, f, '..'), { recursive: true })
    writeFileSync(join(d, f), s)
  }
  assert.equal((inspect(d, '') as any).lock, 'bun.lock')
  assert.ok(existsSync(d))
})
