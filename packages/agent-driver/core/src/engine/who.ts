import { byWords, isOpenAgent, personOf, sameBy, type By, type TeamCaller } from '@openagt/hooks'

/**
 * What the agent is told of who acts on its session, on a machine shared by a team: a message from
 * someone else than the person the session was started for says who it is from.
 */

/** The line a message goes with when someone else than the session's person sent it: none for theirs, OpenAgent's, or on a machine of one person. */
export function fromLine(by: By | undefined, startedFor: TeamCaller | undefined): string | undefined {
  if (by === undefined || startedFor === undefined || isOpenAgent(by) || sameBy(by, personOf(startedFor))) return undefined
  return `This message is from ${byWords(by)}, not from ${byWords(personOf(startedFor))}, whom this session was started for.`
}
