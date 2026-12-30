import { hostname } from 'node:os'
import { sessionsHome } from '@openagt/local-data'
import type { Plugins, ProjectRef } from '@openagt/plugins'
import { readDiary, sessionsOf } from '@openagt/sessions'
import { dayOf, nextDay } from './days.js'

/**
 * How many agents were at work at once on each day before this was measured, from the sessions' logs: every line of a log
 * says when it was written. A session's start and its end do not say it, as a session waits on its person for days.
 */

/** An agent that writes nothing for longer than this is taken for one that waited. */
const PAUSE_MS = 15 * 60_000

/** When an agent was at work, from and to, by when the lines of its log were written. */
export function stretches(lines: readonly number[]): [from: number, to: number][] {
  const found: [number, number][] = []
  for (const at of [...lines].sort((a, b) => a - b)) {
    const last = found.at(-1)
    if (last && at - last[1] <= PAUSE_MS) last[1] = at
    else found.push([at, at])
  }
  return found
}

/** The most stretches at once on each day one was under way. */
export function mostAtOnce(all: readonly (readonly [from: number, to: number])[]): Record<string, number> {
  const turns = all.flatMap(([from, to]) => [{ at: from, by: 1 }, { at: to, by: -1 }]).sort((a, b) => a.at - b.at || b.by - a.by)
  const days: Record<string, number> = {}
  const count = (day: string, atOnce: number): void => void (days[day] = Math.max(days[day] ?? 0, atOnce))
  let now = 0
  let day = ''
  for (const { at, by } of turns) {
    const today = dayOf(at)
    // What was under way as a day ended was so on each day since.
    if (now > 0) while (day < today) count((day = nextDay(day)), now)
    day = today
    now += by
    if (by > 0) count(day, now)
  }
  return days
}

/** What the logs of this computer's sessions say, those of `projects` and those in none; stops where it is once `signal` is aborted. */
export async function countEarlier({ plugins, projects, signal }: { plugins: Plugins; projects: readonly ProjectRef[]; signal?: AbortSignal }): Promise<Record<string, number> | undefined> {
  const sessions = sessionsOf(plugins)
  const all: [number, number][] = []
  // Two clones of one repository share their sessions.
  const read = new Set<string>()
  for (const project of [...projects, undefined]) {
    for (const { id, computer } of await sessions.list(project).catch(() => [])) {
      if (signal?.aborted) return undefined
      if (read.has(id) || (computer !== undefined && computer !== hostname())) continue
      read.add(id)
      // One log after another: nobody waits for them, and they are many.
      const lines = await readDiary(project?.dir ?? sessionsHome(), id).catch(() => [])
      all.push(...stretches((lines ?? []).flatMap(line => (typeof line['at'] === 'string' && !Number.isNaN(Date.parse(line['at'])) ? [Date.parse(line['at'])] : []))))
    }
  }
  return mostAtOnce(all)
}
