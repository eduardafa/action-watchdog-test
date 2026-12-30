// Summarizes data/history/. Usage: node tally.ts
import { readdirSync, readFileSync } from 'node:fs'
const all = readdirSync('data/history').filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`data/history/${f}`, 'utf8')))
const count = (key: (r: any) => string, rows = all) => Object.entries(rows.reduce((m: any, r) => ((m[key(r)] = (m[key(r)] ?? 0) + 1), m), {})).sort((a: any, b: any) => b[1] - a[1])
const scored = all.filter((r) => r.verdict)
const exact = scored.filter((r) => r.verdict === 'exact match')
console.log(`${all.length} releases, ${new Set(all.map((r) => r.name)).size} actions, ${scored.length} scored, exact ${exact.length} (${((100 * exact.length) / scored.length).toFixed(1)}%)`)
console.log('verdicts', count((r) => r.verdict ?? 'not scored'))
console.log('skips', count((r) => r.skip, all.filter((r) => r.skip)))
console.log('exact on first attempt', exact.filter((r) => r.tried.length === 1).length)
console.log('dates', all.map((r) => r.date).filter(Boolean).sort().filter((_, i, l) => i === 0 || i === l.length - 1))
console.log('\nnot exact, by action')
for (const [k, n] of count((r) => `${r.name} | ${r.verdict}`, scored.filter((r) => r.verdict !== 'exact match')).sort()) {
  const rows = scored.filter((r) => `${r.name} | ${r.verdict}` === k)
  console.log(n, k, rows.map((r) => `${r.tag}${r.differing?.length ? `(${r.differing.map((d: any) => d.changedLines).join('+')})` : ''}`).join(' '), rows[0].message ?? '')
}
