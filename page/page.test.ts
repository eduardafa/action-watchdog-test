import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { codeStatus, latestStatus, tagStatus } from './status.ts'

const sha = 'a'.repeat(40)
const result = (verdict: string): any => ({ name: 'o/r', tag: 'v1.0.0', sha, checked: '2026-12-29T00:00:00Z', verdict })
const event = (more: any): any => ({ time: '2026-12-30T00:00:00Z', repo: 'o/r', tag: 'v1.0.0', what: 'moved', kind: 'version', level: 'alert', from: sha, to: 'b'.repeat(40), ...more })

test('statuses', () => {
  assert.equal(codeStatus(undefined, {}).label, 'Tags only')
  assert.equal(codeStatus(result('exact match'), {}).label, 'Matches')
  assert.equal(codeStatus(result('order only'), {}).label, 'Matches except formatting')
  assert.equal(codeStatus(result('different'), {}).label, 'Under review')
  assert.equal(codeStatus(result('different'), { [`o/r@${sha}`]: { text: 'x' } }).label, 'Explained')
  assert.equal(codeStatus(result('different'), { [`o/r@${'b'.repeat(40)}`]: { text: 'x' } }).label, 'Under review', 'a note covers one commit only')
  assert.equal(codeStatus(result('build failed'), {}).label, 'Can’t check')
  assert.equal(tagStatus([]).label, 'No versions moved')
  assert.equal(tagStatus([event({ level: 'info', kind: 'short', tag: 'v1' })]).label, 'No versions moved')
  assert.equal(tagStatus([event({}), event({}), event({ tag: 'v1.0.1' })]).label, '2 versions moved')
  assert.equal(tagStatus([event({ what: 'deleted' })]).label, '1 version deleted')
})
test('an older result never speaks for a newer version', () => {
  const old = [result('exact match')]
  assert.equal(latestStatus('v1.0.0', sha, old, {}).label, 'Matches')
  assert.equal(latestStatus('v1.1.0', sha, old, {}).label, 'Waiting for rebuild')
  assert.equal(latestStatus('v1.0.0', 'b'.repeat(40), old, {}).label, 'Waiting for rebuild', 'same version, moved')
  assert.equal(latestStatus('v1.0.0', sha, [], {}).label, 'Tags only')
})
test('a late check shows a warning', () => {
  const script = readFileSync(join(import.meta.dirname, 'late.js'), 'utf8')
  const noticeAfter = (minutes: number) => {
    const notice = { dataset: { checked: new Date(Date.now() - minutes * 60_000).toISOString() }, hidden: true, textContent: '' }
    runInNewContext(script, { document: { getElementById: () => notice } })
    return notice
  }
  assert.doesNotThrow(() => runInNewContext(script, { document: { getElementById: () => null } }))
  assert.equal(noticeAfter(0).hidden, true)
  assert.equal(noticeAfter(119).hidden, true)
  assert.equal(noticeAfter(121).hidden, false)
  assert.match(noticeAfter(121).textContent, /was 2 hours ago/)
  assert.match(noticeAfter(47 * 60 + 1).textContent, /was 47 hours ago/)
  assert.match(noticeAfter(73 * 60).textContent, /was 3 days ago/)
})
test('the write-ups are published, and their numbers match the data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'page-'))
  try {
    execFileSync(process.execPath, [join(import.meta.dirname, 'build.ts'), dir])
    const [home, replay, releases] = ['index.html', 'replay.html', 'releases.html'].map((f) => readFileSync(join(dir, f), 'utf8'))
    assert.match(home, /href="replay.html"/)
    assert.match(home, /href="releases.html"/)
    assert.match(replay, /not new warnings/)
    assert.match(replay, /<dd>4 <small>of 6/)
    assert.match(replay, /we watched only two of the six/)
    assert.match(releases, /<td>Identical<\/td><td>316<\/td><td>68.5%/)
    const rows = [...releases.matchAll(/<tr><td>[^<]+<\/td><td>(\d+)<\/td>/g)].map((m) => Number(m[1]))
    assert.equal(rows.reduce((a, b) => a + b), 461)
    for (const p of [replay, releases]) assert.doesNotMatch(p, /undefined|NaN/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('names from strangers cannot add code to the page', () => {
  const dir = mkdtempSync(join(tmpdir(), 'page-'))
  try {
    const evil = `v1.0.0"><script>alert(1)</script>'`
    const put = (f: string, x: any) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), typeof x === 'string' ? x : JSON.stringify(x)) }
    put('watch/data/repos.json', ['o/r', 'o/quiet'])
    put('watch/data/state.json', { checked: '2026-12-30T00:00:00Z', unreachable: { 'o/quiet': '2026-12-30T00:00:00Z' }, repos: { 'o/r': { tags: { [evil]: sha } }, 'o/quiet': { tags: {} } } })
    put('watch/data/events.jsonl', JSON.stringify(event({ tag: evil, note: evil })) + '\n')
    put('rebuild/data/x.json', { ...result('different'), tag: evil, files: [{ file: evil, kind: 'different', released: evil, rebuilt: evil }] })
    put('page/notes.json', {})
    put('page/renamed.json', { 'o/r': 'new-owner/r' })
    execFileSync(process.execPath, [join(import.meta.dirname, 'build.ts'), join(dir, 'out'), dir])
    const pages = ['index.html', 'a/o__r.html', 'a/o__quiet.html'].map((f) => readFileSync(join(dir, 'out', f), 'utf8'))
    for (const p of pages) assert.ok(!p.includes('<script>') && !p.includes(evil))
    for (const p of pages) assert.match(p, /id="late" data-checked="2026-12-30T00:00:00Z" hidden/)
    assert.match(pages[1], /1 version moved/)
    assert.match(pages[1], /Under review/)
    assert.match(pages[1], /github\.com\/new-owner\/r\/commit\//)
    assert.ok(!pages[1].includes('github.com/o/r'))
    assert.ok(pages[2].includes('github.com/o/quiet'))
    assert.match(pages[2], /haven’t been able to reach/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
