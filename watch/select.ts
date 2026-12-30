import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const WANTED = 1000
const PAST_VICTIMS = ['aquasecurity/setup-trivy', 'reviewdog/action-setup', 'Checkmarx/kics-github-action', 'Checkmarx/ast-github-action', 'xygeni/xygeni-action']
const RANKING_PAGES = 16
const wasAttacked = (name: string) => PAST_VICTIMS.some((v) => v.toLowerCase() === name.toLowerCase())
const run = promisify(execFile)
const inBatches = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

async function ranking(page: number): Promise<string[]> {
  const url = `https://packages.ecosyste.ms/api/v1/registries/github%20actions/packages?sort=dependent_repos_count&order=desc&per_page=100&page=${page}`
  const response = await fetch(url, { headers: { 'User-Agent': 'action-list-builder/1.0' } })
  if (!response.ok) throw new Error(`ranking page ${page}: ${response.status}`)
  return (await response.json()).map((p: any) => p.name.split('/').slice(0, 2).join('/'))
}

type Info = { nameWithOwner: string; refs: { totalCount: number } | null } | null
async function lookUp(names: string[]): Promise<Info[]> {
  const fields = names.map((n, i) => {
    const [owner, name] = n.split('/').map((s) => JSON.stringify(s))
    return `r${i}: repository(owner: ${owner}, name: ${name}) { nameWithOwner refs(refPrefix: "refs/tags/") { totalCount } }`
  })
  const args = ['api', 'graphql', '-f', `query={ ${fields.join(' ')} }`]
  const { stdout } = await run('gh', args).catch((e) => (e.stdout ? e : Promise.reject(e)))
  const { data } = JSON.parse(stdout)
  return names.map((_, i) => data[`r${i}`])
}

const ranked: string[] = []
const pages = Array.from({ length: RANKING_PAGES }, (_, i) => i + 1)
for (const pair of inBatches(pages, 2)) ranked.push(...(await Promise.all(pair.map(ranking))).flat())
const seen = new Set<string>()
const candidates = [...ranked, ...PAST_VICTIMS].filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()))

const picked: string[] = []
const pickedAs = new Set<string>()
const renamed: Record<string, string> = {}
const skipped = { gone: 0, 'without tags': 0, 'listed twice': 0 }
for (const group of inBatches(inBatches(candidates, 50), 4)) {
  if (picked.length >= WANTED && !group.flat().some(wasAttacked)) continue
  const infos = (await Promise.all(group.map(lookUp))).flat()
  for (const [i, name] of group.flat().entries()) {
    if (picked.length >= WANTED && !wasAttacked(name)) continue
    const info = infos[i]
    if (!info) skipped.gone++
    else if (!info.refs?.totalCount) skipped['without tags']++
    else if (pickedAs.has(info.nameWithOwner.toLowerCase())) skipped['listed twice']++
    else {
      picked.push(name)
      pickedAs.add(info.nameWithOwner.toLowerCase())
      if (info.nameWithOwner.toLowerCase() !== name.toLowerCase()) renamed[name] = info.nameWithOwner
    }
  }
}
if (picked.length < WANTED) throw new Error(`only ${picked.length} found; raise RANKING_PAGES`)
writeFileSync(join(import.meta.dirname, 'data/repos.json'), JSON.stringify(picked, null, 1) + '\n')
writeFileSync(join(import.meta.dirname, '../page/renamed.json'), JSON.stringify(renamed, null, 1) + '\n')
console.log(`${picked.length} picked, ${Object.keys(renamed).length} renamed; skipped:`, skipped)
