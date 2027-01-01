import type { SessionEvent } from '@openagt/sessions'
import { expect, test } from 'vitest'
import { ListTodo } from 'lucide-react'
import { GitHubMark } from '@openagt/ui/module'
import type { UiPrompt, UiPromptCard } from '@openagt/sessions/parts'
import { ticketsCards } from './prompt-cards.js'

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
  const items = ticketsCards(prompt)?.cards
  return items !== undefined ? { items } : undefined
}

test("update-tickets' check: an issue that changed, a pull request that merged, who merged it, and the tickets it closes by their titles", () => {
  const found = [
    FOUND,
    'An issue changed: #2637, "Frontend deploy sync" (https://github.com/o/r/issues/2637).',
    'A pull request merged: #2650, "An open page stays put" (https://github.com/o/r/pull/2650), merged by @suleimansh.',
    '- It closes the ticket "Frontend deploy sync" (tickets/2026-12-09_frontend-deploy-sync.md).',
    'A pull request merged: #2652, "By a bot" (https://github.com/o/r/pull/2652).',
    '- It closes the ticket "2026-12-01_gone.md" (tickets/2026-12-01_gone.md).',
  ].join('\n')
  expect(news(driver({ type: 'start', prompt: '/update-tickets', found, by: { openagent: 'scheduler', automation: 'update-tickets' } }))?.items).toEqual([
    { icon: GitHubMark, heading: 'Changed on GitHub ·', place: { label: 'issue #2637', url: 'https://github.com/o/r/issues/2637' }, body: 'Frontend deploy sync' },
    { image: 'https://github.com/suleimansh.png?size=32', heading: '@suleimansh merged', place: { label: 'PR #2650', url: 'https://github.com/o/r/pull/2650' }, body: 'An open page stays put', note: 'Closes the ticket Frontend deploy sync' },
    { icon: GitHubMark, heading: 'Merged on GitHub ·', place: { label: 'PR #2652', url: 'https://github.com/o/r/pull/2652' }, body: 'By a bot', note: 'Closes the ticket 2026-12-01_gone.md' },
  ])
})

test("another automation's check that prints a list of texts: what the list is, by its automation, then every entry; a list cut short says so", () => {
  const of = (printed: string, automation: string) => news(driver({ type: 'start', prompt: `/${automation}`, found: `${FOUND}\n${printed}`, by: { openagent: 'scheduler', automation } }))?.items
  expect(of('[\n  "tickets/2026-12-20_safe-repo-list-emojis.md"\n]', 'plan-tickets')).toEqual([{ icon: ListTodo, heading: 'Tickets that need a plan', entries: ['tickets/2026-12-20_safe-repo-list-emojis.md'] }])
  expect(of('["tickets/a.md", "tickets/b.md"]', 'triage quick')).toEqual([{ icon: ListTodo, heading: 'Tickets to queue', entries: ['tickets/a.md', 'tickets/b.md'] }])
  expect(of('["tickets/a.md"]', 'triage consensual')).toEqual([{ icon: ListTodo, heading: 'Tickets to queue', entries: ['tickets/a.md'] }])
  expect(of('[\n  "tickets/a.md",\n  "tickets/b.md",\n(cut: the check printed 9000 characters, these are the first 30; it asked what is new since 2026-12-20T10:00:00Z)', 'plan-tickets')).toEqual([{ icon: ListTodo, heading: 'Tickets that need a plan', entries: ['tickets/a.md', 'tickets/b.md'], note: 'More were listed' }])
  // No list of texts reads as the news it says, else as it was sent.
  expect(of('[{"file":"a.md"}]', 'plan-tickets')).toBeUndefined()
  expect(of('[]', 'plan-tickets')).toBeUndefined()
})

test("a prompt of another automation, or of none, is not Tickets': no card", () => {
  const changed = 'An issue changed: #7, "Seven" (https://github.com/o/r/issues/7).'
  expect(ticketsCards({ text: changed, automation: 'update-tickets' })?.cards).toHaveLength(1)
  expect(ticketsCards({ text: changed, automation: 'reply' })).toBeUndefined()
  expect(ticketsCards({ text: '["tickets/a.md"]', automation: 'work-queue' })).toBeUndefined()
  expect(ticketsCards({ text: '["tickets/a.md"]', automation: 'constructor' })).toBeUndefined()
  expect(ticketsCards({ text: '["tickets/a.md"]' })).toBeUndefined()
})
