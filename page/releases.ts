type Release = { name: string; tag: string; sha: string; date: string | null; verdict: string }
type Helpers = { h: (s: unknown) => string; github: (repo: string, sha: string) => string; source: string }

export function releasesBody(all: Release[], { h, github, source }: Helpers): string {
  const scored = all.filter((r) => r.verdict !== 'not scored')
  const count = (...verdicts: string[]) => scored.filter((r) => verdicts.includes(r.verdict)).length
  const percent = (n: number) => `${((100 * n) / scored.length).toFixed(1)}%`
  const exact = count('exact match')
  const formatting = count('whitespace only', 'order only', 'folder path')
  const failed = count('install failed', 'build failed', 'not rebuilt')
  const different = count('different')
  const names = [...new Set(scored.map((r) => r.name))]
  const alwaysExact = names.filter((n) => scored.every((r) => r.name !== n || r.verdict === 'exact match')).length
  const commit = (name: string, tag: string) => github(name.split('/').slice(0, 2).join('/'), all.find((r) => r.name === name && r.tag === tag)!.sha)
  const row = (label: string, n: number) => `<tr><td>${label}</td><td>${n}</td><td>${percent(n)}</td></tr>`
  return `<p class="back"><a href="index.html">All actions</a></p>
<h1>We rebuilt ${scored.length} releases of popular GitHub Actions</h1>
<p class="lead">Most JavaScript actions run a compiled file that few people read. We rebuilt that file from source for up to 10 past releases of each of ${names.length} popular actions. ${exact} came out identical, byte for byte. We found no sign of an attack, but we did find releases that don’t match their own source.</p>
<dl class="totals">
<div><dt>Identical</dt><dd>${percent(exact)}</dd></div>
<div><dt>Identical, or only formatting differs</dt><dd>${percent(exact + formatting)}</dd></div>
<div><dt>Different code</dt><dd>${different} <small>of ${scored.length}</small></dd></div>
</dl>
<section>
<h2>The results</h2>
<table class="tags wide"><thead><tr><th scope="col">Result</th><th scope="col">Releases</th><th scope="col">Share</th></tr></thead><tbody>
${row('Identical', exact)}
${row('Only line endings differ', count('whitespace only'))}
${row('Only a folder path or package details differ', count('folder path'))}
${row('Same lines, different order', count('order only'))}
${row('Different code', different)}
${row('Couldn’t be rebuilt', failed)}
</tbody></table>
<p>For ${alwaysExact} of the ${names.length} actions, every release we scored was identical.</p>
</section>
<section>
<h2>Releases that don’t match their source</h2>
<p>None of these look harmful. They matter because a hidden attack would look the same from the outside: a compiled file that its source doesn’t explain.</p>
<h3>Edited by hand</h3>
<p><span class="mono">r-lib/actions/setup-r</span> v2.11.1 to v2.11.4. The compiled file was changed directly, in <a href="https://github.com/r-lib/actions/pull/953">a change that says so</a>. A later version, v2.12.0, had a different gap, which the project has <a href="https://github.com/r-lib/actions/pull/1075">since fixed</a>. The newest one we’ve rebuilt, v2.14.1, is identical.</p>
<h3>Source changed, compiled file forgotten</h3>
<p><span class="mono">azure/login</span> v3.0.1 (${commit('azure/login', 'v3.0.1')}). The source reports itself as v3, but the compiled file still says v2. It only affects usage statistics.</p>
<h3>Built with an old library</h3>
<p><span class="mono">actions/create-release</span> v1.1.1 (${commit('actions/create-release', 'v1.1.1')}). It contains version 16.28.8 of GitHub’s own <span class="mono">@octokit/rest</span> library. The release before it, with the same lock file, contains 16.43.1. The likely cause is a build on a computer with old packages installed.</p>
</section>
<section>
<h2>Why GitHub’s own actions often differ</h2>
<p>Of the ${count('whitespace only')} releases where only line endings differ, ${scored.filter((r) => r.verdict === 'whitespace only' && r.name.startsWith('actions/')).length} are GitHub’s own. Nearly all of those projects tell git to convert every line ending to the Unix style. Some bundled packages use Windows line endings, so git quietly changes the compiled file when it’s saved.</p>
<p>In 127 of the 128 files affected, the size differs by exactly one character per changed line, which fits. It’s harmless, but it stops anyone from checking the file byte for byte.</p>
</section>
<section>
<h2>If you maintain an action</h2>
<ul>
<li><strong>Build releases in CI from a clean install</strong> (<span class="mono">npm ci</span>), not on your computer. That prevents old libraries and forgotten builds.</li>
<li><strong>Fail the build if the compiled file is out of date.</strong></li>
<li><strong>List your build tool as a dependency.</strong> We couldn’t rebuild 13 releases because they use <span class="mono">ncc</span> without listing it.</li>
<li><strong>Leave the compiled file’s line endings alone,</strong> with <span class="mono">dist/** -text</span> in <span class="mono">.gitattributes</span>.</li>
</ul>
</section>
<section>
<h2>What we don’t know</h2>
<ul>
<li>Seven of the ${different} different releases aren’t fully explained: four of <span class="mono">pnpm/action-setup</span> and three of <span class="mono">actions-rs/toolchain</span>. What we checked looked like build noise.</li>
<li>Two more, both <span class="mono">oven-sh/setup-bun</span>, were our mistake: we used the wrong lock file. They match with the right one. We kept the original score.</li>
<li>One, <span class="mono">peter-evans/create-pull-request</span> v8.1.1, only lays out a statement differently.</li>
<li>${failed} releases couldn’t be rebuilt, so we can’t say anything about them. ${all.length - scored.length} more were left out because our script found no build command.</li>
<li>These are popular actions, not a random sample. Less popular ones may do worse.</li>
<li>A match doesn’t mean an action is safe, only that the compiled file comes from its source.</li>
</ul>
</section>
<section>
<h2>How we did it</h2>
<p>We wrote the scoring rules before the first build. Each release was built in a sandbox from its exact commit and lock file, with the released file deleted first, then compared. The <a href="${source}/blob/main/data/past-releases.json">result for every release</a>, the <a href="${source}/blob/main/docs/past-releases-plan.md">rules</a> and the <a href="${source}">code</a> are public.</p>
</section>`
}
