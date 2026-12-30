import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { cases } from '../replay/replay.ts'
import { type Event, check } from '../watch/rules.ts'
import { feed } from './feed.ts'
import { incidents } from './incidents.ts'
import { discordMessage, notices, send } from './send.ts'

const TIME = '2026-12-30T00:00:00.000Z'
const event = (more: Partial<Event> = {}): Event => ({ time: TIME, repo: 'o/r', tag: 'v1.0.0', what: 'moved', kind: 'version', level: 'alert', from: 'a'.repeat(40), to: 'b'.repeat(40), ...more })
const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const settings = { repository: 'me/watchdog', token: 't', discord: 'https://discord.test/hook', pause: 0 }
function internet(discordStatus = 200) {
  const issues: any[] = []
  const messages: any[] = []
  const user = { login: 'github-actions[bot]' }
  globalThis.fetch = (async (url: string, { method, body }: any) => {
    const sent = body && JSON.parse(body)
    const reply = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status })
    if (url.startsWith('https://discord.test')) { messages.push(sent); return reply({}, discordStatus) }
    const number = Number(url.match(/issues\/(\d+)\/comments/)?.[1])
    if (number && method === 'GET') return reply(issues[number - 1].comments)
    if (number) { issues[number - 1].comments.push({ ...sent, user }); return reply({}, 201) }
    if (method === 'GET') return reply(issues.filter((i) => i.state === 'open'))
    issues.push({ ...sent, number: issues.length + 1, html_url: `https://github.test/${issues.length + 1}`, user, state: 'open', comments: [] })
    return reply(issues.at(-1), 201)
  }) as any
  return { issues, messages }
}

test('the six attacks: one issue each when versions moved, a private message when only a short tag did', async () => {
  for (const c of cases) {
    const before = { tags: c.before, waiting: {}, deleted: {} }
    const first = check(c.repo, before, { ...c.before, ...c.moved }, TIME)
    const second = check(c.repo, first.after, first.after.tags, '2026-12-30T01:00:00.000Z')
    const { issues, messages } = internet()
    await send(first.events, settings)
    await send(second.events, settings)
    const onlyShortTags = ['reviewdog/action-setup', 'xygeni/xygeni-action'].includes(c.repo)
    assert.equal(issues.length, onlyShortTags ? 0 : 1, c.repo)
    assert.ok(messages.length >= 1 && messages.length <= 2, c.repo)
    assert.ok(JSON.stringify(messages).length < 6000)
  }
})
test('running the same check again says nothing twice', async () => {
  const { issues } = internet()
  await send([event()], settings)
  await send([event()], settings)
  assert.equal(issues.length, 1)
  assert.equal(issues[0].comments.length, 0)
})
test('later changes go on the open issue, and a closed one is not reused', async () => {
  const { issues } = internet()
  await send([event()], settings)
  await send([event({ time: '2026-12-30T01:00:00.000Z' })], settings)
  assert.equal(issues.length, 1)
  assert.equal(issues[0].comments.length, 1)
  issues[0].state = 'closed'
  await send([event({ time: '2026-12-30T02:00:00.000Z' })], settings)
  assert.equal(issues.length, 2)
})
test('a normal release says nothing', async () => {
  const { issues, messages } = internet()
  await send([event({ level: 'info', what: 'new' })], settings)
  assert.equal(issues.length + messages.length, 0)
})
test('many projects at once make one issue', () => {
  const found = incidents(Array.from({ length: 500 }, (_, i) => event({ repo: `o/r${i}` })), 'alert')
  assert.equal(notices(found).length, 1)
  assert.match(notices(found)[0].body, /mistake on our side/)
})
test('if Discord is down the issue is still opened, and the run fails without showing the address', async () => {
  const { issues, messages } = internet(503)
  await assert.rejects(send([event()], settings), (e: Error) => /Discord answered 503/.test(e.message) && !e.message.includes('discord.test'))
  assert.equal(issues.length, 1)
  assert.equal(messages.length, 3)
})
test('works without Discord', async () => {
  const { issues } = internet()
  await send([event()], { ...settings, discord: undefined })
  assert.equal(issues.length, 1)
})
test('tag names cannot mention people or add links', () => {
  const tag = 'v1.0.0-``````@everyone-[x](https://evil.test)'
  const [{ body }] = notices(incidents([event({ tag })], 'alert'))
  assert.equal(body.match(/``````/g)!.length, 2)
  const message = discordMessage('t', tag, 'https://x.test', true)
  assert.deepEqual(message.allowed_mentions, { parse: [] })
  assert.equal(message.embeds[0].description.match(/```/g)!.length, 2)
})
test('the feed lists moved versions only, and escapes names', () => {
  const h = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
  const xml = feed([event({ tag: 'v1.0.0<script>' }), event({ tag: 'v1.0.1' }), event({ repo: 'o/short', level: 'review' })], h)
  assert.equal(xml.match(/<item>/g)!.length, 1)
  assert.match(xml, /<title>o\/r: 2 versions moved<\/title>/)
  assert.ok(!xml.includes('<script>'))
  assert.match(feed([], h), /<channel>/)
})
