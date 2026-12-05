import type { RunEvent } from '@openagt/hooks'
import { isOpenAgentsPrompt } from './row-words.js'

/**
 * The messages the person sent in a session, oldest first, as its feed holds them: its prompts and
 * the messages it read between two steps (#2503). The ↑ and ↓ keys of its box bring them back, as
 * Claude Code's and T3 Code's boxes do. OpenAgent's own prompts (it restarted, a usage limit ended
 * a turn) are not the person's, and the same message sent twice in a row is one.
 */
export function sentMessages(events: readonly RunEvent[]): string[] {
  const sent: string[] = []
  for (const e of events) {
    if (e.kind !== 'driver') continue
    const text = e.event.type === 'start' ? (isOpenAgentsPrompt(e.event.prompt) ? undefined : e.event.prompt) : e.event.type === 'steered' ? e.event.text : undefined
    const trimmed = text?.trim()
    if (trimmed && trimmed !== sent.at(-1)) sent.push(trimmed)
  }
  return sent
}
