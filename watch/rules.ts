// Decides what a change in a repository's tags means. No network and no files, so it is easy to test.
export type Tags = Record<string, string>
export type Kind = 'version' | 'short' | 'named'
export type Level = 'alert' | 'review' | 'info'
export type Event = { time: string; repo: string; tag: string; what: 'new' | 'moved' | 'deleted' | 'restored'; kind: Kind; level: Level; from?: string; to?: string; note?: string }
/** `waiting`: short tags seen away from any version. `deleted`: where removed tags used to point. */
export type Repo = { tags: Tags; waiting: Tags; deleted: Tags; since?: string }

/**
 * version: a release that should never change, like v1.2.3 or v1.2.3-beta.
 * short:   a pointer meant to move, like v1, or v1.2 when v1.2.0 also exists.
 * named:   anything else, like latest.
 */
export function kindOf(tag: string, all: Tags): Kind {
  if (/\d+\.\d+\.\d+/.test(tag)) return 'version'
  if (/^v?\.?\d+\.\d+$/i.test(tag)) return Object.keys(all).some((t) => t.startsWith(`${tag}.`) && /^\d/.test(t.slice(tag.length + 1))) ? 'short' : 'version'
  if (/^v?\d+$/i.test(tag)) return 'short'
  return 'named'
}

export function check(repo: string, before: Repo, now: Tags, time: string): { events: Event[]; after: Repo } {
  const events: Event[] = []
  const waiting: Tags = {}
  const deleted = { ...before.deleted }
  const add = (e: Omit<Event, 'time' | 'repo'>) => events.push({ time, repo, ...e })
  const versions = new Set(Object.entries(now).filter(([t]) => kindOf(t, now) === 'version').map(([, sha]) => sha))

  for (const [tag, to] of Object.entries(now)) {
    const known = Object.hasOwn(before.tags, tag)
    const wasDeleted = !known && Object.hasOwn(before.deleted, tag)
    const from = known ? before.tags[tag] : wasDeleted ? before.deleted[tag] : undefined
    // Judge a known tag by the old list. Otherwise, adding v1.2.0 would turn v1.2 into a tag that may move.
    const kind = kindOf(tag, from ? { ...before.tags, ...before.deleted } : now)
    delete deleted[tag]
    if (from === undefined) {
      add({ tag, what: 'new', kind, level: 'info', to })
    } else if (from !== to) {
      const note = wasDeleted ? 'deleted earlier, now back on different code' : undefined
      add({ tag, what: 'moved', kind, level: kind === 'version' ? 'alert' : 'info', from, to, note })
    } else if (wasDeleted) {
      add({ tag, what: 'restored', kind, level: 'info', to })
    }
    // Projects often move v1 just before publishing v1.2.3, so a short tag gets one more check.
    if (kind !== 'short' || versions.has(to)) continue
    if (from !== to) waiting[tag] = from ?? ''
    else if (Object.hasOwn(before.waiting, tag)) add({ tag, what: 'moved', kind, level: 'review', from: before.waiting[tag] || undefined, to, note: 'not on any version' })
  }
  for (const [tag, from] of Object.entries(before.tags)) {
    if (Object.hasOwn(now, tag)) continue
    const kind = kindOf(tag, before.tags)
    add({ tag, what: 'deleted', kind, level: kind === 'version' ? 'alert' : 'info', from })
    deleted[tag] = from
  }
  return { events, after: { tags: now, waiting, deleted, since: before.since } }
}
