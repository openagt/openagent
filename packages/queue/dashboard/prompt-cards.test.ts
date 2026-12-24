import type { RunEvent } from '@openagt/hooks'
import type { UiPrompt, UiPromptCard } from '@openagt/hooks/ui'
import { expect, test } from 'vitest'
import { queueCards } from './prompt-cards.js'

// The scheduler's texts as runs' logs have them, after the scheduler's opening sentence, which the dashboard takes off
// before the module shows the output as cards (`chat.promptCards`), as `news` does here.
const FOUND = 'The scheduler starts this command because its check printed what is below. It says why this run started; what the work is, the command says.'
const scheduler = { openagent: 'scheduler' as const, row: 'reply', for: 'suleimansh' }
const driver = (event: Extract<RunEvent, { kind: 'driver' }>['event']): RunEvent => ({ kind: 'driver', event })
const OPENING = /^The scheduler (?:starts|continues) this .*$/m
const CUT = /\n\(cut: the check printed .*\)$/

/** What the scheduler's message `e` brought, as the dashboard has the module read it. */
function news(e: RunEvent): { items: UiPromptCard[] } | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered')) return undefined
  const sent = e.event.type === 'steered' ? e.event.text : (e.event.found ?? e.event.prompt)
  const opening = OPENING.exec(sent)
  const printed = opening ? sent.slice(opening.index + opening[0].length) : sent
  const by = e.event.by
  const row = by !== undefined && 'openagent' in by ? (by as { row: string }).row : ''
  const cut = CUT.test(printed)
  const prompt: UiPrompt = { automation: row, text: cut ? printed.replace(CUT, '') : printed, ...(cut ? { shortened: true as const } : {}) }
  const items = queueCards(prompt)
  return items !== undefined && items.length > 0 ? { items } : undefined
}

test("work-queue's check: the first of the queue's entries, the one the session works, and how many wait after it; no list is no entry", () => {
  const by = { openagent: 'scheduler' as const, row: 'work-queue' }
  const of = (printed: string, prompt = '/work-queue') => news(driver({ type: 'start', prompt, found: `${FOUND}\n${printed}`, by }))?.items
  expect(of('[\n  "Create tickets/2026-08-01_login-page.plan.md"\n]')).toEqual([{ kind: 'queued', entry: 'Create tickets/2026-08-01_login-page.plan.md', more: 0 }])
  expect(of('[\n  "[Login \\"page\\"](tickets/a.md)",\n  "b",\n  "c"\n]')).toEqual([{ kind: 'queued', entry: '[Login "page"](tickets/a.md)', more: 2 }])
  // A long list the scheduler cut after a whole line: how many wait is not known.
  expect(of('[\n  "a",\n  "b",\n(cut: the check printed 9000 characters, these are the first 12; it asked what is new since 2026-12-20T10:00:00Z)')).toEqual([{ kind: 'queued', entry: 'a', more: 1, shortened: true }])
  expect(of('two entries')).toBeUndefined()
  expect(of('[]')).toBeUndefined()
})

test('a prompt of another automation, or of none, is not the queue\'s: no card', () => {
  const list = '[\n  "a"\n]'
  expect(queueCards({ text: list, automation: 'work-queue' })).toEqual([{ kind: 'queued', entry: 'a', more: 0 }])
  expect(queueCards({ text: list, automation: 'plan-tickets' })).toBeUndefined()
  expect(queueCards({ text: list })).toBeUndefined()
})
