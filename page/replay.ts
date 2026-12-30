import type { Replay } from '../replay/replay.ts'
import type { Result } from '../rebuild/release.ts'

type Helpers = { h: (s: unknown) => string; github: (repo: string, sha: string) => string; source: string; watched: string[] }
const WORDS = ['None', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
const WORST_GAP_HOURS = 4.93

export function replayBody(all: Replay[], clean: Result, tampered: Result, { h, github, source, watched }: Helpers): string {
  const hours = (r: Replay) => (Date.parse(r.end) - Date.parse(r.start)) / 3_600_000
  const lasted = (r: Replay) => (hours(r) >= 48 ? `${Math.round(hours(r) / 24)} days` : hours(r) >= 3 ? `${Math.round(hours(r))} hours` : `${Math.floor(hours(r))} h ${Math.round((hours(r) % 1) * 60)} min`)
  const month = (r: Replay) => new Date(r.start).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const by = (caught: string) => all.filter((r) => r.caught === caught)
  const [alerted, reviewed, missed] = [by('alert'), by('review'), by('missed')]
  const watchedToday = all.filter((r) => watched.includes(r.repo)).length
  const short = all.filter((r) => hours(r) < WORST_GAP_HOURS).length
  const word = (n: number) => WORDS[n].toLowerCase()
  const outcome = (r: Replay) => r.caught === 'alert' ? `<span class="status bad">${r.first.alerts} alerts</span>` : r.caught === 'review' ? '<span class="status look">Review, one check later</span>' : '<span class="status bad">Missed</span>'
  const file = (r: Result) => r.files![0]
  const example = (r: Replay) => r.examples[r.examples.length - 1]
  return `<p class="back"><a href="index.html">All actions</a></p>
<h1>We replayed ${word(all.length)} real attacks</h1>
<p class="lead">In 2025 and 2026, attackers broke into GitHub Actions projects and moved their versions to harmful code. We gave our tag check the same changes. ${WORDS[alerted.length]} attacks raised alerts at the first check. The other ${word(reviewed.length)} were flagged one check later, because they moved only a short tag like v1.</p>
<p class="notice">These are replays of past attacks, not new warnings.</p>
<dl class="totals">
<div><dt>Alerts at the first check</dt><dd>${alerted.length} <small>of ${all.length}</small></dd></div>
<div><dt>Flagged one check later</dt><dd>${reviewed.length} <small>of ${all.length}</small></dd></div>
<div><dt>Missed</dt><dd>${missed.length}</dd></div>
</dl>
<section>
<h2>The attacks</h2>
<table class="tags wide cases"><thead><tr><th scope="col">Action</th><th scope="col">Tags moved</th><th scope="col">Attack lasted</th><th scope="col">Our tag check</th></tr></thead><tbody>
${all.map((r) => `<tr><td><strong>${h(r.repo).replace('/', '/<wbr>')}</strong><br><span class="quiet">${month(r)}</span></td><td>${r.moved} of ${r.tags}</td><td>${lasted(r)}</td><td>${outcome(r)}</td></tr>`).join('\n')}
</tbody></table>
<p>Before each attack, the same check raised no alerts.</p>
</section>
<section>
<h2>Why ${word(reviewed.length)} attacks took longer</h2>
<p>Tags like v1 move all the time, whenever a project publishes an update. Raising an alert each time would bury the real ones. So when a short tag moves to code that isn’t any released version, we wait one more check before flagging it.</p>
<p>That worked here, but only just. The <span class="mono">reviewdog/action-setup</span> attack lasted under two hours, so we’d have needed two checks in that time.</p>
</section>
<section>
<h2>Would we have been in time?</h2>
<p>With a check every hour, five of them for certain. For <span class="mono">reviewdog</span>, it would have depended on the exact minute the checks ran. But GitHub has skipped checks: our longest gap so far is almost five hours. ${WORDS[short]} of these attacks were over in less time than that.</p>
</section>
<section>
<h2>What our second check would have seen</h2>
<p>We also rebuild actions from source and compare the compiled file. Of these ${word(all.length)}, only <span class="mono">tj-actions/changed-files</span> has a compiled file, and the attackers changed only that. The harmful commit is gone from GitHub, so we added one harmless line to the compiled file of ${h(clean.tag)} instead.</p>
<dl class="hash"><dt>Our build</dt><dd class="mono">${h(file(clean).rebuilt)}</dd><dt>Real release</dt><dd class="mono">${h(file(clean).released)} <span class="status good">${clean.verdict === 'exact match' ? 'Matches' : h(clean.verdict)}</span></dd><dt>Altered</dt><dd class="mono">${h(file(tampered).released)} <span class="status look">${tampered.verdict === 'different' ? 'Different' : h(tampered.verdict)}</span></dd></dl>
<p>The other ${word(all.length - 1)} have nothing to rebuild. For them, watching the tags is our only check.</p>
</section>
<section>
<h2>What this doesn’t prove</h2>
<ul>
<li><strong>When we first ran these, we watched only two of the ${word(all.length)} projects.</strong> We now watch ${watchedToday === all.length ? `all ${word(all.length)}` : word(watchedToday)}, but adding past victims doesn’t show that we’d have been watching the next one.</li>
<li>We knew the answers when we built this. An attack that works differently could still get past us.</li>
<li>We don’t send alerts yet, so someone would have had to look at this site.</li>
<li>The cleanup after an attack looks the same to us as the attack. Moving the versions back raises alerts too.</li>
<li>We left out <span class="mono">actions-cool/issues-helper</span> and <span class="mono">actions-cool/maintain-one-comment</span>, attacked in May 2026. We found no record of where their tags pointed before.</li>
</ul>
</section>
<section>
<h2>Where the data comes from</h2>
<p>The replays use only tag names and commit numbers. We never ran any harmful code.</p>
${all.map((r) => `<h3>${h(r.repo)}</h3>
<p>${r.beforeFrom === 'archive' && r.snapshot ? `Tags before the attack: <a href="https://archive.softwareheritage.org/swh:1:snp:${h(r.snapshot)}">a copy archived on ${new Date(r.archived!).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' })}</a>.` : 'Tags before the attack: today’s cleaned-up tags, because we found no copy from before. Some may have pointed elsewhere.'} Example: ${h(example(r).tag)} went from ${github(r.repo, example(r).from)} to <span class="mono">${h(example(r).to.slice(0, 8))}</span>. Reports: ${r.sources.map((s) => `<a href="${h(s)}">${h(new URL(s).hostname.replace('www.', ''))}</a>`).join(', ')}.</p>`).join('\n')}
<p>In the <span class="mono">kics</span> attack, 35 tags moved. We could replay only the 8 that still exist.</p>
<p>The report on <span class="mono">setup-trivy</span> lists seven harmful commits but not which tag got which, so we paired them in order. That doesn’t change the result.</p>
<p>Run it yourself: <span class="mono">node replay/replay.ts</span> in <a href="${source}">the code</a>. It takes a few seconds.</p>
</section>`
}
