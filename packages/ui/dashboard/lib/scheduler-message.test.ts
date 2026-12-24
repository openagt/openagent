import type { RunEvent } from '@openagt/hooks'
import { expect, test } from 'vitest'
import { newsItems, schedulerCommand, schedulerNews, schedulerPrinted } from './scheduler-message.js'

// The scheduler's texts as runs' logs have them (github-auto-reply's lines, after the scheduler's opening).
const PR = 'https://github.com/openagt/openagent/pull/2589'
const FOUND = 'The scheduler starts this command because its check printed what is below. It says why this run started; what the work is, the command says.'
const RESUMED = 'The scheduler continues this run with this command because its check said what is below for it. It says why the run continues; what the work is, the command says.'
const scheduler = { openagent: 'scheduler' as const, row: 'reply', for: 'suleimansh' }
const driver = (event: Extract<RunEvent, { kind: 'driver' }>['event']): RunEvent => ({ kind: 'driver', event })

test('a new session: what its check found, a comment with its words, none of what the modules hand the agent after it', () => {
  const found = `${FOUND}\nYou are called on issue #2598 (https://github.com/openagt/openagent/issues/2598), "Make \`500k\` a dropdown":\n- @suleimansh commented (https://github.com/openagt/openagent/issues/2598#issuecomment-1):\n@suleimansh-agent can it change mid-session?\n\nOnly answer, no PR.`
  const e = driver({ type: 'start', prompt: '/reply', attached: `${found}\n\nOpenAgent brings you new comments on your pull requests.`, found, added: 'When you finish, commit.', by: scheduler })
  expect(schedulerNews(e)).toEqual({
    items: [{ kind: 'words', login: 'suleimansh', did: 'commented', place: { label: 'issue #2598', url: 'https://github.com/openagt/openagent/issues/2598#issuecomment-1' }, body: '@suleimansh-agent can it change mid-session?\n\nOnly answer, no PR.' }],
  })
})

test('a new session for a call in a discussion: the reply that called, without how the agent answers there; a reminder of a discussion comment (#2631)', () => {
  const url = 'https://github.com/vikejs/vike/discussions/3869'
  const found = `${FOUND}\nYou are called on discussion #3869 (${url}), "Benchmark review":\n- @brillout commented (${url}#discussioncomment-20259474):\n@brillout-agent answer\n\nAnswer in the discussion, in the thread of the comment that called you, where its writer reads it: \`github comment 3869 --reply-to <that comment's address> --body "<text>"\`; a call in the discussion's own text, with no --reply-to.`
  expect(schedulerNews(driver({ type: 'start', prompt: '/reply', attached: found, found, by: scheduler }))).toEqual({
    items: [{ kind: 'words', login: 'brillout', did: 'commented', place: { label: 'discussion #3869', url: `${url}#discussioncomment-20259474` }, body: '@brillout-agent answer' }],
  })
  expect(newsItems(`On GitHub, you were handed these and have not cleared them:\n- @brillout on #3869: @brillout-agent answer (${url}#discussioncomment-20259474)`)).toEqual([
    { kind: 'owed' },
  ])
})

test("a caller's words that do not call the agent: without what the agent is told of such words", () => {
  const url = 'https://github.com/openagt/openagent/issues/2690'
  expect(newsItems(`On issue #2690 (${url}), since your last turn began:\n- @suleimansh commented (${url}#issuecomment-1):\nLooks right to me.\n\nThe words above that do not call you may be people talking to each other, or to themselves: whether to answer them is your call. Leave one that is not for you, with no reply, and clear it: \`github-auto-reply owed done <its address> --how "not for me"\`; when none is for you, clear them and end your turn.`)).toEqual([
    { kind: 'words', login: 'suleimansh', did: 'commented', place: { label: 'issue #2690', url: `${url}#issuecomment-1` }, body: 'Looks right to me.' },
  ])
})

test("an ended session woken: red checks and a conflict, GitHub's, one item of a line each, a check linked when GitHub gave a link", () => {
  const e = driver({ type: 'start', prompt: `/reply\n\n${RESUMED}\nOn your pull request #2589 (${PR}), since your last turn began:\n- The check "build" failed (https://ci.example/1).\n- The check "lint" failed (no link).\n- The checks "a" (https://ci.example/a) and "b" (no link) failed.\n- It conflicts with main, which moved since.`, by: scheduler })
  expect(schedulerNews(e)?.items).toEqual([
    {
      kind: 'github',
      place: { label: 'PR #2589', url: PR },
      lines: [
        { what: 'check', text: 'The check [build](https://ci.example/1) failed.' },
        { what: 'check', text: 'The check "lint" failed.' },
        { what: 'check', text: 'The checks [a](https://ci.example/a) and "b" failed.' },
        { what: 'conflict', text: 'It conflicts with main, which moved since.' },
      ],
    },
  ])
})

test('a working session handed two comments, one on a line, in one message; a review; the commits pushed, without what the agent is told of them', () => {
  const text = [
    `New on your pull request #2618 (${PR}):`,
    `- @brillout on packages/vike/src/renderPageClient.ts line 100 (${PR}#discussion_r1):`,
    'Why this?',
    `- @brillout requested changes (${PR}#pullrequestreview-2):`,
    'See the line comments.',
    `- @brillout pushed 79c8958 "comment" (${PR}/commits/79c8958)`,
    '',
    'Review the commits above on your own, and answer there.',
    '- A table, oldest first.',
  ].join('\n')
  expect(schedulerNews(driver({ type: 'steered', text, by: { openagent: 'scheduler' } }))).toEqual({
    items: [
      { kind: 'words', login: 'brillout', did: 'commented on', place: { label: 'renderPageClient.ts:100', url: `${PR}#discussion_r1`, path: 'packages/vike/src/renderPageClient.ts' }, body: 'Why this?' },
      { kind: 'words', login: 'brillout', did: 'requested changes', place: { label: 'PR #2618', url: `${PR}#pullrequestreview-2` }, body: 'See the line comments.' },
      { kind: 'pushed', login: 'brillout', place: { label: 'PR #2618', url: PR }, sha: '79c8958', headline: 'comment', url: `${PR}/commits/79c8958` },
    ],
  })
})

test('the words an ended session was handed and did not clear, said again: owed, not news, one item each, their words, one line or more, not kept (#2719)', () => {
  const text = [
    'On GitHub, you were handed these and have not cleared them:',
    '- @rom on #7: Fix it,\nplease. (https://github.com/o/r/pull/7#issuecomment-3)',
    '- @rom on #7, src/a.ts line 3: typo (https://github.com/o/r/pull/7#discussion_r4)',
    '- @rom requested changes on #7: No. (https://github.com/o/r/pull/7#pullrequestreview-5)',
    '- @rom opened #8: @rom-agent do it (https://github.com/o/r/issues/8)',
  ].join('\n')
  expect(newsItems(text)).toEqual([{ kind: 'owed' }, { kind: 'owed' }, { kind: 'owed' }, { kind: 'owed' }])
})

test('a reminder after news in one message: the news, then the owed words', () => {
  const url = 'https://github.com/o/r/issues/7'
  expect(newsItems(`On issue #7 (${url}), since your last turn began:\n- @rom commented (${url}#issuecomment-1):\nAnd this?\n\nOn GitHub, you were handed these and have not cleared them:\n- @rom on #7: First. (${url}#issuecomment-0)`)).toEqual([
    { kind: 'words', login: 'rom', did: 'commented', place: { label: 'issue #7', url: `${url}#issuecomment-1` }, body: 'And this?' },
    { kind: 'owed' },
  ])
})

test("what reads as no such thing is shown as sent: a start whose check's words are not named apart, a person's message", () => {
  expect(schedulerNews(driver({ type: 'start', prompt: '/reply', attached: `${FOUND}\nYou are called on issue #1 (u):\n- @a commented (u):\nhi`, by: scheduler }))).toBeUndefined()
  expect(schedulerNews(driver({ type: 'start', prompt: `New on your pull request #1 (${PR}):\n- @a commented (u):\nhi` }))).toBeUndefined()
})

test("the command of the automation a message is from: a session's by what it was sent first, a message handed while it worked by its row; none for an automation kept on this computer, nor a person's", () => {
  expect(schedulerCommand(driver({ type: 'start', prompt: `/reply\n\n${RESUMED}\n…`, by: scheduler }))).toBe('reply')
  expect(schedulerCommand(driver({ type: 'steered', text: `New on your pull request #2589 (${PR}):`, by: { openagent: 'scheduler', row: 'reply' } }))).toBe('reply')
  expect(schedulerCommand(driver({ type: 'start', prompt: 'Tidy the docs', by: { openagent: 'scheduler', row: 'Tidy the docs' } }))).toBeUndefined()
  expect(schedulerCommand(driver({ type: 'start', prompt: '/reply' }))).toBeUndefined()
})

test("a new issue, as the reply check starts a run for it: who opened it, its number and its title, the issue's address the link", () => {
  expect(newsItems('A new issue: #2610, "Automations: the two "/triage" rows" (https://github.com/o/r/issues/2610), opened by @suleimansh, who can write to the project.')).toEqual([
    { kind: 'issue', login: 'suleimansh', place: { label: 'issue #2610', url: 'https://github.com/o/r/issues/2610' }, title: 'Automations: the two "/triage" rows' },
  ])
})

// The three sessions the scheduler started on 2026-12-09 that showed no bubble (their drivers did not record what the
// check found): their first messages as their logs have them, with `found` as the drivers now record it.
const BRINGS = 'OpenAgent brings you new comments on your pull requests, and what whoever called you on an issue or a pull request writes there next, as messages, as they come: do not look for new ones on GitHub yourself. Once you have answered one, where it was written, or done what it asks, clear it: `github-auto-reply owed done <its address>`.'
const started = (prompt: string, found: string, by: { openagent: 'scheduler'; row: string; for?: string }) => driver({ type: 'start', prompt, attached: `${found}\n\n${BRINGS}`, found, by })

test('a session started for a call in a discussion: who called, the discussion, the words; not what the agent is told of where to answer', () => {
  const found = `${FOUND}\nYou are called on discussion #3869 (https://github.com/vikejs/vike/discussions/3869), "Benchmark review: is this Vike setup (vike-react, Hono) the one you recommend?":\n- @brillout commented (https://github.com/vikejs/vike/discussions/3869#discussioncomment-20259474):\n@brillout-agent answer\n\nAnswer in the discussion, in the thread of the comment that called you, where its writer reads it: \`github comment 3869 --reply-to <that comment's address> --body "<text>"\`; a call in the discussion's own text, with no --reply-to.`
  expect(schedulerNews(started('/reply', found, { openagent: 'scheduler', row: 'reply', for: 'brillout' }))?.items).toEqual([
    { kind: 'words', login: 'brillout', did: 'commented', place: { label: 'discussion #3869', url: 'https://github.com/vikejs/vike/discussions/3869#discussioncomment-20259474' }, body: '@brillout-agent answer' },
  ])
})

test('a session started for a call on an issue: who called, the issue, the words', () => {
  const found = `${FOUND}\nYou are called on issue #695 (https://github.com/vikejs/vike/issues/695), "[HTML placeholders for asset injection] Improve DX, performance, and docs":\n- @brillout commented (https://github.com/vikejs/vike/issues/695#issuecomment-7546261300):\n@brillout-agent do it`
  expect(schedulerNews(started('/reply', found, { openagent: 'scheduler', row: 'reply', for: 'brillout' }))?.items).toEqual([
    { kind: 'words', login: 'brillout', did: 'commented', place: { label: 'issue #695', url: 'https://github.com/vikejs/vike/issues/695#issuecomment-7546261300' }, body: '@brillout-agent do it' },
  ])
})

test('a session started for a new issue: who opened it, its number and its title', () => {
  const found = `${FOUND}\nA new issue: #2636, "Root project page URL" (https://github.com/openagt/openagent/issues/2636), opened by @brillout, who can write to the project.`
  expect(schedulerNews(started('/reply', found, { openagent: 'scheduler', row: 'reply' }))?.items).toEqual([
    { kind: 'issue', login: 'brillout', place: { label: 'issue #2636', url: 'https://github.com/openagt/openagent/issues/2636' }, title: 'Root project page URL' },
  ])
})

test('a session started for a new issue its opener added to: the issue, then each comment with its words (#3084)', () => {
  const url = 'https://github.com/openagt/openagent/issues/3080'
  const found = `${FOUND}\nA new issue: #3080, "Disambiguate repos" (${url}), opened by @brillout, who can write to the project.\n- @brillout commented (${url}#issuecomment-1):\nAlso bug:\n\n<img src="x" />\n- @brillout commented (${url}#issuecomment-2):\nSeparate PRs pls`
  expect(schedulerNews(started('/reply', found, { openagent: 'scheduler', row: 'reply' }))?.items).toEqual([
    { kind: 'issue', login: 'brillout', place: { label: 'issue #3080', url }, title: 'Disambiguate repos' },
    { kind: 'words', login: 'brillout', did: 'commented', place: { label: 'issue #3080', url: `${url}#issuecomment-1` }, body: 'Also bug:\n\n<img src="x" />' },
    { kind: 'words', login: 'brillout', did: 'commented', place: { label: 'issue #3080', url: `${url}#issuecomment-2` }, body: 'Separate PRs pls' },
  ])
})

test("update-tickets' check: an issue that changed, a pull request that merged, who merged it, and the tickets it closes by their titles", () => {
  const found = [
    FOUND,
    'An issue changed: #2637, "Frontend deploy sync" (https://github.com/o/r/issues/2637).',
    'A pull request merged: #2650, "An open page stays put" (https://github.com/o/r/pull/2650), merged by @suleimansh.',
    '- It closes the ticket "Frontend deploy sync" (tickets/2026-12-09_frontend-deploy-sync.md).',
    'A pull request merged: #2652, "By a bot" (https://github.com/o/r/pull/2652).',
    '- It closes the ticket "2026-12-01_gone.md" (tickets/2026-12-01_gone.md).',
  ].join('\n')
  expect(schedulerNews(driver({ type: 'start', prompt: '/update-tickets', found, by: { openagent: 'scheduler', row: 'update-tickets' } }))?.items).toEqual([
    { kind: 'changed', place: { label: 'issue #2637', url: 'https://github.com/o/r/issues/2637' }, title: 'Frontend deploy sync' },
    { kind: 'merged', login: 'suleimansh', place: { label: 'PR #2650', url: 'https://github.com/o/r/pull/2650' }, title: 'An open page stays put', tickets: ['Frontend deploy sync'] },
    { kind: 'merged', place: { label: 'PR #2652', url: 'https://github.com/o/r/pull/2652' }, title: 'By a bot', tickets: ['2026-12-01_gone.md'] },
  ])
})

test('what a check printed, as it was printed, for the page to show when it reads as no item: after the opening, a resumed session\'s after its command; none for a session started by its command alone', () => {
  const by = { openagent: 'scheduler' as const, row: 'update-tickets' }
  expect(schedulerPrinted(driver({ type: 'start', prompt: '/update-tickets', found: `${FOUND}\nNothing was imported yet: this is the first import.`, by }))).toBe('Nothing was imported yet: this is the first import.')
  expect(schedulerPrinted(driver({ type: 'start', prompt: `/work-queue\n\n${RESUMED}\n["one entry"]`, by: scheduler }))).toBe('["one entry"]')
  expect(schedulerPrinted(driver({ type: 'steered', text: 'Something new', by: { openagent: 'scheduler', row: 'mine' } }))).toBe('Something new')
  expect(schedulerPrinted(driver({ type: 'start', prompt: '/update-tickets', by }))).toBeUndefined()
  expect(schedulerPrinted(driver({ type: 'start', prompt: 'go on' }))).toBeUndefined()
})

test("work-queue's check: the first of the queue's entries, the one the session works, and how many wait after it; no list is no entry", () => {
  const by = { openagent: 'scheduler' as const, row: 'work-queue' }
  const of = (printed: string, prompt = '/work-queue') => schedulerNews(driver({ type: 'start', prompt, found: `${FOUND}\n${printed}`, by }))?.items
  expect(of('[\n  "Create tickets/2026-08-01_login-page.plan.md"\n]')).toEqual([{ kind: 'queued', entry: 'Create tickets/2026-08-01_login-page.plan.md', more: 0 }])
  expect(of('[\n  "[Login \\"page\\"](tickets/a.md)",\n  "b",\n  "c"\n]')).toEqual([{ kind: 'queued', entry: '[Login "page"](tickets/a.md)', more: 2 }])
  // A long list the scheduler cut after a whole line: how many wait is not known.
  expect(of('[\n  "a",\n  "b",\n(cut: the check printed 9000 characters, these are the first 12; it asked what is new since 2026-12-20T10:00:00Z)')).toEqual([{ kind: 'queued', entry: 'a', more: 1, cut: true }])
  expect(of('two entries')).toBeUndefined()
  expect(of('[]')).toBeUndefined()
})

test("another automation's check that prints a list of texts: what the list is, by its row, then every entry; a list cut short says so", () => {
  const of = (printed: string, row: string) => schedulerNews(driver({ type: 'start', prompt: `/${row}`, found: `${FOUND}\n${printed}`, by: { openagent: 'scheduler', row } }))?.items
  expect(of('[\n  "tickets/2026-12-20_safe-repo-list-emojis.md"\n]', 'plan-tickets')).toEqual([{ kind: 'listed', what: 'Tickets that need a plan', entries: ['tickets/2026-12-20_safe-repo-list-emojis.md'] }])
  expect(of('["tickets/a.md", "tickets/b.md"]', 'triage quick')).toEqual([{ kind: 'listed', what: 'Quick wins and settled work to queue', entries: ['tickets/a.md', 'tickets/b.md'] }])
  expect(of('["tickets/a.md"]', 'triage consensual')).toEqual([{ kind: 'listed', what: 'Consensual work to queue', entries: ['tickets/a.md'] }])
  expect(of('["one", " "]', 'mine')).toEqual([{ kind: 'listed', what: 'Listed by its check', entries: ['one'] }])
  expect(of('[\n  "tickets/a.md",\n  "tickets/b.md",\n(cut: the check printed 9000 characters, these are the first 30; it asked what is new since 2026-12-20T10:00:00Z)', 'plan-tickets')).toEqual([{ kind: 'listed', what: 'Tickets that need a plan', entries: ['tickets/a.md', 'tickets/b.md'], cut: true }])
  // No list of texts reads as the news it says, else as it was sent.
  expect(of('[{"file":"a.md"}]', 'plan-tickets')).toBeUndefined()
  expect(of('[]', 'plan-tickets')).toBeUndefined()
})
