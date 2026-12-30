import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { feed } from '../alerts/feed.ts'
import { type Result, newest } from '../rebuild/release.ts'
import { type Event, kindOf } from '../watch/rules.ts'
import { releasesBody } from './releases.ts'
import { replayBody } from './replay.ts'
import { type Status, codeStatus, latestStatus, tagStatus } from './status.ts'

const out = process.argv[2]
const root = process.argv[3] ?? join(import.meta.dirname, '..')
const SOURCE = 'https://github.com/eduardafa/action-watchdog'
const WATCHING_SINCE = '2026-12-29'
const read = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'))

const h = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const url = (s: string) => s.split('/').map(encodeURIComponent).join('/')
const renamedFile = join(root, 'page/renamed.json')
const renamed: Record<string, string> = existsSync(renamedFile) ? read('page/renamed.json') : {}
const currentName = (repo: string) => renamed[repo] ?? repo
const github = (repo: string, sha: string) => `<a class="mono" href="https://github.com/${url(currentName(repo))}/commit/${h(sha)}">${h(sha.slice(0, 8))}</a>`
const when = (iso: string) => `<time datetime="${h(iso)}">${h(new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }))} UTC</time>`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' })
const badge = (s: Status) => `<span class="status ${s.tone}">${h(s.label)}</span>`

const state = read('watch/data/state.json')
const watched: string[] = read('watch/data/repos.json')
const notes = read('page/notes.json')
const eventFile = join(root, 'watch/data/events.jsonl')
const events: Event[] = existsSync(eventFile) ? readFileSync(eventFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
const resultDir = join(root, 'rebuild/data')
const results: Result[] = (existsSync(resultDir) ? readdirSync(resultDir) : []).filter((f) => f.endsWith('.json')).map((f) => read(`rebuild/data/${f}`))
const lastCheck = process.env.LAST_CHECK || state.checked

const parts = (t: string) => (t.match(/\d+/g) ?? []).map(Number)
const newestFirst = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? -1) !== (y[i] ?? -1)) return (y[i] ?? -1) - (x[i] ?? -1)
  return a < b ? -1 : 1
}

const lateNotice = `<p class="notice" id="late" data-checked="${h(lastCheck)}" hidden></p>`

const page = (title: string, body: string, up = '') => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self'; img-src data:">
<meta name="description" content="Checks whether popular GitHub Actions still run the code they were released with.">
<title>${h(title)}</title>
<link rel="icon" href="data:,">
<link rel="alternate" type="application/rss+xml" title="Moved versions" href="${up}feed.xml">
<link rel="stylesheet" href="${up}style.css">
</head>
<body>
<header><a href="${up}index.html">Action Watchdog</a><nav><a href="${up}feed.xml">Feed of moved versions</a><a href="${SOURCE}">Code and data</a></nav></header>
<main>
${body}
</main>
<footer><p>A match means the compiled file really comes from the published source. It doesn’t mean the action is safe: the source itself, its dependencies, and anything it downloads while running aren’t checked.</p></footer>
<script src="${up}late.js"></script>
</body>
</html>
`

const repos = watched.filter((r) => state.repos[r]).map((repo, rank) => {
  const mine = events.filter((e) => e.repo === repo)
  const all = results.filter((r) => r.name === repo || r.name.startsWith(`${repo}/`)).sort((a, b) => newestFirst(a.tag, b.tag))
  const tags = state.repos[repo].tags
  const latest = newest(tags)
  return { repo, rank, events: mine, results: all, tags: tagStatus(mine), code: latestStatus(latest, latest && tags[latest], all, notes), file: `${repo.replace('/', '__')}.html`, down: state.unreachable[repo] as string | undefined }
})
type Row = (typeof repos)[number]
const urgency = (r: Row) => (r.tags.tone === 'bad' ? 0 : r.tags.tone === 'look' || r.code.label === 'Under review' ? 1 : 2)
const rows = [...repos].sort((a, b) => urgency(a) - urgency(b) || a.rank - b.rank)

const replayFile = join(root, 'replay/results.json')
const count = (n: number) => n.toLocaleString('en-US')
const moved = repos.filter((r) => r.tags.tone === 'bad').length
const rebuilt = repos.filter((r) => r.results.length)
const matching = rebuilt.filter((r) => r.code.label === 'Matches').length
const index = page('Action Watchdog', `<h1>Do popular GitHub Actions still run the code they were released with?</h1>
<p class="lead">Attackers have hidden code in actions by quietly moving an old version to new code. We watch ${count(repos.length)} widely used projects for this, aiming for a check every hour, and rebuild ${rebuilt.length} of them from source to see if the result is the same.</p>
${existsSync(replayFile) ? '<ul class="more"><li><a href="replay.html">See how it handles replays of six real attacks</a></li><li><a href="releases.html">What we learned from rebuilding past releases</a></li></ul>' : ''}
${lateNotice}
<dl class="totals">
<div><dt>Projects with a moved version</dt><dd class="${moved ? 'bad' : ''}">${moved} <small>of ${count(repos.length)}</small></dd></div>
<div><dt>Match their source exactly</dt><dd>${matching} <small>of ${rebuilt.length} rebuilt</small></dd></div>
<div><dt>Last check</dt><dd class="time">${when(lastCheck)}</dd></div>
</dl>
<p class="search"><label for="q">Find an action</label><input id="q" type="search" placeholder="actions/checkout" autocomplete="off" spellcheck="false"></p>
<table>
<thead><tr><th scope="col">Action</th><th scope="col">Versions</th><th scope="col">Compiled code</th></tr></thead>
<tbody>
${rows.map((r) => `<tr><th scope="row"><a href="a/${h(encodeURIComponent(r.file))}">${h(r.repo)}</a></th><td>${badge(r.tags)}</td><td>${badge(r.code)}${r.results[0] && r.code.label !== 'Waiting for rebuild' ? ` <span class="quiet mono">${h(r.results[0].tag)}</span>` : ''}</td></tr>`).join('\n')}
</tbody>
</table>
<p id="empty" hidden>We don’t watch that action. The list covers the ${count(repos.length)} projects we picked, nearly all by how many others use them.</p>
<section>
<h2>What the words mean</h2>
<dl class="words">
<dt>Moved</dt><dd>A version like v1.2.3 now points at different code. Versions shouldn’t change after release. Tags like v1 are meant to move, so they aren’t counted.</dd>
<dt>Matches</dt><dd>We built the published source and got exactly the released file.</dd>
<dt>Matches except formatting</dt><dd>Only line endings, line order or embedded package details differ.</dd>
<dt>Under review</dt><dd>Our build came out different and nobody has looked yet. It isn’t an accusation: different tool versions are the usual cause.</dd>
<dt>Explained</dt><dd>It differs, and we know why.</dd>
<dt>Waiting for rebuild</dt><dd>There is a newer version we haven’t rebuilt yet. The next rebuild run picks it up.</dd>
<dt>Tags only</dt><dd>We watch its versions but don’t rebuild it. Many of these have no compiled file.</dd>
</dl>
<p>We can only see changes made after we started watching a project: ${day(WATCHING_SINCE)} at the earliest.</p>
</section>
<script src="search.js"></script>`)

const SHOWN = 30
function detail(r: Row): string {
  const tags: Record<string, string> = state.repos[r.repo].tags
  const names = Object.keys(tags).sort(newestFirst)
  const versions = names.filter((t) => kindOf(t, tags) === 'version')
  const short = names.filter((t) => kindOf(t, tags) === 'short')
  const table = (list: string[]) => `<table class="tags"><thead><tr><th scope="col">Tag</th><th scope="col">Commit</th></tr></thead><tbody>${list.map((t) => `<tr><td class="mono">${h(t)}</td><td>${github(r.repo, tags[t])}</td></tr>`).join('')}</tbody></table>`
  const list = (title: string, all: string[]) => !all.length ? '' : `<h3>${title} <small>${all.length}</small></h3>${table(all.slice(0, SHOWN))}${all.length > SHOWN ? `<details><summary>Show ${all.length - SHOWN} older</summary>${table(all.slice(SHOWN))}</details>` : ''}`
  const seen = [...r.events].reverse().slice(0, 100)
  const more = (s: Status) => `${badge(s)}<p>${h(s.detail)}${s.link ? ` <a href="${h(s.link)}">See the change</a>` : ''}</p>`
  return page(`${r.repo} · Action Watchdog`, `<p class="back"><a href="../index.html">All actions</a></p>
<h1 class="name">${h(r.repo)}</h1>
<p><a href="https://github.com/${url(currentName(r.repo))}">View on GitHub</a></p>
${renamed[r.repo] ? `<p class="notice">This project has moved to ${h(renamed[r.repo])}. The old name still works in workflows.</p>` : ''}
${r.down ? `<p class="notice">We haven’t been able to reach this project since ${when(r.down)}. What follows may be out of date.</p>` : ''}
${lateNotice}
<div class="pair">
<section><h2>Versions</h2>${more(r.tags)}<p class="quiet">Last check: ${when(lastCheck)}</p></section>
<section><h2>Compiled code</h2>${more(r.code)}${r.results[0] ? `<p class="quiet"><span class="mono">${h(r.results[0].tag)}</span>, rebuilt ${when(r.results[0].checked)}</p>` : ''}</section>
</div>
${r.results.length ? `<section><h2>Rebuilds</h2>${r.results.map((x) => {
    const s = codeStatus(x, notes)
    return `<article><h3><span class="mono">${h(x.name === r.repo ? '' : `${x.name.slice(r.repo.length + 1)} `)}${h(x.tag)}</span> ${badge(s)}</h3>
<p>Commit ${github(r.repo, x.sha)}${x.node ? `, built with Node ${h(x.node)}` : ''}</p>
${(x.files ?? []).map((f) => `<dl class="hash"><dt>File</dt><dd class="mono">${h(f.file)}</dd><dt>Released</dt><dd class="mono">${h(f.released)}</dd><dt>Our build</dt><dd class="mono">${h(f.rebuilt)}</dd></dl>`).join('')}</article>`
  }).join('')}</section>` : ''}
<section><h2>Changes we’ve seen</h2>${seen.length
    ? `<ul class="events">${seen.map((e) => `<li><span class="mono">${h(e.tag)}</span> ${h(e.what)}${e.from && e.to ? ` from ${github(r.repo, e.from)} to ${github(r.repo, e.to)}` : ''}${e.note ? ` (${h(e.note)})` : ''} <span class="quiet">${when(e.time)}</span></li>`).join('')}</ul>`
    : `<p>None since we started on ${day(state.repos[r.repo].since ?? WATCHING_SINCE)}.</p>`}</section>
<section><h2>Where each tag points now</h2>${list('Versions', versions)}${list('Short tags, which are meant to move', short)}</section>`, '../')
}

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'a'), { recursive: true })
writeFileSync(join(out, 'index.html'), index)
writeFileSync(join(out, 'feed.xml'), feed(events, h))
for (const r of repos) writeFileSync(join(out, 'a', r.file), detail(r))
if (existsSync(replayFile)) writeFileSync(join(out, 'replay.html'), page('Replaying real attacks · Action Watchdog', replayBody(read('replay/results.json'), read('replay/rebuild-clean.json'), read('replay/rebuild-tampered.json'), { h, github, source: SOURCE, watched })))
if (existsSync(join(root, 'data/past-releases.json'))) writeFileSync(join(out, 'releases.html'), page('Rebuilding past releases · Action Watchdog', releasesBody(read('data/past-releases.json'), { h, github, source: SOURCE })))
for (const f of ['style.css', 'search.js', 'late.js']) copyFileSync(join(import.meta.dirname, f), join(out, f))
console.log(`${repos.length} actions, ${moved} with moved versions, ${matching} of ${rebuilt.length} match`)
