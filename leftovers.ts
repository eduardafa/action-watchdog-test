// For files the build never recreated: does the released main file ever load them?
// Usage: node leftovers.ts
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { posix } from 'node:path'

for (const f of readdirSync('data/results').filter((f) => f.endsWith('.json'))) {
  const r = JSON.parse(readFileSync(`data/results/${f}`, 'utf8'))
  if (!r.notWritten?.length) continue
  const repo = r.name.split('/').slice(0, 2).join('/')
  const raw = (p: string) => execFileSync('gh', ['api', `repos/${repo}/contents/${p}?ref=${r.sha}`, '-H', 'Accept: application/vnd.github.raw'], { maxBuffer: 1 << 28 }).toString()
  // Everything the build did recreate in the same folder could load a leftover too.
  const code = new Map<string, string>(r.entries.map((e: string) => [e, raw(e)]))
  for (const file of r.notWritten) {
    const base = posix.basename(file)
    const id = base.match(/^(\d+)\.index\.js$/)?.[1]
    const from = [...code].filter(([e, text]) => posix.dirname(e) === posix.dirname(file) &&
      (text.includes(base) || (id && new RegExp(`\\.e\\(\\s*(?:/\\*.*?\\*/\\s*)?${id}\\s*\\)`).test(text)))).map(([e]) => e)
    console.log(`${r.name}  ${file}  ${from.length ? 'LOADED by ' + from : 'not loaded by the main file'}`)
  }
}
