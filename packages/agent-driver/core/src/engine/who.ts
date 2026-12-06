import { byOf, byWords, isOpenAgent, personOf, sameBy, STOPPED_ACT, type By, type TeamCaller } from '@openagt/hooks'
import type { AnyDiaryLine } from '../record.js'

/**
 * What the agent is told of who acts on its session, on a machine shared by a team: a
 * message from someone else than the person the session was started for says who it is from, and
 * the message after a Stop says who stopped it. The agent read Claude Code's own word for a Stop,
 * "the user", as the person it works for, when someone else had pressed it.
 */

/** The line a message goes with when someone else than the session's person sent it: none for theirs, OpenAgent's, or on a machine of one person. */
export function fromLine(by: By | undefined, startedFor: TeamCaller | undefined): string | undefined {
  if (by === undefined || startedFor === undefined || isOpenAgent(by) || sameBy(by, personOf(startedFor))) return undefined
  return `This message is from ${byWords(by)}, not from ${byWords(personOf(startedFor))}, whom this session was started for.`
}

/** The line the first message after a Stop goes with: who pressed it. None when nobody is known to have. */
export function stoppedLine(by: By | undefined): string | undefined {
  return by !== undefined && !isOpenAgent(by) ? `${byWords(by)} pressed Stop on your last turn.` : undefined
}

/** Who stopped the run its diary keeps, by the Stop written last, when its last leg ended stopped. */
export function stoppedByIn(diary: readonly AnyDiaryLine[]): By | undefined {
  const ended = lastOf(diary, line => line.kind === 'ended')
  if (ended < 0 || diary[ended]!['status'] !== 'stopped') return undefined
  const start = lastOf(diary, line => line.kind === 'start')
  const stop = lastOf(diary, line => line.kind === 'act' && line['act'] === STOPPED_ACT)
  return stop > start ? byOf(diary[stop]!['by']) : undefined
}

/** The index of the last line that is `wanted`, -1 for none. */
function lastOf(diary: readonly AnyDiaryLine[], wanted: (line: AnyDiaryLine) => boolean): number {
  for (let i = diary.length - 1; i >= 0; i--) if (wanted(diary[i]!)) return i
  return -1
}
