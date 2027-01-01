import type { SessionEvent } from '../../../src/log/session-event.js'
import { ListTodo } from 'lucide-react'
import { expect, test } from 'vitest'
import { automationCommand, schedulerNews, schedulerPrinted, type PromptCards } from './scheduler-message.js'
import type { UiPrompt } from '@openagt/sessions/parts'

// The scheduler's texts as sessions' logs have them: its opening sentence, then what the automation's shell line printed, which
// only the module that names the automation shows as cards (`chat.promptCards`; github-auto-reply's, Tickets' own
// tests show theirs).
const PR = 'https://github.com/openagt/openagent/pull/2589'
const FOUND = 'The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.'
const RESUMED = 'The scheduler continues this session with this command because its check said what is below for it. It says why the session continues; what the work is, the command says.'
const scheduler = { openagent: 'scheduler' as const, automation: 'reply', for: 'suleimansh' }
const driver = (event: Extract<SessionEvent, { kind: 'driver' }>['event']): SessionEvent => ({ kind: 'driver', event })

/** A module that shows `reply`'s and `triage`'s prompts as cards, noting what it was given: each line, a comment of its writer's. */
function reader(given: UiPrompt[]): PromptCards {
  return {
    cards: prompt => {
      if (!['reply', 'triage'].includes(prompt.automation?.split(' ')[0] ?? '')) return undefined
      given.push(prompt)
      const lines = prompt.text.trim().split('\n')
      if (lines[0] === 'owed') return { cards: [], did: 'reminded about a comment still owed' }
      return lines.every(line => line.startsWith('- ')) ? { cards: lines.map(line => ({ heading: line.slice(2) })) } : undefined
    },
  }
}

test("the first module that shows the prompt as cards does, after the scheduler's opening; the automation's word goes with it, and a shortened prompt is given whole lines, said shortened", () => {
  const given: UiPrompt[] = []
  // A module that shows no prompt as cards, or this one as none, leaves it to the next.
  const readers: PromptCards[] = [{ cards: () => undefined }, { cards: () => ({ cards: [] }) }, reader(given)]
  expect(schedulerNews(driver({ type: 'start', prompt: '/reply', found: `${FOUND}\n- rom`, by: scheduler }), readers)).toEqual({ cards: [{ heading: 'rom' }] })
  expect(schedulerNews(driver({ type: 'start', prompt: `/reply\n\n${RESUMED}\n- rom\n- dani`, by: scheduler }), readers)?.cards.map(card => card.heading)).toEqual(['rom', 'dani'])
  expect(schedulerNews(driver({ type: 'steered', text: '- eve', by: { openagent: 'scheduler', automation: 'reply' } }), readers)?.cards).toHaveLength(1)
  const cut = '- a\n- b\n(cut: the check printed 9000 characters, these are the first 30; it asked what is new since 2026-12-20T10:00:00Z)'
  schedulerNews(driver({ type: 'start', prompt: '/triage', found: `${FOUND}\n${cut}`, by: { openagent: 'scheduler', automation: 'triage quick' } }), readers)
  expect(given).toEqual([
    { text: '\n- rom', automation: 'reply' },
    { text: '\n- rom\n- dani', automation: 'reply' },
    { text: '- eve', automation: 'reply' },
    { text: '\n- a\n- b', automation: 'triage quick', shortened: true },
  ])
  // A prompt its module gives no card for, only what the scheduler did: the line under it says that.
  expect(schedulerNews(driver({ type: 'steered', text: 'owed', by: { openagent: 'scheduler', automation: 'reply' } }), readers)).toEqual({ cards: [], did: 'reminded about a comment still owed' })
})

test("what the module reads as none of its things, a row of no module's, or a person's message, is shown as sent: none of it is news", () => {
  const readers = [reader([])]
  expect(schedulerNews(driver({ type: 'start', prompt: '/reply', found: `${FOUND}\nYou are called on issue #1 (u):`, by: scheduler }), readers)).toBeUndefined()
  expect(schedulerNews(driver({ type: 'start', prompt: '/reply', found: `${FOUND}\n- rom`, by: scheduler }), [])).toBeUndefined()
  expect(schedulerNews(driver({ type: 'start', prompt: '/update-tickets', found: `${FOUND}\n- rom`, by: { openagent: 'scheduler', automation: 'update-tickets' } }), readers)).toBeUndefined()
  expect(schedulerNews(driver({ type: 'start', prompt: `New on your pull request #1 (${PR}):\n- rom` }), readers)).toBeUndefined()
})

test("a JSON list of texts that a check of no module's printed, a person's own automation's: a list, its entries; one cut short says so; anything else is no list", () => {
  const of = (printed: string) => schedulerNews(driver({ type: 'start', prompt: '/mine', found: `${FOUND}\n${printed}`, by: { openagent: 'scheduler', automation: 'mine' } }), [])?.cards
  expect(of('["one", " "]')).toEqual([{ icon: ListTodo, heading: 'Found by the automation', entries: ['one'] }])
  expect(of('[\n  "a",\n  "b",\n(cut: the check printed 9000 characters, these are the first 30; it asked what is new since 2026-12-20T10:00:00Z)')).toEqual([{ icon: ListTodo, heading: 'Found by the automation', entries: ['a', 'b'], note: 'More were listed' }])
  expect(of('[{"file":"a.md"}]')).toBeUndefined()
  expect(of('[]')).toBeUndefined()
  expect(of('Something new')).toBeUndefined()
})

test("the command of the automation a message is from: a session's by what it was sent first, a message handed while it worked by its row; none for an automation kept on this computer, nor a person's", () => {
  expect(automationCommand(driver({ type: 'start', prompt: `/reply\n\n${RESUMED}\n…`, by: scheduler }))).toBe('reply')
  expect(automationCommand(driver({ type: 'steered', text: `New on your pull request #2589 (${PR}):`, by: { openagent: 'scheduler', automation: 'reply' } }))).toBe('reply')
  expect(automationCommand(driver({ type: 'start', prompt: 'Tidy the docs', by: { openagent: 'scheduler', automation: 'Tidy the docs' } }))).toBeUndefined()
  expect(automationCommand(driver({ type: 'start', prompt: '/reply' }))).toBeUndefined()
})

test("what a check printed, as it was printed, for the page to show when no module reads it: after the opening, a resumed session's after its command; none for a session started by its command alone", () => {
  const by = { openagent: 'scheduler' as const, automation: 'update-tickets' }
  expect(schedulerPrinted(driver({ type: 'start', prompt: '/update-tickets', found: `${FOUND}\nNothing was imported yet: this is the first import.`, by }))).toBe('Nothing was imported yet: this is the first import.')
  expect(schedulerPrinted(driver({ type: 'start', prompt: `/work-queue\n\n${RESUMED}\n["one entry"]`, by: scheduler }))).toBe('["one entry"]')
  expect(schedulerPrinted(driver({ type: 'steered', text: 'Something new', by: { openagent: 'scheduler', automation: 'mine' } }))).toBe('Something new')
  expect(schedulerPrinted(driver({ type: 'start', prompt: '/update-tickets', by }))).toBeUndefined()
  expect(schedulerPrinted(driver({ type: 'start', prompt: 'go on' }))).toBeUndefined()
})
