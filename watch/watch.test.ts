import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { type Repo, type Tags, check, kindOf } from './rules.ts'

const repo = (tags: Tags, more: Partial<Repo> = {}): Repo => ({ tags, waiting: {}, deleted: {}, ...more })
const brief = (r: ReturnType<typeof check>) => r.events.map((e) => `${e.level} ${e.what} ${e.tag}`)
const go = (before: Repo, now: Tags) => check('o/r', before, now, 't')

test('tag kinds', () => {
  const all = { 'v1.2.0': 'a', 'v1.20.0': 'a' }
  for (const [tag, kind] of [['v1.2.3', 'version'], ['1.2.3', 'version'], ['V4.3.0', 'version'], ['v2.0.0-beta.1', 'version'], ['setup-chrome-v1.0.0', 'version'],
    ['v1', 'short'], ['v1.2', 'short'], ['v0.1', 'version'], ['v.1.1', 'version'], ['latest', 'named'], ['v2-beta', 'named']]) assert.equal(kindOf(tag, all), kind, tag)
})
test('nothing changed', () => assert.deepEqual(brief(go(repo({ 'v1.0.0': 'a', v1: 'a' }), { 'v1.0.0': 'a', v1: 'a' })), []))
test('a normal release is not an alert', () =>
  assert.deepEqual(brief(go(repo({ 'v1.0.0': 'a', v1: 'a' }), { 'v1.0.0': 'a', 'v1.1.0': 'b', v1: 'b' })), ['info new v1.1.0', 'info moved v1']))
test('a moved version is an alert', () => assert.deepEqual(brief(go(repo({ 'v1.0.0': 'a' }), { 'v1.0.0': 'x' })), ['alert moved v1.0.0']))
test('deleting a version and bringing it back changed is two alerts', () => {
  const first = go(repo({ 'v1.0.0': 'a' }), {})
  assert.deepEqual(brief(first), ['alert deleted v1.0.0'])
  const second = go(first.after, { 'v1.0.0': 'x' })
  assert.deepEqual(brief(second), ['alert moved v1.0.0'])
  assert.equal(second.events[0].from, 'a')
  assert.deepEqual(brief(go(first.after, { 'v1.0.0': 'a' })), ['info restored v1.0.0'])
})
test('a short tag gets one more check before review', () => {
  const first = go(repo({ 'v1.0.0': 'a', v1: 'a' }), { 'v1.0.0': 'a', v1: 'b' })
  assert.deepEqual(brief(first), ['info moved v1'])
  assert.deepEqual(brief(go(first.after, { 'v1.0.0': 'a', 'v1.1.0': 'b', v1: 'b' })), ['info new v1.1.0'])
  const late = go(first.after, { 'v1.0.0': 'a', v1: 'b' })
  assert.deepEqual(brief(late), ['review moved v1'])
  assert.equal(late.events[0].from, 'a')
  assert.deepEqual(brief(go(late.after, { 'v1.0.0': 'a', v1: 'b' })), [], 'reported once')
})
test('adding v0.1.0 does not excuse moving v0.1', () =>
  assert.deepEqual(brief(go(repo({ 'v0.1': 'a' }), { 'v0.1': 'x', 'v0.1.0': 'x' })), ['alert moved v0.1', 'info new v0.1.0']))
test('odd tag names are safe', () => assert.deepEqual(brief(go(repo({}), JSON.parse('{"__proto__":"a","constructor":"b"}'))).length, 2))

test('the watch list has no repeats and includes every replayed project', () => {
  const read = (f: string) => JSON.parse(readFileSync(join(import.meta.dirname, f), 'utf8'))
  const list: string[] = read('data/repos.json').map((r: string) => r.toLowerCase())
  assert.ok(list.length >= 1000)
  assert.equal(new Set(list).size, list.length)
  for (const { repo } of read('../replay/cases.json')) assert.ok(list.includes(repo.toLowerCase()), repo)
  assert.ok(list.includes('checkmarx/ast-github-action'))
  for (const { repo } of read('../data/actions.json')) assert.ok(list.includes(repo.toLowerCase()), repo)
})

test('end to end with real git repositories', () => {
  const dir = mkdtempSync(join(tmpdir(), 'watch-'))
  try {
    const [remotes, data, work] = ['remotes', 'data', 'work'].map((d) => join(dir, d))
    for (const d of [join(remotes, 'o'), data, work]) mkdirSync(d, { recursive: true })
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
    const git = (...a: string[]) => execFileSync('git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    const watch = () => execFileSync(process.execPath, [join(import.meta.dirname, 'watch.ts'), data, `file://${remotes}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    execFileSync('git', ['init', '-q', '--bare', join(remotes, 'o/r')], { env })
    execFileSync('git', ['init', '-q', '--bare', join(remotes, 'o/quiet')], { env })
    git('init', '-q')
    git('remote', 'add', 'origin', join(remotes, 'o/r'))
    for (let i = 0; i < 76; i++) {
      git('commit', '-q', '--allow-empty', '-m', `release ${i}`)
      git('tag', ...(i % 2 ? ['-a', '-m', 'x'] : []), `v0.${i}.0`)
    }
    git('push', '-q', '--tags', 'origin')
    writeFileSync(join(data, 'repos.json'), '["o/r","o/quiet"]')
    assert.match(watch(), /first look +o\/r: 76 tags/)
    const firstSeen = () => JSON.parse(readFileSync(join(data, 'state.json'), 'utf8')).repos['o/r'].since
    const since = firstSeen()
    assert.ok(Date.parse(since))
    assert.match(watch(), /76 tags: 0 alerts, 0 to review, 0 normal/)
    assert.equal(firstSeen(), since)

    // Re-tagging the same commit changes the tag object but not the code.
    git('tag', '-f', '-a', '-m', 'signed again', 'v0.75.0', 'v0.75.0^{}')
    git('push', '-q', '-f', '--tags', 'origin')
    assert.match(watch(), /0 alerts, 0 to review, 0 normal/)

    // An unreachable repository is not a deleted one.
    renameSync(join(remotes, 'o/r'), join(remotes, 'o/away'))
    assert.match(watch(), /76 tags: 0 alerts, 0 to review, 0 normal, 1 unreachable/)
    renameSync(join(remotes, 'o/away'), join(remotes, 'o/r'))

    // The March 2026 trivy-action attack: 75 of 76 versions moved, each to its own new commit.
    for (let i = 0; i < 75; i++) {
      git('commit', '-q', '--allow-empty', '-m', `bad ${i}`)
      git('tag', '-f', `v0.${i}.0`)
    }
    git('push', '-q', '-f', '--tags', 'origin')
    assert.match(watch(), /75 alerts, 0 to review, 0 normal, 0 unreachable/)
    assert.equal(readFileSync(join(data, 'events.jsonl'), 'utf8').trim().split('\n').length, 75)
    assert.match(watch(), /0 alerts/)

    rmSync(join(remotes, 'o'), { recursive: true })
    const saved = readFileSync(join(data, 'state.json'), 'utf8')
    assert.throws(watch, /nothing saved/)
    assert.equal(readFileSync(join(data, 'state.json'), 'utf8'), saved)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
