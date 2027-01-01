import type { SessionEvent } from '@openagt/sessions'
import { expect, test } from 'vitest'
import { ListTodo } from 'lucide-react'
import { queueCards } from './prompt-cards.js'
import type { UiPrompt, UiPromptCard } from '@openagt/sessions/parts'

// The scheduler's texts as sessions' logs have them, after the scheduler's opening sentence, which the dashboard removes
// before the module shows the output as cards (`chat.promptCards`), as `news` does here.
const FOUND = 'The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.'
const scheduler = { openagent: 'scheduler' as const, automation: 'reply', for: 'suleimansh' }
const driver = (event: Extract<SessionEvent, { kind: 'driver' }>['event']): SessionEvent => ({ kind: 'driver', event })
const OPENING = /^The scheduler (?:starts|continues) this .*$/m
const CUT = /\n\(cut: the check printed .*\)$/

/** What the scheduler's message `e` brought, as the dashboard has the module read it. */
function news(e: SessionEvent): { items: UiPromptCard[] } | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered')) return undefined
  const sent = e.event.type === 'steered' ? e.event.text : (e.event.found ?? e.event.prompt)
  const opening = OPENING.exec(sent)
  const printed = opening ? sent.slice(opening.index + opening[0].length) : sent
  const by = e.event.by
  const automation = by !== undefined && 'openagent' in by ? (by as { automation: string }).automation : ''
  const cut = CUT.test(printed)
  const prompt: UiPrompt = { automation, text: cut ? printed.replace(CUT, '') : printed, ...(cut ? { shortened: true as const } : {}) }
  const items = queueCards(prompt)?.cards
  return items !== undefined ? { items } : undefined
}

test("work-queue's check: the first of the queue's entries, the one the session works, and how many wait after it; no list is no entry", () => {
  const by = { openagent: 'scheduler' as const, automation: 'work-queue' }
  const of = (printed: string, prompt = '/work-queue') => news(driver({ type: 'start', prompt, found: `${FOUND}\n${printed}`, by }))?.items
  expect(of('[\n  "Create tickets/2026-08-01_login-page.plan.md"\n]')).toEqual([{ icon: ListTodo, heading: 'From the queue', entries: ['Create tickets/2026-08-01_login-page.plan.md'] }])
  expect(of('[\n  "[Login \\"page\\"](tickets/a.md)",\n  "b",\n  "c"\n]')).toEqual([{ icon: ListTodo, heading: 'From the queue', entries: ['[Login "page"](tickets/a.md)'], note: '2 more wait in the queue' }])
  // A long list the scheduler cut after a whole line: how many wait is not known.
  expect(of('[\n  "a",\n  "b",\n(cut: the check printed 9000 characters, these are the first 12; it asked what is new since 2026-12-20T10:00:00Z)')).toEqual([{ icon: ListTodo, heading: 'From the queue', entries: ['a'], note: 'More wait in the queue' }])
  expect(of('two entries')).toBeUndefined()
  expect(of('[]')).toBeUndefined()
})

test('a prompt of another automation, or of none, is not the queue\'s: no card', () => {
  const list = '[\n  "a"\n]'
  expect(queueCards({ text: list, automation: 'work-queue' })).toEqual({ cards: [{ icon: ListTodo, heading: 'From the queue', entries: ['a'] }] })
  expect(queueCards({ text: '["a", "b"]', automation: 'work-queue' })?.cards[0]?.note).toBe('1 more waits in the queue')
  expect(queueCards({ text: list, automation: 'plan-tickets' })).toBeUndefined()
  expect(queueCards({ text: list })).toBeUndefined()
})
