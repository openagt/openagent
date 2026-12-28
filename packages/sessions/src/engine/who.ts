import { personOf, type TeamCaller } from '@openagt/hooks'
import { byWords, isOpenAgent, sameBy, type By } from '@openagt/agent-driver'

/**
 * What the agent is told of who acts on its session, on a machine shared by a team: a message from
 * someone else than the person the session was started for says who it is from, which the lines its
 * commits name humans with (`Co-authored-by:`, github's) need too.
 */

/** The line a message goes with when someone else than the session's person sent it: none for theirs, OpenAgent's, or on a machine of one person, where `by` is none. A session the scheduler started for nobody says it of everyone's. */
export function fromLine(by: By | undefined, startedFor: TeamCaller | undefined): string | undefined {
  if (by === undefined || isOpenAgent(by)) return undefined
  if (startedFor === undefined) return `This message is from ${byWords(by)}.`
  if (sameBy(by, personOf(startedFor))) return undefined
  return `This message is from ${byWords(by)}, not from ${byWords(personOf(startedFor))}, whom this session was started for.`
}
