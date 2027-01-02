// OpenAgent's own words to a session's agent, with which its work goes on after something stopped it,
// and how a reader of the session's log knows them again. Node-free: the page reads them.

/**
 * What a session paused for an OpenAgent restart (#2452) is resumed with, before anything the person
 * said to it that its agent had not read: OpenAgent's words to the agent, never the person's. A reader of the session's prompts (the chat) knows it by these
 * words and shows it as OpenAgent's note ({@link restartOf}).
 */
function restartedLine(updated = false): string {
  return `OpenAgent restarted${updated ? ' (it was updated)' : ''} and interrupted your last turn: go on where you were. Commands you ran in the background were ended with it; start again any you were waiting on.`
}

const CUT_OFF_OPENING = 'These were still running when it did, and were cut off before they finished:'

/**
 * The restart's line, and after it what the agent was still running when the restart ended its
 * turn ({@link DriverTurn.cutOff}), one per line: the agent learns which work never finished, a
 * test run's result it was waiting on too.
 */
export function restartedPrompt(cutOff: readonly string[]): string {
  const line = restartedLine()
  return cutOff.length === 0 ? line : `${line}\n\n${CUT_OFF_OPENING}\n${cutOff.map(what => `- ${what}`).join('\n')}`
}

/** The restart a {@link restartedPrompt} says: whether an update caused it, in the log of a session from when updates paused them (until #3244), and what it cut off, nothing when nothing was; undefined when `prompt` is none. */
export function restartOf(prompt: string): { updated: boolean; cutOff: string[] } | undefined {
  for (const updated of [true, false]) {
    const line = restartedLine(updated)
    if (prompt === line) return { updated, cutOff: [] }
    const opening = `${line}\n\n${CUT_OFF_OPENING}\n`
    if (prompt.startsWith(opening)) return { updated, cutOff: prompt.slice(opening.length).split('\n').map(what => what.replace(/^- /, '')) }
  }
  return undefined
}

// A turn its agent provider's usage limit stopped goes on with OpenAgent's words to the agent, never
// the person's: on another account at once (`rotation.ts`), or on the same one once it has room
// again (`limit-stop.ts`). A reader of the session's prompts (the chat) knows them by these words and
// shows them as OpenAgent's note, as it does a {@link restartedPrompt}.

/** What the next account is told after a usage limit switched the session to it, or the agent refused the account it was on: the prompt is in the conversation already. */
export function switchedAccountPrompt(agent: string, refused = false): string {
  return `${refused ? `${agent} refused the account you ran on` : 'A usage limit stopped you'}. The work goes on now on another ${agent} account: continue where you stopped.`
}

/** What a session its usage limit stopped is told when it goes on once there is room again: the conversation is there, the turn is not finished. */
export const ROOM_AGAIN_PROMPT = 'A usage limit stopped your last turn before it was done. There is room again now: continue from where you stopped.'

/** A session's switch to another account after a usage limit stopped the one it was on, or its agent refused it: the accounts by name, and the agent's service as a person reads it ("Claude"). */
export interface AccountSwitch {
  from: string
  to: string
  agent: string
  /** When `from` is free again, in a few words ("2 h 18 min"); for a refused one, when it is tried again. */
  freesIn?: string
  /** The agent refused `from` (its plan, its payment, its sign-in): no limit. */
  refused?: true
}

/** The notice a session's record keeps of a {@link AccountSwitch}, the line the terminal prints. */
export function switchedNotice(change: AccountSwitch): string {
  if (change.refused) return `↻ Switched to ${change.to}'s ${change.agent}: ${change.agent} refused ${change.from}'s${change.freesIn !== undefined ? `, next try in ${change.freesIn}` : ''}.`
  return `↻ Switched to ${change.to}'s ${change.agent}: ${change.from}'s hit its limit${change.freesIn !== undefined ? `, free again in ${change.freesIn}` : ''}.`
}

/** The switch a {@link switchedNotice} says; undefined when `message` is none. */
export function switchedOf(message: string): AccountSwitch | undefined {
  const limit = /^↻ Switched to (.+)'s (\S+): (.+)'s hit its limit(?:, free again in ([^.]+))?\.$/.exec(message)
  const refused = limit ? undefined : /^↻ Switched to (.+)'s (\S+): \S+ refused (.+)'s(?:, next try in ([^.]+))?\.$/.exec(message)
  const said = limit ?? refused
  if (!said) return undefined
  const change: AccountSwitch = { to: said[1]!, agent: said[2]!, from: said[3]!, ...(said[4] !== undefined ? { freesIn: said[4] } : {}), ...(refused ? { refused: true as const } : {}) }
  return switchedNotice(change) === message ? change : undefined
}

/** A usage limit's window in a sentence, as in "its weekly limit": `five_hour` is "five-hour", `seven_day` "weekly". */
export function limitWindowWords(window: string): string {
  return LIMIT_WINDOWS[window] ?? window.replace(/_/g, '-')
}

const LIMIT_WINDOWS: Record<string, string> = { five_hour: 'five-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet', seven_day_overage_included: 'weekly model', weekly: 'weekly' }

/** Which of OpenAgent's prompts after a usage limit or a refused account `prompt` is, with the agent a switch went on with; undefined when it is none. */
export function limitGoOn(prompt: string): { switched: { agent: string; refused?: true } } | { roomAgain: true } | undefined {
  if (prompt === ROOM_AGAIN_PROMPT) return { roomAgain: true }
  const agent = /^.+\. The work goes on now on another (.+) account: continue where you stopped\.$/.exec(prompt)?.[1]
  if (agent === undefined) return undefined
  if (prompt === switchedAccountPrompt(agent)) return { switched: { agent } }
  return prompt === switchedAccountPrompt(agent, true) ? { switched: { agent, refused: true } } : undefined
}
