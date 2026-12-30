// Turns raw results into the few plain statuses the page shows.
import type { Event } from '../watch/rules.ts'
import type { Result } from '../rebuild/release.ts'

export type Tone = 'good' | 'look' | 'bad' | 'known' | 'none'
export type Status = { label: string; detail: string; tone: Tone; link?: string }
const ONLY: Record<string, string> = {
  'whitespace only': 'Only spaces or line endings differ.',
  'order only': 'The same lines, in a different order.',
  'folder path': 'Only embedded package details differ, such as a folder on the maintainer’s computer.',
}
const FAILED: Record<string, string> = {
  'install failed': 'Its dependencies didn’t install.', 'build failed': 'Its build command failed.', 'not rebuilt': 'Its build ran but didn’t make the compiled file.',
  'not checked': 'We couldn’t work out how to build it.', error: 'Something went wrong on our side. We’ll try again.',
}

export function codeStatus(r: Result | undefined, notes: Record<string, { text: string; link?: string }>): Status {
  if (!r) return { label: 'Tags only', detail: 'We don’t rebuild this action yet.', tone: 'none' }
  const note = notes[`${r.name}@${r.sha}`]
  if (r.verdict === 'exact match') return { label: 'Matches', detail: 'Byte for byte the same as a fresh build of its source.', tone: 'good' }
  if (ONLY[r.verdict]) return { label: 'Matches except formatting', detail: ONLY[r.verdict], tone: 'good' }
  if (r.verdict === 'different') return note
    ? { label: 'Explained', detail: note.text, tone: 'known', link: note.link }
    : { label: 'Under review', detail: 'Our build came out different, and nobody has looked into why yet. Different tool versions are the usual cause.', tone: 'look' }
  return { label: 'Can’t check', detail: note?.text ?? FAILED[r.verdict] ?? 'No result.', tone: 'none', link: note?.link }
}

/** The status of an action's newest version, which may still be waiting for its rebuild. */
export function latestStatus(tag: string | undefined, sha: string | undefined, all: Result[], notes: any): Status {
  if (!all.length || !tag || all.some((r) => r.tag === tag && r.sha === sha)) return codeStatus(all[0], notes)
  return { label: 'Waiting for rebuild', detail: `${tag} hasn’t been rebuilt yet. The last version we checked was ${all[0].tag}: ${codeStatus(all[0], notes).label.toLowerCase()}.`, tone: 'none' }
}

export function tagStatus(events: Event[]): Status {
  const count = (what: string) => new Set(events.filter((e) => e.level === 'alert' && e.what === what).map((e) => e.tag)).size
  const [moved, deleted] = [count('moved'), count('deleted')]
  const n = (k: number) => `${k} version${k === 1 ? '' : 's'}`
  if (moved) return { label: `${n(moved)} moved`, detail: 'Now points at different code than when we first saw it. That can be an innocent correction.', tone: 'bad' }
  if (deleted) return { label: `${n(deleted)} deleted`, detail: 'A version we had seen is gone.', tone: 'look' }
  if (events.some((e) => e.level === 'review')) return { label: 'Short tag to review', detail: 'A tag like v1 points at code that isn’t any released version.', tone: 'look' }
  return { label: 'No versions moved', detail: 'Every version still points at the code it did when we first saw it.', tone: 'good' }
}
