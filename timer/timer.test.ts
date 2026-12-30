import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import worker, { WORKFLOW_BY_SCHEDULE, startWorkflow } from './worker.js'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
const answer = (...replies: (number | Error)[]) => {
  const calls: { url: string; options: any }[] = []
  globalThis.fetch = (async (url: string, options: any) => {
    calls.push({ url, options })
    const reply = replies[calls.length - 1]
    if (reply instanceof Error) throw reply
    return new Response(null, { status: reply })
  }) as any
  return calls
}

test('every schedule in the settings starts a workflow that exists and can be started', () => {
  const { triggers } = JSON.parse(readFileSync(join(import.meta.dirname, 'wrangler.json'), 'utf8'))
  assert.deepEqual(triggers.crons, Object.keys(WORKFLOW_BY_SCHEDULE))
  for (const file of Object.values(WORKFLOW_BY_SCHEDULE)) {
    const path = join(import.meta.dirname, '../.github/workflows', file)
    assert.ok(existsSync(path), file)
    assert.match(readFileSync(path, 'utf8'), /^  workflow_dispatch:/m)
  }
})
test('each schedule asks GitHub for its own workflow', async () => {
  const calls = answer(204, 200)
  await worker.scheduled({ cron: '5 * * * *' }, { GITHUB_KEY: 'k' })
  await worker.scheduled({ cron: '25 * * * *' }, { GITHUB_KEY: 'k' })
  assert.deepEqual(calls.map((c) => c.url.split('/workflows/')[1]), ['watch.yml/dispatches', 'rebuild.yml/dispatches'])
  assert.equal(calls[0].options.headers.Authorization, 'Bearer k')
  assert.deepEqual(JSON.parse(calls[0].options.body), { ref: 'main' })
})
test('tries again when GitHub is down', async () => {
  const calls = answer(502, new Error('timed out'), 204)
  await startWorkflow('watch.yml', 'k', 0)
  assert.equal(calls.length, 3)
})
test('gives up after three tries', async () => {
  const calls = answer(502, 502, 503)
  await assert.rejects(startWorkflow('watch.yml', 'k', 0), /could not start watch.yml: GitHub answered 503/)
  assert.equal(calls.length, 3)
})
test('an expired key fails at once, without showing the key', async () => {
  const calls = answer(401)
  await assert.rejects(startWorkflow('watch.yml', 'secret-key', 0), (e: Error) => /401/.test(e.message) && !e.message.includes('secret-key'))
  assert.equal(calls.length, 1)
})
