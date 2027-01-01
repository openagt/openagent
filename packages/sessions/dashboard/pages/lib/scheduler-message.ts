import type { SessionEvent } from '../../../src/log/session-event.js'
import type { OptionPlaces } from '@openagt/ui/module'
import type { UiPrompt, UiPromptCards } from '@openagt/sessions/parts'
import { ListTodo } from 'lucide-react'
import { fromScheduler } from './who-acted.js'

// What the scheduler's message says, read back from the text it sent the agent, so the chat shows each thing it brought on
// its own card: a comment, a red check, an issue that changed, the queue's entry a session works. The text is the scheduler's
// opening sentence (`scheduled-agents`' `check.ts`), then what the automation's shell line printed, its output, which only the
// module whose automation it is shows as cards (`chat.promptCards`): github-auto-reply's `reply`, Tickets'
// `update-tickets` and `work-queue`. An output no module shows as cards is shown as it was sent, but a JSON list of texts, which any automation's check may print (a person's own):
// the chat says it is a list, then each entry.

/** A module that shows its automations' prompts as cards (`chat.promptCards`). */
export type PromptCards = OptionPlaces['chat.promptCards']

/** The scheduler's first sentence to the agent: it says what the text after it is. */
const OPENING = /^The scheduler (?:starts|continues) this .*$/m

/** The line that ends a long print the scheduler cut after a whole line (`scheduled-agents`' `check.ts`). */
const CUT = /\n\(cut: the check printed .*\)$/

/** What the row's check printed, in the text the scheduler sent: after its opening sentence, when it has one. */
function printedIn(sent: string): string {
  const opening = OPENING.exec(sent)
  return opening ? sent.slice(opening.index + opening[0].length) : sent
}

/**
 * What the scheduler's message `e` brought, as cards, when it is the scheduler's and a module of `readers` shows it as cards:
 * a new session's by what its check found, a session it went on with by its prompt, a working one by the message it was
 * handed.
 */
export function schedulerNews(e: SessionEvent, readers: readonly PromptCards[]): UiPromptCards | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered') || !fromScheduler(e)) return undefined
  const row = schedulerRow(e)
  if (row === undefined) return undefined
  const event = e.event
  const sent = printedIn(event.type === 'steered' ? event.text : (event.found ?? event.prompt))
  const cut = CUT.test(sent)
  const printed = cut ? sent.replace(CUT, '') : sent
  const prompt: UiPrompt = { text: printed, automation: row, ...(cut ? { shortened: true as const } : {}) }
  return cardsOf(prompt, readers) ?? listed(printed, cut)
}

/** `prompt` as the first module of `readers` that shows it as cards does: its cards, or what it says the sender did. */
function cardsOf(prompt: UiPrompt, readers: readonly PromptCards[]): UiPromptCards | undefined {
  for (const reader of readers) {
    const read = reader.cards(prompt)
    if (read !== undefined && (read.cards.length > 0 || read.did !== undefined)) return read
  }
  return undefined
}

/** What a check of no module's printed, when it is a JSON list of texts: the list, and its entries; one cut after a whole line is closed where it was cut. */
function listed(printed: string, cut: boolean): UiPromptCards | undefined {
  let value: unknown
  try {
    value = JSON.parse(cut ? `${printed.trimEnd().replace(/,$/, '')}]` : printed)
  } catch {
    return undefined
  }
  if (!Array.isArray(value) || !value.every(entry => typeof entry === 'string')) return undefined
  const entries = (value as string[]).map(entry => entry.trim()).filter(entry => entry !== '')
  return entries.length > 0 ? { cards: [{ icon: ListTodo, heading: 'Found by the automation', entries, ...(cut ? { note: 'More were listed' } : {}) }] } : undefined
}

/**
 * What the row's check printed, that the scheduler's message `e` brought, as it was printed: after the scheduler's
 * opening, a new session's from what its check found, a session it went on with from its prompt, after the command; a
 * working one's, the message it was handed. None for a session started by its command alone. The page shows it as it
 * is when no module reads it.
 */
export function schedulerPrinted(e: SessionEvent): string | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered') || !fromScheduler(e)) return undefined
  const event = e.event
  const sent = event.type === 'steered' ? event.text : (event.found ?? event.prompt)
  if (event.type === 'start' && OPENING.exec(sent) === null) return undefined
  const printed = printedIn(sent).trim()
  return printed !== '' ? printed : undefined
}

/**
 * The row of the automation whose message `e` is, its command without its slash and its word (`triage quick`): the
 * one that started or went on with it, or handed it the message. None for a message of no row.
 */
function schedulerRow(e: SessionEvent): string | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered')) return undefined
  const by = e.event.by
  return by !== undefined && 'openagent' in by && by.openagent === 'scheduler' ? by.row : undefined
}

/**
 * The command of the automation whose message `e` is, without its slash (`reply`): what a session it started or went
 * on with was sent first; for one it handed a message while it worked, its row's, which is named after its command.
 * None for an automation kept on this computer, whose prompt is its own text.
 */
export function schedulerAutomation(e: SessionEvent): string | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered') || !fromScheduler(e)) return undefined
  if (e.event.type === 'start') return /^\/(\S+)/.exec(e.event.prompt)?.[1]
  const by = e.event.by
  return by !== undefined && 'openagent' in by && by.openagent === 'scheduler' ? by.row : undefined
}
