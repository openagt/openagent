import { limitGoOn, limitWindowWords, switchedOf, isPrompt } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import type { RowWords } from './row-words.js'

// A turn its account's usage limit stopped, where OpenAgent went on at once on another account of
// the person's (`rotation.ts`), wrote four rows in a row: the usage reading that the window was
// used up, the agent's own "You've hit your weekly limit", the same words again in a red box as
// "The agent reported an error", and the switch's notice; then the prompt the next account went on
// with. Nothing stopped: the session went on by itself. So the chat says it once, calmly, where the
// session went on: "Dani's Claude hit its weekly limit, went on with Dani_4's". The red box stays
// for a limit that did stop the session: every account at its limit, with no switch after it. An
// account its agent refused (its plan ended) is switched over the same, and said so: "Claude
// refused Dani_4's, went on with Dani's".

/** The rows a switch of accounts folds into one line: the ones it hides, and the line, on the row that says it. */
export interface LimitSwitches {
  hidden: Set<SessionEvent>
  words: Map<SessionEvent, RowWords>
}

/** Whether an event is the agent's own work, which a limit's rows never reach back past. */
function isWork(e: SessionEvent): boolean {
  if (e.kind !== 'driver') return !(e.kind === 'usage' || e.kind === 'agent-provider-session' || e.kind === 'title')
  return ['start', 'steered', 'action', 'thought', 'output', 'subagent', 'notice'].includes(e.event.type)
}

/**
 * Each switch of accounts in the log, with the limit's rows before it in its turn: the used-up
 * usage reading, the error the agent reported, and the message of the agent's that said the same.
 * The line is on the prompt the next account went on with, OpenAgent's note; on the switch's notice
 * until that prompt is there.
 */
export function limitSwitches(events: readonly SessionEvent[]): LimitSwitches {
  const hidden = new Set<SessionEvent>()
  const words = new Map<SessionEvent, RowWords>()
  events.forEach((notice, at) => {
    if (notice.kind !== 'driver' || notice.event.type !== 'notice') return
    const change = switchedOf(notice.event.message)
    if (!change) return
    const errors = new Set<string>()
    let window: string | undefined
    for (let back = at - 1; back >= 0; back--) {
      const e = events[back]!
      if (e.kind === 'driver' && e.event.type === 'error') {
        errors.add(e.event.message.trim())
        hidden.add(e)
      } else if (e.kind === 'driver' && e.event.type === 'rate-limit') {
        if (e.event.limit.status !== 'rejected') continue
        window ??= e.event.limit.window
        hidden.add(e)
      } else if (e.kind === 'driver' && e.event.type === 'text') {
        if (!errors.has(e.event.text.trim())) break
        hidden.add(e)
      } else if (isWork(e)) break
    }
    const line = { said: change.refused ? `${change.agent} refused ${change.from}'s account. The session continued on ${change.to}'s.` : `${change.from}'s ${change.agent} account hit its ${window !== undefined ? `${limitWindowWords(window)} ` : ''}limit. The session continued on ${change.to}'s.` }
    const next = events.slice(at + 1).find(isPrompt)
    const goesOn = isPrompt(next) && limitGoOn(next.event.prompt)
    if (goesOn && 'switched' in goesOn) {
      hidden.add(notice)
      words.set(next, line)
    } else words.set(notice, line)
  })
  return { hidden, words }
}
