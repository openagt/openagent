import type { SessionEvent } from '../../../src/log/session-event.js'
import type { LogWindow } from '../../../src/log/log-window.js'
import { answeredQuestion } from '@openagt/agent-driver/browser'
import { isOpenAgentsPrompt } from './row-words.js'

/**
 * Whether a message sent in a session is the person's own: a prompt OpenAgent did not write (it restarted, a usage
 * limit ended a turn), or one the agent read between two steps (`prompt` false); never the answer to a question the
 * agent asked, which its question's row shows. The jump list names these, and ↑ and ↓ bring them back (#2503).
 */
export function isOwnMessage(text: string, prompt: boolean): boolean {
  return (!prompt || !isOpenAgentsPrompt(text)) && answeredQuestion(text) === undefined
}

/**
 * The messages the person sent in a session, oldest first, as the jump list names them: the ones before the lines
 * the page holds (`sent`), which a long session's page reads off its log window without its rows, then the
 * window's own prompts and the messages read between two steps (#2503). The ↑ and ↓ keys of its box bring them
 * back, as Claude Code's and T3 Code's boxes do. The same message sent twice in a row is one.
 */
export function sentMessages(window: Pick<LogWindow, 'sent' | 'events'>): string[] {
  const sent: string[] = []
  const add = (text: string, prompt: boolean): void => {
    const trimmed = text.trim()
    if (trimmed && isOwnMessage(trimmed, prompt) && trimmed !== sent.at(-1)) sent.push(trimmed)
  }
  for (const one of window.sent) add(one.text, one.turn !== undefined)
  for (const e of window.events) {
    if (e.kind !== 'driver') continue
    if (e.event.type === 'start') add(e.event.prompt, true)
    else if (e.event.type === 'steered') add(e.event.text, false)
  }
  return sent
}
