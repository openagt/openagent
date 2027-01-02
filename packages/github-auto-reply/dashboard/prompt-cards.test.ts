import type { SessionEvent } from '@openagt/sessions'
import { expect, test } from 'vitest'
import { GitHubMark } from '@openagt/ui/module'
import type { UiPromptCard } from '@openagt/sessions/parts'
import { replyCards } from './prompt-cards.js'

// The scheduler's texts as sessions' logs have them, after the scheduler's opening sentence, which the dashboard removes
// before the module shows the output as cards (`chat.promptCards`), as `news` does here.
const PR = 'https://github.com/openagt/openagent/pull/2589'
const FOUND = 'The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.'
const RESUMED = 'The scheduler continues this session with this command because its check said what is below for it. It says why the session continues; what the work is, the command says.'
const scheduler = { openagent: 'scheduler' as const, automation: 'reply', for: 'suleimansh' }
const driver = (event: Extract<SessionEvent, { kind: 'driver' }>['event']): SessionEvent => ({ kind: 'driver', event })
const OPENING = /^The scheduler (?:starts|continues) this .*$/m
/** reply's output `text` as cards. */
const cards = (text: string) => replyCards({ automation: 'reply', text })?.cards
/** A card of someone's: their picture, what they did, where (a line comment's whole path its hint), and the card's words. */
const by = (login: string, did: string, label: string, url: string, body: string, path?: string): UiPromptCard => ({ image: `https://github.com/${login}.png?size=32`, heading: `@${login} ${did}`, place: { label, url, ...(path !== undefined ? { hint: path } : {}) }, body })
const CUT = /\n\(cut: the check printed .*\)$/

/** What the scheduler's message `e` brought, as the dashboard has the module read it. */
function news(e: SessionEvent): { items: UiPromptCard[] } | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered')) return undefined
  const sent = e.event.type === 'steered' ? e.event.text : (e.event.found ?? e.event.prompt)
  const opening = OPENING.exec(sent)
  const printed = opening ? sent.slice(opening.index + opening[0].length) : sent
  const items = cards(printed.replace(CUT, ''))
  return items !== undefined ? { items } : undefined
}

test('a new session: what its check found, a comment with its words, none of what the modules hand the agent after it', () => {
  const found = `${FOUND}\nYou are called on issue #2598 (https://github.com/openagt/openagent/issues/2598), "Make \`500k\` a dropdown":\n- @suleimansh commented (https://github.com/openagt/openagent/issues/2598#issuecomment-1):\n@suleimansh-agent can it change mid-session?\n\nOnly answer, no PR.`
  const e = driver({ type: 'start', prompt: '/reply', attached: `${found}\n\nOpenAgent brings you new comments on your pull requests.`, found, added: 'When you finish, commit.', by: scheduler })
  expect(news(e)).toEqual({
    items: [by('suleimansh', 'commented', 'issue #2598', 'https://github.com/openagt/openagent/issues/2598#issuecomment-1', '@suleimansh-agent can it change mid-session?\n\nOnly answer, no PR.')],
  })
})

test('a new session for a call in a discussion: the reply that called, without how the agent answers there; a reminder of a discussion comment (#2631)', () => {
  const url = 'https://github.com/vikejs/vike/discussions/3869'
  const found = `${FOUND}\nYou are called on discussion #3869 (${url}), "Benchmark review":\n- @brillout commented (${url}#discussioncomment-20259474):\n@brillout-agent answer\n\nAnswer in the discussion, in the thread of the comment that called you, where its writer reads it: \`github comment 3869 --reply-to <that comment's address> --body "<text>"\`; a call in the discussion's own text, with no --reply-to.`
  expect(news(driver({ type: 'start', prompt: '/reply', attached: found, found, by: scheduler }))).toEqual({
    items: [by('brillout', 'commented', 'discussion #3869', `${url}#discussioncomment-20259474`, '@brillout-agent answer')],
  })
  expect(replyCards({ automation: 'reply', text: `On GitHub, you were handed these and have not cleared them:\n- @brillout on #3869: @brillout-agent answer (${url}#discussioncomment-20259474)` })).toEqual({ cards: [], did: 'reminded about a comment not answered yet' })
})

test("a caller's words that do not call the agent: without what the agent is told of such words", () => {
  const url = 'https://github.com/openagt/openagent/issues/2690'
  expect(cards(`On issue #2690 (${url}), since your last turn began:\n- @suleimansh commented (${url}#issuecomment-1):\nLooks right to me.\n\nThe words above that do not call you may be people talking to each other, or to themselves: whether to answer them is your call. One that agrees to your plan ("ok") or settles a choice of yours is for you: put 🚀 on it (\`github-auto-reply working <its address>\`) and act on it, also when you have no reply to write. Leave one that is not for you, or that changes nothing in what you do and needs no answer, with no reply: \`github-auto-reply left <its address>\`, which puts ❤️ on it and clears it; when none is for you, leave them so and end your turn.`)).toEqual([
    by('suleimansh', 'commented', 'issue #2690', `${url}#issuecomment-1`, 'Looks right to me.'),
  ])
})

test("an ended session woken: red checks and a conflict, GitHub's, one item of a line each, a check linked when GitHub gave a link", () => {
  const e = driver({ type: 'start', prompt: `/reply\n\n${RESUMED}\nOn your pull request #2589 (${PR}), since your last turn began:\n- The check "build" failed (https://ci.example/1).\n- The check "lint" failed (no link).\n- The checks "a" (https://ci.example/a) and "b" (no link) failed.\n- It conflicts with main, which moved since.`, by: scheduler })
  expect(news(e)?.items).toEqual([
    {
      icon: GitHubMark,
      heading: 'GitHub',
      place: { label: 'PR #2589', url: PR },
      lines: [
        { mark: 'danger', text: 'The check [build](https://ci.example/1) failed.' },
        { mark: 'danger', text: 'The check "lint" failed.' },
        { mark: 'danger', text: 'The checks [a](https://ci.example/a) and "b" failed.' },
        { mark: 'warning', text: 'It conflicts with main, which has new commits.' },
      ],
    },
  ])
})

test("an ended session woken by its pull request's merge: who merged it, on GitHub's card, without what the agent is told to do now", () => {
  const text = `On your pull request #2589 (${PR}), merged, since your last turn began:\n- @brillout merged it.\n\nYour pull request is merged: do now what you said you would do after that, or what waited for it, on a new branch and in a new pull request. With nothing left to do, end your turn, and post no comment.`
  expect(cards(text)).toEqual([{ icon: GitHubMark, heading: 'GitHub', place: { label: 'PR #2589', url: PR }, lines: [{ text: '@brillout merged it.' }] }])
  expect(cards(text.replace('@brillout merged it.', 'It was merged.'))?.[0]?.lines).toEqual([{ text: 'It was merged.' }])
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
  expect(news(driver({ type: 'steered', text, by: { openagent: 'scheduler' } }))).toEqual({
    items: [
      by('brillout', 'commented on', 'renderPageClient.ts:100', `${PR}#discussion_r1`, 'Why this?', 'packages/vike/src/renderPageClient.ts'),
      by('brillout', 'requested changes', 'PR #2618', `${PR}#pullrequestreview-2`, 'See the line comments.'),
      by('brillout', 'pushed to', 'PR #2618', PR, `[79c8958](${PR}/commits/79c8958) comment`),
    ],
  })
})

test('the words an ended session was handed and did not clear, said again: owed, not news, no card, how many said, their words, one line or more, not kept (#2719)', () => {
  const text = [
    'On GitHub, you were handed these and have not cleared them:',
    '- @rom on #7: Fix it,\nplease. (https://github.com/o/r/pull/7#issuecomment-3)',
    '- @rom on #7, src/a.ts line 3: typo (https://github.com/o/r/pull/7#discussion_r4)',
    '- @rom requested changes on #7: No. (https://github.com/o/r/pull/7#pullrequestreview-5)',
    '- @rom opened #8: @rom-agent do it (https://github.com/o/r/issues/8)',
  ].join('\n')
  expect(replyCards({ automation: 'reply', text })).toEqual({ cards: [], did: 'reminded about 4 comments not answered yet' })
})

test('a reminder after news in one message: the news alone, the owed words no card', () => {
  const url = 'https://github.com/o/r/issues/7'
  const text = `On issue #7 (${url}), since your last turn began:\n- @rom commented (${url}#issuecomment-1):\nAnd this?\n\nOn GitHub, you were handed these and have not cleared them:\n- @rom on #7: First. (${url}#issuecomment-0)`
  expect(replyCards({ automation: 'reply', text })).toEqual({ cards: [by('rom', 'commented', 'issue #7', `${url}#issuecomment-1`, 'And this?')] })
})

test("a new issue, as the reply check starts a session for it: who opened it, its number and its title, the issue's address the link", () => {
  expect(cards('A new discussion: #7, "Which database?" (https://github.com/o/r/discussions/7), opened by @rom, who can write to the project.')).toEqual([
    { image: 'https://github.com/rom.png?size=32', heading: '@rom opened', place: { label: 'discussion #7', url: 'https://github.com/o/r/discussions/7' }, body: 'Which database?' },
  ])
  expect(cards('A new issue: #2610, "Automations: the two "/triage" rows" (https://github.com/o/r/issues/2610), opened by @suleimansh, who can write to the project.')).toEqual([
    by('suleimansh', 'opened', 'issue #2610', 'https://github.com/o/r/issues/2610', 'Automations: the two "/triage" rows'),
  ])
})

// The three sessions the scheduler started on 2026-12-09 that showed no bubble (their drivers did not record what the
// check found): their first messages as their logs have them, with `found` as the drivers now record it.
const BRINGS = 'OpenAgent brings you new comments on your pull requests, and what whoever called you on an issue or a pull request writes there next, as messages, as they come: do not look for new ones on GitHub yourself. Once you have answered one, where it was written, or done what it asks, clear it: `github-auto-reply owed done <its address>`.'
const started = (prompt: string, found: string, by: { openagent: 'scheduler'; automation: string; for?: string }) => driver({ type: 'start', prompt, attached: `${found}\n\n${BRINGS}`, found, by })

test('a session started for a call in a discussion: who called, the discussion, the words; not what the agent is told of where to answer', () => {
  const found = `${FOUND}\nYou are called on discussion #3869 (https://github.com/vikejs/vike/discussions/3869), "Benchmark review: is this Vike setup (vike-react, Hono) the one you recommend?":\n- @brillout commented (https://github.com/vikejs/vike/discussions/3869#discussioncomment-20259474):\n@brillout-agent answer\n\nAnswer in the discussion, in the thread of the comment that called you, where its writer reads it: \`github comment 3869 --reply-to <that comment's address> --body "<text>"\`; a call in the discussion's own text, with no --reply-to.`
  expect(news(started('/reply', found, { openagent: 'scheduler', automation: 'reply', for: 'brillout' }))?.items).toEqual([
    by('brillout', 'commented', 'discussion #3869', 'https://github.com/vikejs/vike/discussions/3869#discussioncomment-20259474', '@brillout-agent answer'),
  ])
})

test('a session started for a call on an issue: who called, the issue, the words', () => {
  const found = `${FOUND}\nYou are called on issue #695 (https://github.com/vikejs/vike/issues/695), "[HTML placeholders for asset injection] Improve DX, performance, and docs":\n- @brillout commented (https://github.com/vikejs/vike/issues/695#issuecomment-7546261300):\n@brillout-agent do it`
  expect(news(started('/reply', found, { openagent: 'scheduler', automation: 'reply', for: 'brillout' }))?.items).toEqual([
    by('brillout', 'commented', 'issue #695', 'https://github.com/vikejs/vike/issues/695#issuecomment-7546261300', '@brillout-agent do it'),
  ])
})

test('a session started for a new issue: who opened it, its number and its title', () => {
  const found = `${FOUND}\nA new issue: #2636, "Root project page URL" (https://github.com/openagt/openagent/issues/2636), opened by @brillout, who can write to the project.`
  expect(news(started('/reply', found, { openagent: 'scheduler', automation: 'reply' }))?.items).toEqual([
    by('brillout', 'opened', 'issue #2636', 'https://github.com/openagt/openagent/issues/2636', 'Root project page URL'),
  ])
})

test('a session started for a new issue its opener added to: the issue, then each comment with its words (#3084)', () => {
  const url = 'https://github.com/openagt/openagent/issues/3080'
  const found = `${FOUND}\nA new issue: #3080, "Disambiguate repos" (${url}), opened by @brillout, who can write to the project.\n- @brillout commented (${url}#issuecomment-1):\nAlso bug:\n\n<img src="x" />\n- @brillout commented (${url}#issuecomment-2):\nSeparate PRs pls`
  expect(news(started('/reply', found, { openagent: 'scheduler', automation: 'reply' }))?.items).toEqual([
    by('brillout', 'opened', 'issue #3080', url, 'Disambiguate repos'),
    by('brillout', 'commented', 'issue #3080', `${url}#issuecomment-1`, 'Also bug:\n\n<img src="x" />'),
    by('brillout', 'commented', 'issue #3080', `${url}#issuecomment-2`, 'Separate PRs pls'),
  ])
})

test("a prompt of another automation, or of none, is not reply's: no card", () => {
  const text = 'On issue #7 (https://github.com/o/r/issues/7), since your last turn began:\n- @rom commented (https://github.com/o/r/issues/7#issuecomment-1):\nAnd this?'
  expect(replyCards({ text, automation: 'reply' })?.cards).toHaveLength(1)
  expect(replyCards({ text, automation: 'update-tickets' })).toBeUndefined()
  expect(replyCards({ text })).toBeUndefined()
})
