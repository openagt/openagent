import type { RunEvent } from '@openagt/hooks'
import type { UiPrompt } from '@openagt/hooks/ui'
import { expect, test } from 'vitest'
import { schedulerCommand, schedulerNews, schedulerPrinted, type PromptCards } from './scheduler-message.js'

// The scheduler's texts as runs' logs have them: its opening sentence, then what the automation's shell line printed, which
// only the module that names the automation shows as cards (`chat.promptCards`; github-auto-reply's, Tickets' and Queue's own
// tests show theirs).
const PR = 'https://github.com/openagt/openagent/pull/2589'
const FOUND = 'The scheduler starts this command because its check printed what is below. It says why this run started; what the work is, the command says.'
const RESUMED = 'The scheduler continues this run with this command because its check said what is below for it. It says why the run continues; what the work is, the command says.'
const scheduler = { openagent: 'scheduler' as const, row: 'reply', for: 'suleimansh' }
const driver = (event: Extract<RunEvent, { kind: 'driver' }>['event']): RunEvent => ({ kind: 'driver', event })

/** A module that shows `reply`'s and `triage`'s prompts as cards, noting what it was given: each line, a comment of its writer's. */
function reader(given: UiPrompt[]): PromptCards {
  return {
    cards: prompt => {
      if (!['reply', 'triage'].includes(prompt.automation?.split(' ')[0] ?? '')) return undefined
      given.push(prompt)
      const lines = prompt.text.trim().split('\n')
      return lines.every(line => line.startsWith('- ')) ? lines.map(line => ({ kind: 'comment', login: line.slice(2), did: 'commented', place: { label: 'issue #1' }, body: '' })) : undefined
    },
  }
}

test("the first module that shows the prompt as cards does, after the scheduler's opening; the automation's word goes with it, and a shortened prompt is given whole lines, said shortened", () => {
  const given: UiPrompt[] = []
  // A module that shows no prompt as cards leaves it to the next.
  const readers: PromptCards[] = [{ cards: () => undefined }, reader(given)]
  expect(schedulerNews(driver({ type: 'start', prompt: '/reply', found: `${FOUND}\n- rom`, by: scheduler }), readers)).toEqual({ items: [{ kind: 'comment', login: 'rom', did: 'commented', place: { label: 'issue #1' }, body: '' }] })
  expect(schedulerNews(driver({ type: 'start', prompt: `/reply\n\n${RESUMED}\n- rom\n- dani`, by: scheduler }), readers)?.items.map(item => (item.kind === 'comment' ? item.login : ''))).toEqual(['rom', 'dani'])
  expect(schedulerNews(driver({ type: 'steered', text: '- eve', by: { openagent: 'scheduler', row: 'reply' } }), readers)?.items).toHaveLength(1)
  const cut = '- a\n- b\n(cut: the check printed 9000 characters, these are the first 30; it asked what is new since 2026-12-20T10:00:00Z)'
  schedulerNews(driver({ type: 'start', prompt: '/triage', found: `${FOUND}\n${cut}`, by: { openagent: 'scheduler', row: 'triage quick' } }), readers)
  expect(given).toEqual([
    { text: '\n- rom', automation: 'reply' },
    { text: '\n- rom\n- dani', automation: 'reply' },
    { text: '- eve', automation: 'reply' },
    { text: '\n- a\n- b', automation: 'triage quick', shortened: true },
  ])
})

test("what the module reads as none of its things, a row of no module's, or a person's message, is shown as sent: none of it is news", () => {
  const readers = [reader([])]
  expect(schedulerNews(driver({ type: 'start', prompt: '/reply', found: `${FOUND}\nYou are called on issue #1 (u):`, by: scheduler }), readers)).toBeUndefined()
  expect(schedulerNews(driver({ type: 'start', prompt: '/reply', found: `${FOUND}\n- rom`, by: scheduler }), [])).toBeUndefined()
  expect(schedulerNews(driver({ type: 'start', prompt: '/update-tickets', found: `${FOUND}\n- rom`, by: { openagent: 'scheduler', row: 'update-tickets' } }), readers)).toBeUndefined()
  expect(schedulerNews(driver({ type: 'start', prompt: `New on your pull request #1 (${PR}):\n- rom` }), readers)).toBeUndefined()
})

test("a JSON list of texts that a check of no module's printed, a person's own automation's: a list, its entries; one cut short says so; anything else is no list", () => {
  const of = (printed: string) => schedulerNews(driver({ type: 'start', prompt: '/mine', found: `${FOUND}\n${printed}`, by: { openagent: 'scheduler', row: 'mine' } }), [])?.items
  expect(of('["one", " "]')).toEqual([{ kind: 'listed', what: 'Listed by its check', entries: ['one'] }])
  expect(of('[\n  "a",\n  "b",\n(cut: the check printed 9000 characters, these are the first 30; it asked what is new since 2026-12-20T10:00:00Z)')).toEqual([{ kind: 'listed', what: 'Listed by its check', entries: ['a', 'b'], shortened: true }])
  expect(of('[{"file":"a.md"}]')).toBeUndefined()
  expect(of('[]')).toBeUndefined()
  expect(of('Something new')).toBeUndefined()
})

test("the command of the automation a message is from: a session's by what it was sent first, a message handed while it worked by its row; none for an automation kept on this computer, nor a person's", () => {
  expect(schedulerCommand(driver({ type: 'start', prompt: `/reply\n\n${RESUMED}\n…`, by: scheduler }))).toBe('reply')
  expect(schedulerCommand(driver({ type: 'steered', text: `New on your pull request #2589 (${PR}):`, by: { openagent: 'scheduler', row: 'reply' } }))).toBe('reply')
  expect(schedulerCommand(driver({ type: 'start', prompt: 'Tidy the docs', by: { openagent: 'scheduler', row: 'Tidy the docs' } }))).toBeUndefined()
  expect(schedulerCommand(driver({ type: 'start', prompt: '/reply' }))).toBeUndefined()
})

test("what a check printed, as it was printed, for the page to show when no module reads it: after the opening, a resumed session's after its command; none for a session started by its command alone", () => {
  const by = { openagent: 'scheduler' as const, row: 'update-tickets' }
  expect(schedulerPrinted(driver({ type: 'start', prompt: '/update-tickets', found: `${FOUND}\nNothing was imported yet: this is the first import.`, by }))).toBe('Nothing was imported yet: this is the first import.')
  expect(schedulerPrinted(driver({ type: 'start', prompt: `/work-queue\n\n${RESUMED}\n["one entry"]`, by: scheduler }))).toBe('["one entry"]')
  expect(schedulerPrinted(driver({ type: 'steered', text: 'Something new', by: { openagent: 'scheduler', row: 'mine' } }))).toBe('Something new')
  expect(schedulerPrinted(driver({ type: 'start', prompt: '/update-tickets', by }))).toBeUndefined()
  expect(schedulerPrinted(driver({ type: 'start', prompt: 'go on' }))).toBeUndefined()
})
