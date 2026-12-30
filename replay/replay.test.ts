import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { cases, replay } from './replay.ts'

const published = JSON.parse(readFileSync(join(import.meta.dirname, 'results.json'), 'utf8'))
test('the page covers every case', () => assert.deepEqual(published.map((r: any) => r.repo), cases.map((c) => c.repo)))
for (const [i, attack] of cases.entries()) test(`${attack.repo}: the replay still gives the published result`, async () => {
  const result = await replay(attack)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), published[i])
  assert.deepEqual(result.quiet, { alerts: 0, reviews: 0, normal: 0 })
  assert.equal(result.first.alerts, result.versionsMoved, 'one alert for each moved version')
})
