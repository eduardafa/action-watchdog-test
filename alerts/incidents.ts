import type { Event } from '../watch/rules.ts'

export type Incident = { repo: string; time: string; events: Event[] }
export const SITE = 'https://eduardafa.github.io/action-watchdog'
export const pageOf = (repo: string) => `${SITE}/a/${encodeURIComponent(`${repo.replace('/', '__')}.html`)}`

export function incidents(events: Event[], level: Event['level']): Incident[] {
  const groups = new Map<string, Incident>()
  for (const e of events.filter((x) => x.level === level)) {
    const key = `${e.repo} ${e.time}`
    if (!groups.has(key)) groups.set(key, { repo: e.repo, time: e.time, events: [] })
    groups.get(key)!.events.push(e)
  }
  return [...groups.values()]
}

export function summary({ events }: Incident): string {
  const count = (what: string) => events.filter((e) => e.what === what).length
  const versions = (n: number) => `${n} version${n === 1 ? '' : 's'}`
  const [moved, deleted] = [count('moved'), count('deleted')]
  return [moved && `${versions(moved)} moved`, deleted && `${versions(deleted)} deleted`].filter(Boolean).join(', ')
}

export function lines({ events }: Incident, most: number): string {
  const short = (sha?: string) => sha?.slice(0, 12) ?? 'unknown'
  const shown = events.slice(0, most).map((e) => (e.what === 'deleted' ? `${e.tag}  deleted, was ${short(e.from)}` : `${e.tag}  ${short(e.from)} -> ${short(e.to)}`))
  return [...shown, ...(events.length > most ? [`and ${events.length - most} more`] : [])].join('\n')
}
