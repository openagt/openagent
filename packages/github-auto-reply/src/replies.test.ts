import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { fakePlugins } from '@openagt/plugins/testing'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeSession, type SessionCard } from '@openagt/sessions'
import { nodeGitRunner } from '@openagt/git'
import type { GhRunner } from '@openagt/github'
import { ADDRESSED_TO_OTHERS, EDITED_TEXT, baseGreenLine, MAYBE_NOT_FOR_YOU, OPEN_SLACK, OTHER_AGENTS_NOTES, REVIEW_LINE, WHOLE_READ_EVERY_MS, answeredBy, answersFor, discussionArgs, discussionLine, editableForkLine, eyesArgs, lastDiscussionArgs, MERGED_LINE, named, outsiderLine, type Answer, type Given, type Told, forgetLooks, listReplies as listRepliesOf, parseThreads, repliesArgs, sessionOfComment, seenArgs, takenElsewhere } from './replies.js'
import { clear, owe, owedPath, readOwed, updateOwed } from './owed.js'
import type { Boxes, FollowUp } from './auto-reply.js'

// What came on the project's open issues and pull requests for this computer's agents: which run a
// thread is, what of GitHub's answer counts, the threads a new session is started for, and the one read.

const ENDED = '2026-10-19T10:00:00.250Z'
const BEFORE = '2026-10-19T09:00:00Z'
const AFTER = '2026-10-19T11:00:00Z'
/** When the automation was switched on: what came before starts no session. */
const SINCE = '2026-10-19T10:30:00Z'

/** A session's record on branch `b<n>`, the branch of pull request n in {@link pr}; none with no number. */
function card(id: string, branch: number | undefined, over: Partial<SessionCard> = {}, host = 'this-box'): SessionCard {
  return { id, startedAt: '2026-10-19T08:00:00.000Z', endedAt: ENDED, status: 'done', ...(branch !== undefined ? { branch: `b${branch}` } : {}), caller: { host, runner: { host } }, ...over }
}

/** A session's record started for the thread at `url`, as the runner writes it beside the host. */
const forThread = (id: string, url: string, over: Partial<SessionCard> = {}, host = 'this-box'): SessionCard => card(id, undefined, { branch: `agent-${id}`, caller: { host, for: url, runner: { host, for: url } }, ...over }, host)

/** A pull request as GitHub answers it, with nothing on it unless said. */
function pr(number: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: `PR_${number}`, number, title: `Request ${number}`, url: `https://github.com/o/r/pull/${number}`, author: { login: 'dani' }, authorAssociation: 'COLLABORATOR', body: 'A change.', createdAt: BEFORE, headRefName: `b${number}`, isCrossRepository: false, mergeable: 'MERGEABLE', baseRef: { name: 'main', target: { committedDate: BEFORE } }, comments: { nodes: [] }, reviews: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: null } }] }, ...over }
}

/** An issue as GitHub answers it, with nothing on it unless said. */
function issue(number: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: `I_${number}`, number, title: `Issue ${number}`, url: `https://github.com/o/r/issues/${number}`, author: { login: 'rom' }, authorAssociation: 'OWNER', body: 'Something.', createdAt: BEFORE, comments: { nodes: [] }, ...over }
}

/** GitHub's answer to the one read: the open pull requests and issues, the ones closed last, and the discussions changed last. */
const answer = (prs: Record<string, unknown>[], issues: Record<string, unknown>[] = [], closed: { prs?: Record<string, unknown>[]; issues?: Record<string, unknown>[] } = {}, discussions: Record<string, unknown>[] = []): unknown => ({
  data: { repository: { url: 'https://github.com/o/r', issues: { nodes: issues }, pullRequests: { nodes: prs }, closedIssues: { nodes: closed.issues ?? [] }, closedPullRequests: { nodes: closed.prs ?? [] }, discussions: { nodes: discussions } } },
})

const comment = (login: string, body: string, createdAt: string, association = 'OWNER', id = `C-${login}`) => ({ id, author: { login }, authorAssociation: association, body, createdAt, url: `https://github.com/o/r/pull/1#c-${login}` })

const RED_CHECK = { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', completedAt: AFTER, detailsUrl: 'u-test' }] } } } }] } }

/** A look at a GitHub whose lists of what changed since the last one have nothing the read has not (`inbox.test.ts` has those that do). */
const listReplies: typeof listRepliesOf = (repo, plugins, deps) => {
  const gh = deps?.gh
  return listRepliesOf(repo, plugins, { ...deps, ...(gh !== undefined ? { gh: async (args, cwd, env) => (args[1]?.includes('&since=') || args[1]?.includes('?sort=updated&direction=asc') ? '[]' : gh(args, cwd, env)) } : {}) })
}

/** The session each answer continues, or what a new session is for. */
const who = (answers: { session?: string; for?: string }[]): string[] => answers.map(a => a.session ?? `new: ${a.for}`)

/** The words a session is given by an answer, by GitHub's ids: what reached it, 👀 or not. */
const reached = (a: Answer): string[] => (a.keys ?? []).map(key => key.split('@')[0]!)

/** The answers as they are told, without what the look keeps of them (what each gives its session, and from when, and the comments it will owe). */
const told = (answers: Answer[]) => answers.map(({ keys: _keys, since: _since, owed: _owed, ...a }) => a)

test("a pull request is the session's that last worked on its branch, when that session is this computer's and has ended; one a session still works on, on any computer, is left to it", () => {
  const threads = parseThreads(answer([1, 2, 3].map(n => pr(n, { comments: { nodes: [comment('rom', '/agent Why?', AFTER)] } }))))
  const cards = [
    card('r1', 1),
    // A later session on the same branch, a follow-up: it is the one told.
    card('r1b', 1, { endedAt: '2026-10-19T10:30:00.000Z' }),
    card('r2', 2, {}, 'other-box'),
    card('r3', 3),
    (({ endedAt: _endedAt, ...going }) => ({ ...going, status: 'running' as const }))(card('r3b', 3, {}, 'other-box')),
    card('r4', undefined),
  ]
  assert.deepEqual(who(answersFor(threads, cards, 'this-box')), ['r1b'])
})

test("a pull request is the session's whose branch it is: one the session's record never learned, opened by its agent with no git host behind the session, is answered; a fork's of the same branch name is not", () => {
  const threads = parseThreads(
    answer([
      pr(8, { headRefName: 'agent-footer', isCrossRepository: true, headRepository: { nameWithOwner: 'dani/r' }, comments: { nodes: [comment('rom', '/agent From a fork.', AFTER)] } }),
      pr(7, { headRefName: 'agent-footer', comments: { nodes: [comment('rom', '/agent Make it bold.', AFTER)] } }),
    ]),
  )
  assert.deepEqual(
    answersFor(threads, [card('r7', undefined, { branch: 'agent-footer' })], 'this-box').map(a => a.text),
    ['On your pull request #7 (https://github.com/o/r/pull/7), since your last turn began:\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent Make it bold.'],
  )
})

test("a pull request from the fork this computer pushes to is the session's whose branch it is, its red check too; another fork's of the same branch name is not", () => {
  const prs = [
    pr(8, { headRefName: 'agent-footer', isCrossRepository: true, headRepository: { nameWithOwner: 'dani/r' }, comments: { nodes: [comment('rom', '/agent From a fork.', AFTER)] } }),
    pr(9, { headRefName: 'agent-footer', isCrossRepository: true, headRepository: { nameWithOwner: 'Agent/R' }, ...RED_CHECK }),
  ]
  const cards = [card('r9', undefined, { branch: 'agent-footer' })]
  assert.deepEqual(
    answersFor(parseThreads(answer(prs), { fork: 'agent/r' }), cards, 'this-box').map(a => a.text),
    ['On your pull request #9 (https://github.com/o/r/pull/9), since your last turn began:\n- The check "test" failed (u-test).'],
  )
  assert.deepEqual(answersFor(parseThreads(answer(prs)), cards, 'this-box'), [], 'no fork pushed to: both are another fork')
})

test("what counts on a pull request: its text, a maintainer's comment, review and line comment that call the agent with /agent, when written or edited, and apart the maintainer's other words; a red check, a conflict; not someone else's, not an agent's, not a green check", () => {
  const [read] = parseThreads(
    answer([
      pr(1, {
        body: '/agent Have a look.',
        mergeable: 'CONFLICTING',
        baseRef: { name: 'main', target: { committedDate: AFTER } },
        comments: {
          nodes: [
            comment('rom', '/agent Why this name?', AFTER),
            comment('rom', 'Nice name, though.', AFTER),
            comment('rom', 'See src/agent and the /agents folder, or foo/agent.', AFTER),
            comment('rom', 'Ask `/agent`, it knows.', AFTER),
            comment('passer-by', '/agent Nice!', AFTER, 'NONE'),
            comment('rom', '🤖 *automated*\n/agent Renamed it.', AFTER),
            comment('rom', '<logo> sonnet-5-5\n\n/agent Renamed it.\n\n<!-- openagent -->', AFTER),
            { ...comment('rom', '/agent Edited in.', BEFORE), lastEditedAt: '2026-10-19T12:00:00Z' },
          ],
        },
        reviews: {
          nodes: [
            { author: { login: 'rom' }, authorAssociation: 'MEMBER', body: '/agent the loop is wrong', state: 'CHANGES_REQUESTED', submittedAt: AFTER, url: 'u-r1', comments: { nodes: [{ ...comment('rom', '/agent Off by one.', AFTER, 'MEMBER'), path: 'src/a.ts', line: 12 }, { ...comment('rom', 'Nit.', AFTER, 'MEMBER'), path: 'src/a.ts', line: 14 }] } },
            { author: { login: 'rom' }, authorAssociation: 'MEMBER', body: '', state: 'CHANGES_REQUESTED', submittedAt: AFTER, url: 'u-r2', comments: { nodes: [] } },
            { author: { login: 'dani' }, authorAssociation: 'COLLABORATOR', body: 'Looks fine, one question.', state: 'COMMENTED', submittedAt: AFTER, url: 'u-r3', comments: { nodes: [] } },
            { author: { login: 'dani' }, authorAssociation: 'COLLABORATOR', body: 'Looks fine. /agent, one question.', state: 'COMMENTED', submittedAt: AFTER, url: 'u-r4', comments: { nodes: [] } },
          ],
        },
        commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', completedAt: AFTER, detailsUrl: 'u-test' }, { __typename: 'CheckRun', name: 'lint', conclusion: 'SUCCESS', completedAt: AFTER, detailsUrl: 'u-lint' }, { __typename: 'StatusContext', context: 'ci/old', state: 'ERROR', createdAt: AFTER, targetUrl: 'u-old' }] } } } }] },
      }),
    ]),
  )
  assert.deepEqual(
    read!.calls.map(c => [c.at, c.line]),
    [
      [BEFORE, '@dani opened it (https://github.com/o/r/pull/1):\n/agent Have a look.'],
      [AFTER, '@rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent Why this name?'],
      ['2026-10-19T12:00:00Z', '@rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent Edited in.'],
      [AFTER, '@rom requested changes (u-r1):\n/agent the loop is wrong'],
      [AFTER, '@rom on src/a.ts line 12 (https://github.com/o/r/pull/1#c-rom):\n/agent Off by one.'],
      [AFTER, '@dani reviewed (u-r4):\nLooks fine. /agent, one question.'],
    ],
  )
  assert.deepEqual(
    read!.talk.map(c => c.line),
    [
      '@rom commented (https://github.com/o/r/pull/1#c-rom):\nNice name, though.',
      '@rom commented (https://github.com/o/r/pull/1#c-rom):\nSee src/agent and the /agents folder, or foo/agent.',
      '@rom commented (https://github.com/o/r/pull/1#c-rom):\nAsk `/agent`, it knows.',
      '@rom on src/a.ts line 14 (https://github.com/o/r/pull/1#c-rom):\nNit.',
      '@dani reviewed (u-r3):\nLooks fine, one question.',
    ],
    "a maintainer's words without a call, apart: none of a passer-by's, an agent's, or a review with no words",
  )
  assert.deepEqual(read!.broken.map(c => c.line), ['The check "test" failed (u-test).', 'The check "ci/old" failed (u-old).', 'It conflicts with main, which moved since.'])
  assert.deepEqual(parseThreads({ errors: [{ message: 'no' }] }), [])
})

test("a review counts once it is sent, its line comments too, as of then; an approval is said as one", () => {
  const review = (state: string, body: string, submittedAt: string | null, lines: string[] = []) => ({ id: `PRR_${state}`, author: { login: 'rom' }, authorAssociation: 'MEMBER', body, state, submittedAt, url: `u-${state}`, comments: { nodes: lines.map((text, i) => ({ ...comment('rom', text, BEFORE, 'MEMBER', `PRRC_${state}_${i}`), url: `u-line-${i}`, path: 'src/a.ts', line: i + 1 })) } })
  const [read] = parseThreads(answer([pr(1, { reviews: { nodes: [review('PENDING', 'Overall I', null, ['Delete this whole fi']), review('APPROVED', 'Nice. Rename the flag, then go.', AFTER, ['This one.'])] } })]))
  assert.deepEqual(read!.talk.map(c => [c.at, c.line, c.short]), [
    [AFTER, '@rom approved (u-APPROVED):\nNice. Rename the flag, then go.', '@rom approved #1: Nice. Rename the flag, then go.'],
    [AFTER, '@rom on src/a.ts line 1 (u-line-0):\nThis one.', '@rom on #1, src/a.ts line 1: This one.'],
  ])
})

test("a review that calls the agent on someone else's pull request brings it the line comments sent with it, drafted before the call: to a new session, and to the one it calls", () => {
  const review = { id: 'PRR_1', author: { login: 'rom' }, authorAssociation: 'MEMBER', body: '/agent fix what I wrote on the lines', state: 'CHANGES_REQUESTED', submittedAt: AFTER, url: 'u-r', comments: { nodes: [{ ...comment('rom', 'This leaks the handle.', '2026-10-19T10:40:00Z', 'MEMBER', 'PRRC_1'), url: 'u-1', path: 'a.ts', line: 3 }, { ...comment('rom', 'Off by one.', '2026-10-19T10:45:00Z', 'MEMBER', 'PRRC_2'), url: 'u-2', path: 'b.ts', line: 9 }] } }
  const threads = parseThreads(answer([pr(1, { headRefName: 'dani-1', reviews: { nodes: [review] } })]))
  const lines = ['@rom requested changes (u-r):\n/agent fix what I wrote on the lines', '@rom on a.ts line 3 (u-1):\nThis leaks the handle.', '@rom on b.ts line 9 (u-2):\nOff by one.']
  for (const cards of [[], [forThread('r1', 'https://github.com/o/r/pull/1')]]) {
    const [one, ...more] = answersFor(threads, cards, 'this-box', SINCE)
    assert.deepEqual(more, [])
    for (const line of lines) assert.ok(one!.text.includes(line), `${line}\nis not in\n${one!.text}`)
  }
})

test("words under a quote of an agent's are the person's, by GitHub's Quote reply or by mail; an agent that quotes a person is an agent still", () => {
  const said = (body: string) => {
    const [read] = parseThreads(answer([pr(1, { comments: { nodes: [comment('rom', body, AFTER)] } })]))
    return { talk: read!.talk.length, replies: read!.replies.length }
  }
  assert.deepEqual(said('> Fixes the menu.\n>\n> 🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nPlease also fix the footer.'), { talk: 1, replies: 0 })
  assert.deepEqual(said('Use option B.\n\nOn Mon, Oct 19, 2026 at 10:00 AM octo-agent wrote:\n\n> Which one?\n>\n> <!-- openagent -->'), { talk: 1, replies: 0 })
  assert.deepEqual(said('🤖 *automated*\n\n> Which one?\n\nOption B.'), { talk: 0, replies: 1 })
  assert.deepEqual(said('> Which one?\n\nOption B.\n\n<!-- openagent -->'), { talk: 0, replies: 1 })
})

test('a session GitHub cancelled for a newer one of its workflow on the same commit wakes nobody; one cancelled with no newer one does; a red check is seen among a hundred', () => {
  const job = (conclusion: string, runNumber: number, workflow = 'W_ci', name = 'test') => ({ __typename: 'CheckRun', name, conclusion, completedAt: AFTER, detailsUrl: `u-${runNumber}`, checkSuite: { id: `CS_${workflow}_${runNumber}`, status: 'COMPLETED', workflowRun: { runNumber, workflow: { id: workflow } } } })
  // As many as the read asks for.
  const asked = Number(/contexts\(first: (\d+)\)/.exec(repliesArgs().join(' '))![1])
  const look = (contexts: unknown[]) => answersFor(parseThreads(answer([pr(1, { commits: { nodes: [{ commit: { oid: 'c1', statusCheckRollup: { contexts: { nodes: contexts.slice(0, asked) } } } }] } })])), [card('r1', 1)], 'this-box').map(a => a.text.split('\n').slice(1))
  assert.deepEqual(look([job('CANCELLED', 41), job('SUCCESS', 42)]), [])
  assert.deepEqual(look([job('CANCELLED', 41), job('SUCCESS', 7, 'W_docs')]), [['- The check "test" failed (u-41).']])
  assert.deepEqual(look([job('FAILURE', 41), job('SUCCESS', 42)]), [['- The check "test" failed (u-41).']], 'red, not cancelled: as before')
  assert.deepEqual(look(Array.from({ length: 70 }, (_, i) => job(i === 60 ? 'FAILURE' : 'SUCCESS', i, `W_${i}`, `test ${i}`))), [['- The check "test 60" failed (u-60).']])
})

test("a conflict or a red check already there when the session ended wakes it once, however often the base branch moves after; a new commit's conflict is new (#2885)", () => {
  // The session worked from 08:00 to 10:00; main moved at 09:00, while it worked, and the pull request it opened conflicted from the start.
  const conflicting = (moved: string, head = 'c1') => pr(1, { mergeable: 'CONFLICTING', baseRef: { name: 'main', target: { committedDate: moved } }, commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', completedAt: BEFORE, detailsUrl: 'u-test' }] } } } }] } })
  const look = (moved: string, given: Given[] = [], head?: string) => answersFor(parseThreads(answer([conflicting(moved, head)])), [card('r1', 1)], 'this-box', undefined, given)
  const [first, ...more] = look(BEFORE)
  assert.deepEqual(more, [])
  assert.equal(first!.text, ['On your pull request #1 (https://github.com/o/r/pull/1), since your last turn began:', '- The check "test" failed (u-test).', '- It conflicts with main, which moved since.'].join('\n'))
  const given: Given[] = [{ session: 'r1', since: ENDED, keys: first!.keys! }]
  assert.deepEqual(look(BEFORE, given), [], 'given once, never again')
  assert.deepEqual(look(AFTER, given), [], 'main moving again is the same conflict')
  assert.deepEqual(look(AFTER, given, 'c2').map(a => a.text.split('\n').slice(1)), [['- It conflicts with main, which moved since.']], "the conflict of the pull request's next commit is new")
  // Not the session's own pull request: its red checks and conflict are not its to fix.
  assert.deepEqual(answersFor(parseThreads(answer([conflicting(BEFORE)])), [forThread('r2', 'https://github.com/o/r/pull/1')], 'this-box'), [])
})

test("the base branch passing its checks after it moved since the pull request's failed wakes its session once, so it merges it in (#2849)", () => {
  const RED_AT = '2026-10-19T10:30:00Z'
  const red = (moved: string, state: string | null) =>
    pr(1, { baseRef: { name: 'main', target: { committedDate: moved, statusCheckRollup: state === null ? null : { state } } }, commits: { nodes: [{ commit: { oid: 'c1', statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', completedAt: RED_AT, detailsUrl: 'u-test' }] } } } }] } })
  const look = (moved: string, state: string | null, given: Given[] = []) => answersFor(parseThreads(answer([red(moved, state)])), [card('r1', 1)], 'this-box', undefined, given)
  // It was handed the red check as it failed, and said main was red too.
  const [handed] = look(BEFORE, 'FAILURE')
  assert.deepEqual(handed!.text.split('\n').slice(1), ['- The check "test" failed (u-test).'])
  const given: Given[] = [{ session: 'r1', since: ENDED, keys: handed!.keys! }]
  assert.deepEqual(look(BEFORE, 'SUCCESS', given), [], 'main has not moved since the check failed')
  assert.deepEqual(look(AFTER, 'FAILURE', given), [], 'main moved, still red')
  assert.deepEqual(look(AFTER, 'PENDING', given), [], "main moved, its checks not done")
  assert.deepEqual(look(AFTER, null, given), [], 'main moved, with no checks')
  const [green, ...more] = look(AFTER, 'SUCCESS', given)
  assert.deepEqual(more, [])
  assert.deepEqual(green!.text.split('\n').slice(1), [`- ${baseGreenLine('main')}`])
  const again: Given[] = [{ session: 'r1', since: ENDED, keys: [...given[0]!.keys, ...green!.keys!] }]
  assert.deepEqual(look('2026-10-19T12:00:00Z', 'SUCCESS', again), [], 'once for those red checks, however often main moves after')
})

test('a failed run of a workflow wakes its pull request\'s session once, when the run ended, with all its red jobs; a status on its own (#2590)', () => {
  const job = (name: string, conclusion: string | null, completedAt: string | null, suite = 'CS_ci', status = 'IN_PROGRESS') => ({ __typename: 'CheckRun', name, conclusion, completedAt, detailsUrl: `u-${name}`, checkSuite: { id: suite, status } })
  const look = (contexts: unknown[]) => answersFor(parseThreads(answer([pr(1, { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: contexts } } } }] } })])), [card('r1', 1)], 'this-box')
  // The tests job failed at 11:00; the summary job, which needs it, is not done: the run is not over.
  assert.deepEqual(look([job('agent packages tests', 'FAILURE', AFTER), job('other packages tests', null, null), job('lint', 'FAILURE', AFTER, 'CS_lint', 'COMPLETED')]).map(a => a.text.split('\n').slice(1)), [['- The check "lint" failed (u-lint).']], 'another workflow that ended, alone')
  const ended = (status = 'COMPLETED') => [job('agent packages tests', 'FAILURE', AFTER, 'CS_ci', status), job('other packages tests', 'SUCCESS', '2026-10-19T11:02:00Z', 'CS_ci', status), job('build', 'FAILURE', '2026-10-19T11:03:00Z', 'CS_ci', status)]
  const [one, ...more] = look([...ended(), { __typename: 'StatusContext', context: 'ci/old', state: 'ERROR', createdAt: AFTER, targetUrl: 'u-old' }])
  assert.deepEqual(one?.text.split('\n').slice(1), ['- The check "ci/old" failed (u-old).', '- The checks "agent packages tests" (u-agent packages tests) and "build" (u-build) failed.'], 'one item for the whole run, as of its last red job')
  assert.deepEqual(more, [])
  const given: Given[] = [{ session: 'r1', since: ENDED, keys: one!.keys! }]
  assert.deepEqual(answersFor(parseThreads(answer([pr(1, { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [...ended(), { __typename: 'StatusContext', context: 'ci/old', state: 'ERROR', createdAt: AFTER, targetUrl: 'u-old' }] } } } }] } })])), [card('r1', 1)], 'this-box', undefined, given), [], 'given once, never again')
})

test("what counts on an issue: its text and its maintainers' comments that call the agent, as on a pull request", () => {
  const [read] = parseThreads(answer([], [issue(5, { body: '/agent add a README', comments: { nodes: [comment('rom', '/agent in English.', AFTER), comment('rom', 'Thanks.', AFTER), comment('someone', '/agent please', AFTER, 'NONE')] } })]))
  assert.deepEqual(read, {
    kind: 'issue',
    number: 5,
    url: 'https://github.com/o/r/issues/5',
    title: 'Issue 5',
    calls: [
      { at: BEFORE, line: '@rom opened it (https://github.com/o/r/issues/5):\n/agent add a README', short: '@rom opened #5: /agent add a README', body: '/agent add a README', url: 'https://github.com/o/r/issues/5', seen: 'I_5', by: 'rom' },
      { at: AFTER, line: '@rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent in English.', short: '@rom on #5: /agent in English.', body: '/agent in English.', url: 'https://github.com/o/r/pull/1#c-rom', seen: 'C-rom', by: 'rom' },
    ],
    talk: [{ at: AFTER, line: '@rom commented (https://github.com/o/r/pull/1#c-rom):\nThanks.', short: '@rom on #5: Thanks.', body: 'Thanks.', url: 'https://github.com/o/r/pull/1#c-rom', seen: 'C-rom', by: 'rom' }],
    broken: [],
    pushed: [],
    replies: [],
  })
})

test("a maintainer who names one of OpenAgent's GitHub accounts calls the agent, as /agent does, and a session started for it works as that account; not inside an address or a team's name, nor another login (vikejs/vike#3832)", async () => {
  const words = [
    '@Brillout-Agent remove tests',
    'Thanks, @brillout-agent.',
    'Ask @brillout-agent-2 instead.',
    'Mail me at rom@brillout-agent.dev',
    'cc @vikejs/brillout-agent',
    'cc @brillout-agents',
    'Ask @brillout-agent_x',
  ]
  const [read] = parseThreads(answer([], [issue(5, { comments: { nodes: words.map((body, i) => comment('rom', body, AFTER, 'OWNER', `C-${i}`)) } })]), { agents: ['brillout-agent', 'nitedani-agent'] })
  assert.deepEqual(read!.calls.map(c => [c.body, c.named]), [
    ['@Brillout-Agent remove tests', 'brillout-agent'],
    ['Thanks, @brillout-agent.', 'brillout-agent'],
  ])
  assert.deepEqual(read!.talk.map(c => c.body), words.slice(2))
  assert.deepEqual(parseThreads(answer([], [issue(5, { body: '@brillout-agent remove tests' })]))[0]!.calls, [], 'no account of OpenAgent named')

  const dir = await mkdtemp(join(tmpdir(), 'replies-named-'))
  try {
    const gh: GhRunner = async args => (args[1] === 'graphql' && args[3]!.startsWith('query=mutation') ? '{}' : args[1] === 'graphql' ? JSON.stringify(answer([], [issue(5, { body: '@brillout-agent remove tests', createdAt: AFTER })])) : 'HTTP/2.0 200 OK\n\n[]')
    const asked: [string, string | undefined][] = []
    const calledAs = async (writer: string, named?: string): Promise<string | undefined> => (asked.push([writer, named]), named)
    assert.deepEqual(await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [], cache: join(dir, 'look.json'), since: SINCE, agents: () => ['brillout-agent'], people: async () => ['rom'], calledAs }), [
      { for: 'https://github.com/o/r/issues/5', gitAccount: 'brillout-agent', text: 'You are called on issue #5 (https://github.com/o/r/issues/5), "Issue 5":\n- @rom opened it (https://github.com/o/r/issues/5):\n@brillout-agent remove tests', by: 'rom', direct: true },
    ])
    assert.deepEqual(asked, [['rom', 'brillout-agent']])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a maintainer's @ of a person's own account calls nobody, even when this OpenAgent is signed in to GitHub as them: only an agent account calls the agent (#2665)", () => {
  const body = (login: string) => `E.g. it would be nice to know how.\n\n@${login} Optional, as you wish.`
  const read = (login: string) => parseThreads(answer([], [issue(2665, { body: body(login), createdAt: AFTER })]), { agents: ['suleimansh', 'suleimansh-agent'], people: ['SuleimanSh'] })[0]!
  assert.deepEqual(read('suleimansh').calls, [])
  assert.deepEqual(read('suleimansh-agent').calls.map(c => c.named), ['suleimansh-agent'])
})

test("a call inside code or a quote is no call, as GitHub makes no mention there: a code span, a fenced block, an HTML comment, a quoted line; one beside them is (#2671)", () => {
  const agents = ['brillout-agent', 'suleimansh-agent']
  const words = [
    'Why did `@brillout-agent` react?',
    'Run ``/agent `x` `` to call it.',
    '```\n@brillout-agent fix it\n```',
    '~~~~md\n/agent\n~~~\n@brillout-agent still code\n~~~~',
    '- a list\n  ```sh\n  /agent\n  ```',
    '<!-- @brillout-agent later -->Nothing yet.',
    '> @brillout-agent fix it\n\nAs they said.',
    '```\nnever closed @brillout-agent',
    '@suleimansh-agent Why did `@brillout-agent` react to this?',
    'Some `code`, then /agent go.',
    'A stray ` then @brillout-agent fix it',
    '```js ``` @brillout-agent fix it',
  ]
  const [read] = parseThreads(answer([], [issue(2671, { comments: { nodes: words.map((body, i) => comment('brillout', body, AFTER, 'MEMBER', `C-${i}`)) } })]), { agents })
  assert.deepEqual(read!.calls.map(c => [c.body, c.named]), [
    ['@suleimansh-agent Why did `@brillout-agent` react to this?', 'suleimansh-agent'],
    ['Some `code`, then /agent go.', undefined],
    ['A stray ` then @brillout-agent fix it', 'brillout-agent'],
    ['```js ``` @brillout-agent fix it', 'brillout-agent'],
  ])
  assert.deepEqual(read!.talk.map(c => c.body), words.slice(0, 8), 'each said as written')
  const body = 'It counts `@brillout-agent` anywhere in the text.'
  assert.deepEqual(parseThreads(answer([], [issue(2671, { body, createdAt: AFTER })]), { agents })[0]!.calls, [], "an issue's text that names the account in code calls nobody")
})

/** A session's record started for the thread at `url` as the GitHub account `login`. */
const forThreadAs = (id: string, url: string, login: string, over: Partial<SessionCard> = {}): SessionCard => forThread(id, url, { caller: { host: 'this-box', for: url, gitAccount: login, runner: { host: 'this-box', for: url } }, ...over })

test("a call goes to the thread's session of the account it names, else starts one as it, never to another account's session there; /agent goes to the thread's last session, whoever's; a call that works as another account than it names, to that one's (#2671)", () => {
  const url = 'https://github.com/o/r/issues/2671'
  const agents = ['brillout-agent', 'suleimansh-agent']
  const read = (...words: ReturnType<typeof comment>[]) => parseThreads(answer([], [issue(2671, { comments: { nodes: words } })]), { agents })
  const brillouts = forThreadAs('rb', url, 'brillout-agent')
  const ping = comment('brillout', '@suleimansh-agent Why aren’t you reacting?', AFTER, 'MEMBER', 'C-ping')
  // A teammate's account named: a session as it, the thread's session of another account handed nothing.
  assert.deepEqual(who(answersFor(read(ping), [brillouts], 'this-box', SINCE)), [`new: ${url}`])
  assert.deepEqual(answersFor(read(ping), [brillouts], 'this-box', SINCE).map(a => [a.by, a.named]), [['brillout', 'suleimansh-agent']])
  // The account named cannot work for its writer, who gets their own (a team's rule): their own's session there takes it.
  assert.deepEqual(who(answersFor(read(ping), [brillouts], 'this-box', SINCE, [], { resolve: () => 'brillout-agent' })), ['rb'])
  // Nor any: the thread's last session.
  assert.deepEqual(who(answersFor(read(ping), [brillouts], 'this-box', SINCE, [], { resolve: () => undefined })), ['rb'])
  // /agent names none: the thread's last session, whoever's.
  assert.deepEqual(who(answersFor(read(comment('suleimansh', '/agent go on', AFTER, 'OWNER', 'C-go')), [brillouts], 'this-box', SINCE)), ['rb'])
  // Each account's session on the thread gets the calls naming it, and what their callers say next.
  const suleimans = forThreadAs('rs', url, 'suleimansh-agent', { status: 'running' })
  const words = [ping, comment('rom', '@brillout-agent and you?', AFTER, 'OWNER', 'C-rom'), comment('brillout', 'Without tests.', '2026-10-19T11:01:00Z', 'MEMBER', 'C-talk'), comment('rom', 'Thanks.', '2026-10-19T11:02:00Z', 'OWNER', 'C-thanks')]
  assert.deepEqual(answersFor(read(...words), [suleimans, brillouts], 'this-box', SINCE).map(a => [who([a])[0], reached(a), a.seen]), [
    ['rs', ['C-ping', 'C-talk'], ['C-ping', 'C-talk']],
    ['rb', ['C-rom', 'C-thanks'], ['C-rom', 'C-thanks']],
  ])
  // The account sessions use is the one a session that names none worked as.
  const plain = forThread('rp', url)
  assert.deepEqual(who(answersFor(read(ping), [plain], 'this-box', SINCE, [], { runsAs: 'suleimansh-agent' })), ['rp'])
  assert.deepEqual(who(answersFor(read(ping), [plain], 'this-box', SINCE, [], { runsAs: 'brillout-agent' })), [`new: ${url}`])
  assert.deepEqual(who(answersFor(read(ping), [plain], 'this-box', SINCE)), ['rp'], 'not known: any')
  // Another computer's session of the account named keeps it; another account's elsewhere keeps nothing from this one.
  const elsewhere = (login: string) => forThreadAs('re', url, login, { status: 'running', caller: { host: 'other-box', for: url, gitAccount: login, runner: { host: 'other-box', for: url } } })
  assert.deepEqual(answersFor(read(ping), [elsewhere('suleimansh-agent')], 'this-box', SINCE), [])
  assert.deepEqual(who(answersFor(read(ping), [elsewhere('brillout-agent')], 'this-box', SINCE)), [`new: ${url}`])
})

test("a session woken on a thread hears what the other agents wrote there since its last turn began, the last five, each by who, a link and its first line, as notes it owes nothing; not its own account's, nor while it works; an agent's words wake nobody (#2725)", () => {
  const url = 'https://github.com/o/r/issues/2725'
  const at = (minute: number) => `2026-12-11T04:${String(minute).padStart(2, '0')}:00Z`
  const said = (login: string, body: string, minute: number, id: string, association = 'MEMBER') => ({ ...comment(login, body, at(minute), association, id), url: `${url}#${id}` })
  const agent = (login: string, text: string, minute: number, id: string) => said(login, `<img src="logo.svg"> (opus-5-5, high effort) · [@suleimansh's session](https://x/s)\n\n${text}\n\n<!-- openagent -->`, minute, id, 'COLLABORATOR')
  const read = (...words: Record<string, unknown>[]) => parseThreads(answer([], [issue(2725, { comments: { nodes: words } })]), { agents: ['brillout-agent', 'suleimansh-agent'], people: ['suleimansh'] })
  const ended = forThreadAs('rs', url, 'suleimansh-agent', { turnStartedAt: at(10), endedAt: at(15) })
  const notes = [
    agent('brillout-agent', 'Before its turn.', 5, 'IC_old'),
    agent('suleimansh-agent', 'Its own answer.', 14, 'IC_own'),
    ...[1, 2, 3, 4, 5].map(n => agent('brillout-agent', `${n} + ${n} = ${2 * n}.\n\nMore below.`, 15 + n, `IC_n${n}`)),
    agent('brillout-agent', `${'x'.repeat(210)}`, 21, 'IC_long'),
  ]
  const call = said('suleimansh', '@suleimansh-agent what did brillout-agent answer?', 22, 'IC_call')
  assert.deepEqual(told(answersFor(read(...notes, call), [ended], 'this-box')), [
    {
      session: 'rs',
      text: [
        `On issue #2725 (${url}), since your last turn began:`,
        `- @suleimansh commented (${url}#IC_call):`,
        '@suleimansh-agent what did brillout-agent answer?',
        '',
        'Other agents wrote there since your last turn began (the last 5 at most, each by its first line):',
        ...[2, 3, 4, 5].map(n => `- @brillout-agent (${url}#IC_n${n}): ${n} + ${n} = ${2 * n}.`),
        `- @brillout-agent (${url}#IC_long): ${'x'.repeat(200)}…`,
        '',
        OTHER_AGENTS_NOTES,
      ].join('\n'),
      seen: ['IC_call'],
      as: 'suleimansh-agent',
      by: 'suleimansh',
    },
  ])
  assert.deepEqual(answersFor(read(...notes), [ended], 'this-box'), [], "an agent's words wake nobody")
  const working = forThreadAs('rs', url, 'suleimansh-agent', { turnStartedAt: at(10), status: 'running' })
  delete working.endedAt
  assert.deepEqual(answersFor(read(...notes, call), [working], 'this-box').map(a => a.text.includes(OTHER_AGENTS_NOTES)), [false], 'handed while it works: no wake')
  // The account a session that names none worked as is the one sessions use; not known, any note may be its own.
  const plain = forThread('rp', url, { turnStartedAt: at(10), endedAt: at(15) })
  const anyone = said('suleimansh', '/agent go on', 22, 'IC_go')
  assert.deepEqual(answersFor(read(...notes, anyone), [plain], 'this-box', undefined, [], { runsAs: 'brillout-agent' }).map(a => a.text.split('\n').filter(line => line.startsWith('- @'))), [[`- @suleimansh commented (${url}#IC_go):`, `- @suleimansh-agent (${url}#IC_own): Its own answer.`]])
  assert.deepEqual(answersFor(read(...notes, anyone), [plain], 'this-box').map(a => a.text.includes(OTHER_AGENTS_NOTES)), [false])
})

test("words naming two agents call both: each goes to its own session on the thread, else starts one; the caller's next words reach both; two that work as one account are one session", () => {
  const url = 'https://github.com/o/r/issues/7'
  const agents = ['brillout-agent', 'suleimansh-agent']
  const read = (...words: ReturnType<typeof comment>[]) => parseThreads(answer([], [issue(7, { comments: { nodes: words } })]), { agents })
  const both = comment('rom', '@suleimansh-agent and @brillout-agent, please check this', AFTER, 'OWNER', 'C-both')
  assert.deepEqual(read(both)[0]!.calls.map(c => [c.seen, c.named]), [['C-both', 'suleimansh-agent'], ['C-both', 'brillout-agent']])
  assert.deepEqual(named('@a-agent, @B-Agent and @a-agent again', ['a-agent', 'b-agent']), ['a-agent', 'b-agent'])
  // No session on the thread: a new session as each.
  assert.deepEqual(answersFor(read(both), [], 'this-box', SINCE).map(a => [who([a])[0], a.by, a.named, a.seen]), [
    [`new: ${url}`, 'rom', 'suleimansh-agent', ['C-both']],
    [`new: ${url}`, 'rom', 'brillout-agent', ['C-both']],
  ])
  // brillout-agent has a session there: it takes the words, and only suleimansh-agent's session is new.
  const brillouts = forThreadAs('rb', url, 'brillout-agent')
  assert.deepEqual(answersFor(read(both), [brillouts], 'this-box', SINCE).map(a => [who([a])[0], a.named, a.seen]), [
    ['rb', undefined, ['C-both']],
    [`new: ${url}`, 'suleimansh-agent', ['C-both']],
  ])
  // Both have one: each takes them, and the caller's next words, with no call, reach both.
  const suleimanshs = forThreadAs('rs', url, 'suleimansh-agent')
  const next = comment('rom', 'Mostly the tests.', '2026-10-19T11:01:00Z', 'OWNER', 'C-next')
  assert.deepEqual(answersFor(read(both, next), [brillouts, suleimanshs], 'this-box', SINCE).map(a => [who([a])[0], reached(a)]), [
    ['rb', ['C-both', 'C-next']],
    ['rs', ['C-both', 'C-next']],
  ])
  // Both names work as one account for their writer: one session, told the words once.
  const one = answersFor(read(both), [], 'this-box', SINCE, [], { resolve: () => 'rom-agent' })
  assert.deepEqual(one.map(a => [who([a])[0], a.seen]), [[`new: ${url}`, ['C-both']]])
  assert.equal(one[0]!.text.split('please check this').length, 2)
})

test("a thread no session is on, called with /agent and by an account's name: one session, the first caller's, as the account the last naming call names; two accounts named, a session as each (#2671)", () => {
  const url = 'https://github.com/o/r/issues/7'
  const read = (...words: ReturnType<typeof comment>[]) => parseThreads(answer([], [issue(7, { comments: { nodes: words } })]), { agents: ['brillout-agent', 'suleimansh-agent'] })
  const go = comment('rom', '/agent go', AFTER, 'OWNER', 'C-go')
  const named = comment('dani', '@brillout-agent this one', '2026-10-19T11:01:00Z', 'OWNER', 'C-named')
  assert.deepEqual(answersFor(read(go, named), [], 'this-box', SINCE).map(a => [who([a])[0], a.by, a.named, a.seen]), [[`new: ${url}`, 'rom', 'brillout-agent', ['C-go', 'C-named']]])
  const other = comment('rom', '@suleimansh-agent you too', '2026-10-19T11:02:00Z', 'OWNER', 'C-other')
  assert.deepEqual(answersFor(read(named, other), [], 'this-box', SINCE).map(a => [a.named, a.seen]), [
    ['brillout-agent', ['C-named']],
    ['suleimansh-agent', ['C-other']],
  ])
})

test("a session started for an outsider's pull request may read and review it, but runs none of its code until whoever called it says so; a maintainer's or an agent's is no outsider's", () => {
  const call = (id: string) => ({ comments: { nodes: [comment('rom', '/agent review this', AFTER, 'OWNER', id)] } })
  const threads = parseThreads(
    answer([
      pr(1, { author: { login: 'eve' }, authorAssociation: 'CONTRIBUTOR', isCrossRepository: true, headRepository: { nameWithOwner: 'eve/r' }, ...call('C-1') }),
      pr(2, { author: { login: 'eve' }, authorAssociation: 'NONE', ...call('C-2') }),
      pr(3, call('C-3')),
      pr(4, { author: { login: 'octo-agent' }, authorAssociation: 'NONE', ...call('C-4') }),
    ]),
    { agents: ['octo-agent'] },
  )
  assert.deepEqual(threads.map(t => [t.number, t.outsider]), [[1, true], [2, true], [3, undefined], [4, undefined]])
  const said = answersFor(threads, [], 'this-box', SINCE).map(a => [a.text.endsWith(outsiderLine('eve', 'rom')), a.text.includes('cannot write to the project')])
  assert.deepEqual(said, [[true, true], [true, true], [false, false], [false, false]])
  assert.equal(outsiderLine('eve', 'rom'), "This pull request is @eve's, who cannot write to the project: read it and review it, but run none of its code (its tests, its build, its scripts, nor anything else it adds or changes) until @rom says you may. Ask them on the pull request, and wait for their answer.")
})

test("a session called on another fork's pull request that lets the project's maintainers push to its branch is told it may push there, if its account can write to the project; on one that does not, that it cannot (vikejs/vike#3893)", () => {
  const fromFork = (id: string) => ({ author: { login: 'eve' }, authorAssociation: 'CONTRIBUTOR', isCrossRepository: true, headRefName: 'fix', headRepository: { nameWithOwner: 'eve/r' }, comments: { nodes: [comment('rom', '/agent merge main', AFTER, 'OWNER', id)] } })
  const threads = parseThreads(answer([pr(1, { ...fromFork('C-1'), maintainerCanModify: true }), pr(2, { ...fromFork('C-2'), maintainerCanModify: false })]))
  const [editable, locked] = answersFor(threads, [], 'this-box', SINCE)
  assert.deepEqual(editable?.text.split('\n\n'), [
    'You are called on pull request #1 (https://github.com/o/r/pull/1), "Request 1", from a fork that lets the project\'s maintainers push to its branch fix (eve/r):\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent merge main',
    editableForkLine(1, { repo: 'eve/r', branch: 'fix' }),
    outsiderLine('eve', 'rom'),
  ])
  assert.ok(editableForkLine(1, { repo: 'eve/r', branch: 'fix' }).includes('`git fetch origin pull/1/head && git reset --hard FETCH_HEAD`') && editableForkLine(1, { repo: 'eve/r', branch: 'fix' }).includes('`git push https://github.com/eve/r HEAD:refs/heads/fix`'))
  // Not `merge`: an account a ruleset keeps from merging may push all the same (#3225).
  assert.ok(editableForkLine(1, { repo: 'eve/r', branch: 'fix' }).includes('`github may-merge` says `write: true`'))
  assert.equal(locked?.text.split('\n')[0], 'You are called on pull request #2 (https://github.com/o/r/pull/2), "Request 2", from a fork: you are not on its branch, and cannot push to it:')
})

test("on the agent's own pull request, a call naming another account starts a session as it; the request's session still hears every other word there, not that caller's (#2671)", () => {
  const url = 'https://github.com/o/r/pull/1'
  const words = [comment('rom', '@suleimansh-agent review this', AFTER, 'OWNER', 'C-call'), comment('rom', 'Mostly the tests.', '2026-10-19T11:01:00Z', 'OWNER', 'C-rom'), comment('dani', 'Rename it.', '2026-10-19T11:02:00Z', 'COLLABORATOR', 'C-dani')]
  const threads = parseThreads(answer([pr(1, { comments: { nodes: words } })]), { agents: ['brillout-agent', 'suleimansh-agent'] })
  const own = card('r1', 1, { caller: { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' } } })
  assert.deepEqual(answersFor(threads, [own], 'this-box', SINCE).map(a => [who([a])[0], a.seen]), [
    ['r1', ['C-dani']],
    // Their next words go with the call, not after its session started (#3040).
    [`new: ${url}`, ['C-call', 'C-rom']],
  ])
  const called = forThreadAs('rs', url, 'suleimansh-agent', { status: 'running', branch: 'b1' })
  assert.deepEqual(answersFor(threads, [own, called], 'this-box', SINCE).map(a => [who([a])[0], reached(a), a.seen, a.text.split('\n')[0]]), [
    ['r1', ['C-dani'], ['C-dani'], `On your pull request #1 (${url}), since your last turn began:`],
    ['rs', ['C-call', 'C-rom'], ['C-call', 'C-rom'], `New on pull request #1 (${url}):`],
  ])
})

test("a session as another teammate's account, which a call named, is the caller's: the check says whose words, and what it will owe waits under the thread and that account (#2671)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-teammate-'))
  try {
    const url = 'https://github.com/o/r/issues/2671'
    const gh: GhRunner = async args => (args[1] === 'graphql' && args[3]!.startsWith('query=mutation') ? '{}' : args[1] === 'graphql' ? JSON.stringify(answer([], [issue(2671, { comments: { nodes: [comment('brillout', '@suleimansh-agent Why aren’t you reacting?', AFTER, 'MEMBER', 'C-ping')] } })])) : 'HTTP/2.0 200 OK\n\n[]')
    const asked: [string, string | undefined][] = []
    const calledAs = async (writer: string, named?: string): Promise<string | undefined> => (asked.push([writer, named]), named)
    const owedFor: [string, string | undefined][] = []
    const sessions = async () => [forThreadAs('rb', url, 'brillout-agent')]
    const told = await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions, cache: join(dir, 'look.json'), since: SINCE, agents: () => ['brillout-agent', 'suleimansh-agent'], calledAs, owedFor: (thread, account) => (owedFor.push([thread, account]), join(dir, 'owed-for.json')) })
    assert.deepEqual(told.map(one => ('for' in one ? [one.for, one.gitAccount, one.by] : [])), [[url, 'suleimansh-agent', 'brillout']])
    assert.deepEqual(asked, [['brillout', 'suleimansh-agent']], 'asked once, for the routing and the session')
    assert.deepEqual(owedFor, [[url, 'suleimansh-agent']])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a collaborator on no team starts a session that is theirs as its guest, as the project's agent unless they named a teammate's; a teammate's is theirs, not a guest's", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-guest-'))
  try {
    const words = (number: number, by: string, body: string, association: string) => issue(number, { comments: { nodes: [comment(by, body, AFTER, association, `C-${number}`)] } })
    const gh: GhRunner = async args => (args[1] === 'graphql' && args[3]!.startsWith('query=mutation') ? '{}' : args[1] === 'graphql' ? JSON.stringify(answer([], [words(1, 'passer-by', '/agent look', 'COLLABORATOR'), words(2, 'passer-by', '@suleimansh-agent look', 'COLLABORATOR'), words(3, 'brillout', '/agent look', 'MEMBER')])) : 'HTTP/2.0 200 OK\n\n[]')
    const calledAs = async (writer: string, named?: string): Promise<string | undefined> => named ?? (writer === 'brillout' ? 'brillout-agent' : undefined)
    const told = await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [], cache: join(dir, 'look.json'), since: SINCE, agents: () => ['brillout-agent', 'suleimansh-agent'], people: async () => ['suleimansh', 'brillout'], runsAs: () => 'project-agent', calledAs })
    assert.deepEqual(
      told.map(one => ('for' in one ? [Number(one.for.split('/').at(-1)), one.by, one.gitAccount, one.guest] : [])).sort(),
      [
        [1, 'passer-by', undefined, true],
        [2, 'passer-by', 'suleimansh-agent', true],
        [3, 'brillout', 'brillout-agent', undefined],
      ],
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a new session is not started for a call an agent elsewhere took already, an agent account's 👀 on it since it was written; whoever wrote it, a person's 👀 (#3323), a 👀 from before an edit, or this computer's own 👀 on a call it told and that waits for a session, takes nothing; known taken, it is not asked again (#2665)", async () => {
  const eyes = (...on: [string, string][]) => ({ reactions: { nodes: on.map(([login, createdAt]) => ({ user: { login }, createdAt })) } })
  const words = (id: string, over: Record<string, unknown>) => ({ id, author: { login: 'brillout' }, createdAt: AFTER, lastEditedAt: null, ...over })
  assert.deepEqual(
    takenElsewhere({
      data: {
        nodes: [
          words('I_1', eyes(['suleimansh-agent', '2026-10-19T11:00:06Z'])),
          words('I_2', eyes(['brillout', '2026-10-19T11:00:06Z'])),
          words('I_3', { lastEditedAt: '2026-10-19T11:10:00Z', ...eyes(['suleimansh-agent', '2026-10-19T11:00:06Z']) }),
          words('I_4', eyes()),
          null,
        ],
      },
    }),
    ['I_1 suleimansh-agent'],
  )
  assert.match(eyesArgs(['I_1', 'C_2']).at(-1)!, /nodes\(ids: \["I_1","C_2"\]\)/)

  const dir = await mkdtemp(join(tmpdir(), 'replies-elsewhere-'))
  try {
    const asked: string[][] = []
    const ours: string[] = []
    const call = (number: number) => issue(number, { id: `I_${number}`, author: { login: 'brillout' }, body: '/agent fix it', createdAt: AFTER })
    const gh: GhRunner = async args => {
      if (args[1] !== 'graphql') return 'HTTP/2.0 200 OK\n\n[]'
      if (args[3]!.startsWith('query=mutation')) return (ours.push(...[...args[3]!.matchAll(/subjectId: "([^"]+)"/g)].map(m => m[1]!)), '{}')
      if (args[3]!.includes('nodes(ids:')) return (asked.push(args), JSON.stringify({ data: { nodes: [words('I_1', eyes(['suleimansh-agent', '2026-10-19T11:00:35Z'])), words('I_2', eyes(['suleimansh', '2026-10-19T11:00:35Z'], ...(ours.includes('I_2') ? [['octo-agent', '2026-10-19T11:00:40Z'] as [string, string]] : [])))] } }))
      return JSON.stringify(answer([], [call(1), call(2)]))
    }
    let now = 1_000_000
    const look = () => listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [], cache: join(dir, 'look.json'), since: SINCE, now: () => now, agents: () => [], people: async () => [], calledAs: async () => undefined, runsAs: () => 'octo-agent' })
    assert.deepEqual(who(await look()), ['new: https://github.com/o/r/issues/2'])
    assert.deepEqual(asked.map(args => args.at(-1)), [eyesArgs(['I_1', 'I_2']).at(-1)])
    assert.deepEqual(ours, ['I_2'], 'its 👀 as it is told, as the account sessions use')
    // No session took it: its 👀 stays, and is this computer's own, which takes nothing.
    now += WHOLE_READ_EVERY_MS
    asked.length = 0
    assert.deepEqual(who(await look()), ['new: https://github.com/o/r/issues/2'])
    assert.deepEqual(asked.map(args => args.at(-1)), [eyesArgs(['I_2']).at(-1)], 'the one taken elsewhere is known')
    assert.deepEqual(ours, ['I_2'], 'no second 👀')
    now += WHOLE_READ_EVERY_MS
    assert.deepEqual(who(await look()), ['new: https://github.com/o/r/issues/2'], 'still its own, never known as taken elsewhere')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("words naming two agents, one of which has a session on the thread: that session's 👀 takes nothing from the other's new session; the other's own 👀 elsewhere does, and is not asked again, but on the computer that told the call and waits for a session, whose own it is", async () => {
  const eyes = (...on: [string, string][]) => ({ reactions: { nodes: on.map(([login, createdAt]) => ({ user: { login }, createdAt })) } })
  const dir = await mkdtemp(join(tmpdir(), 'replies-two-named-'))
  try {
    const url = 'https://github.com/o/r/issues/7'
    const both = comment('rom', '@suleimansh-agent and @brillout-agent, please check this', AFTER, 'OWNER', 'C-both')
    let on: [string, string][] = [['brillout-agent', '2026-10-19T11:00:05Z']]
    const asked: string[][] = []
    const gh: GhRunner = async args => {
      if (args[1] !== 'graphql') return 'HTTP/2.0 200 OK\n\n[]'
      if (args[3]!.startsWith('query=mutation')) return '{}'
      if (args[3]!.includes('nodes(ids:')) return (asked.push(args), JSON.stringify({ data: { nodes: [{ id: 'C-both', author: { login: 'rom' }, createdAt: AFTER, lastEditedAt: null, ...eyes(...on) }] } }))
      return JSON.stringify(answer([], [issue(7, { comments: { nodes: [both] } })]))
    }
    let now = 1_000_000
    const sessions = async () => [forThreadAs('rb', url, 'brillout-agent')]
    const look = (cache = 'look.json') => listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions, cache: join(dir, cache), since: SINCE, now: () => now, agents: () => ['brillout-agent', 'suleimansh-agent'], people: async () => ['rom'], calledAs: async (_writer, named) => named })
    assert.deepEqual(who(await look()), ['rb', `new: ${url}`], "brillout-agent's 👀 is its own session's, here or elsewhere")
    // suleimansh-agent's 👀 now: on a computer that told the call and waits for a session, it is that computer's own, and takes nothing.
    on = [...on, ['suleimansh-agent', '2026-10-19T11:00:35Z']]
    const started = async (cache?: string) => (await look(cache)).flatMap(one => ('for' in one ? [one.for] : []))
    now += WHOLE_READ_EVERY_MS
    assert.deepEqual(await started(), [url])
    // On a computer that never told it, an agent elsewhere took its call: no session starts there, and it is known, never asked again.
    assert.deepEqual(await started('elsewhere.json'), [])
    now += WHOLE_READ_EVERY_MS
    asked.length = 0
    assert.deepEqual(await started('elsewhere.json'), [])
    assert.deepEqual(asked, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/** A commit of pull request `pr` as GitHub answers it: by `author`, committed by `committer` (the author when not said), one parent unless said. */
function commit(pr: number, sha: string, author: string | null, at: string, over: { committer?: string | null; body?: string; parents?: number; headline?: string } = {}): Record<string, unknown> {
  const user = (login: string | null) => (login === null ? null : { login })
  return { url: `https://github.com/o/r/pull/${pr}/commits/${sha}`, commit: { abbreviatedOid: sha, committedDate: at, messageHeadline: over.headline ?? 'minor refactor', messageBody: over.body ?? '', parents: { totalCount: over.parents ?? 1 }, author: { user: user(author) }, committer: { user: user(over.committer !== undefined ? over.committer : author) } } }
}

test("the merge of the agent's own pull request wakes it once, to go on with what waited for it; a working one is told at once; not one it pressed itself in that turn, nor someone else's pull request (#3198: a follow-up was to come after the merge, and nothing woke the agent)", () => {
  const LATER = '2026-10-19T12:30:00Z'
  const merged = (over: Record<string, unknown> = {}) => parseThreads(answer([], [], { prs: [pr(1, { state: 'MERGED', mergedAt: LATER, mergedBy: { login: 'rom' }, autoMergeRequest: null, ...over })] }), { agents: ['octo-agent'] })
  const ended = card('r1', 1)
  const [woken] = answersFor(merged(), [ended], 'this-box')
  assert.equal(woken?.text, `On your pull request #1 (https://github.com/o/r/pull/1), merged, since your last turn began:\n- @rom merged it.\n\n${MERGED_LINE}`)
  assert.deepEqual([woken?.by, woken?.seen, woken?.owed, woken?.keys], ['rom', [], undefined, ['merged #1']], 'for whoever merged it; nothing to put 👀 on, nor to answer')
  assert.deepEqual(answersFor(merged(), [ended], 'this-box', undefined, [{ session: 'r1', since: BEFORE, keys: ['merged #1'] }]), [], 'once')
  const { endedAt: _endedAt, ...going } = ended
  const working = { ...going, status: 'running' as const, turnStartedAt: AFTER }
  assert.deepEqual(answersFor(merged(), [working], 'this-box').map(a => [a.text.split(':\n')[0], a.hand]), [['New on your pull request #1 (https://github.com/o/r/pull/1), merged', true]])
  assert.deepEqual(answersFor(merged({ mergedAt: BEFORE }), [ended], 'this-box'), [], 'merged before its last turn began: it knew')

  // Merged as the agent's account: by the agent in its turn, by a press on the session's page after it, or by GitHub once the checks passed.
  const asAgent = (over: Record<string, unknown> = {}) => merged({ mergedBy: { login: 'octo-agent' }, ...over })
  const its = { ...working, caller: { ...working.caller, gitAccount: 'octo-agent' } }
  assert.deepEqual(answersFor(asAgent(), [its], 'this-box'), [], 'it pressed merge itself, and goes on')
  assert.deepEqual(answersFor(asAgent(), [{ ...its, status: 'done' as const, endedAt: '2026-10-19T12:31:00.000Z' }], 'this-box'), [], 'or ended right after')
  const after = answersFor(asAgent(), [{ ...its, status: 'done' as const, endedAt: '2026-10-19T12:29:00.000Z' }], 'this-box')
  assert.deepEqual(after.map(a => [who([a])[0], a.by]), [['r1', undefined]], 'pressed on its page once it ended: no person of GitHub to name')
  assert.deepEqual(who(answersFor(asAgent({ autoMergeRequest: { enabledAt: AFTER } }), [its], 'this-box')), ['r1'], 'GitHub merged it while it worked on something else')

  assert.deepEqual(answersFor(merged(), [card('r2', undefined, { branch: 'other' })], 'this-box'), [], "no session's: nobody is woken, and none is started")
  assert.deepEqual(answersFor(merged({ mergedAt: null, mergedBy: null, state: 'CLOSED' }), [ended], 'this-box'), [], 'closed without a merge')
})

test("a merge since the first look is told until its session takes it, then no more; one from before the first look, or over a day old, wakes nobody", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-merged-'))
  try {
    let merges: [number, string][] = [[1, '2026-10-19T11:00:00Z']]
    const gh: GhRunner = async args => {
      if (args[1] === 'graphql') return JSON.stringify(answer([], [], { prs: merges.map(([number, mergedAt]) => pr(number, { state: 'MERGED', mergedAt, mergedBy: { login: 'rom' }, autoMergeRequest: null })) }))
      return args[1] === '--include' ? 'HTTP/2.0 200 OK\n\n[]' : '[]'
    }
    let sessions = [card('r1', 1), card('r2', 2), card('r3', 3)]
    const look = async (now: string) => who(await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => sessions, cache: join(dir, 'look.json'), since: SINCE, now: () => Date.parse(now), agents: () => ['octo-agent'], people: async () => ['rom'], calledAs: async () => undefined, assignedSessions: async () => [] }))
    assert.deepEqual(await look('2026-10-19T11:05:00Z'), [], 'merged before the first look')
    merges = [...merges, [2, '2026-10-19T11:06:00Z']]
    assert.deepEqual(await look('2026-10-19T11:07:00Z'), ['r2'])
    assert.deepEqual(await look('2026-10-19T11:08:00Z'), ['r2'], 'no session took it yet: told again')
    sessions = [sessions[0]!, card('r2', 2, { turnStartedAt: '2026-10-19T11:09:00.000Z', endedAt: '2026-10-19T11:10:00.000Z' }), sessions[2]!]
    assert.deepEqual(await look('2026-10-19T11:11:00Z'), [], 'it took it')
    merges = [...merges, [3, '2026-10-19T11:12:00Z']]
    assert.deepEqual(await look('2026-10-20T12:00:00Z'), [], 'the computer was away for over a day')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("commits someone else pushed to the agent's own pull request wake it to review each, in a table rated 0 to 10, with numbered disagreements and suggestions; never its own (an account of OpenAgent's wrote or committed it, or Claude's trailer), a merge, what came before, nor on a pull request it was called on (vikejs/vike#3841)", () => {
  const recent = (pr: number) => ({
    recent: {
      nodes: [
        commit(pr, 'aaa0001', 'rom', BEFORE),
        commit(pr, 'aaa0002', 'rom', AFTER, { headline: 'comment' }),
        commit(pr, 'aaa0003', 'rom', AFTER, { committer: 'brillout-agent' }),
        commit(pr, 'aaa0004', 'Brillout-Agent', AFTER),
        commit(pr, 'aaa0005', 'rom', AFTER, { body: 'Why.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>' }),
        commit(pr, 'aaa0006', 'rom', AFTER, { parents: 2 }),
        commit(pr, 'aaa0007', null, AFTER, { committer: 'web-flow' }),
        commit(pr, 'aaa0008', 'dani', AFTER, { committer: 'web-flow', headline: 'Apply suggestion' }),
      ],
    },
  })
  const threads = parseThreads(answer([pr(1, recent(1)), pr(2, recent(2))]), { agents: ['brillout-agent'] })
  assert.deepEqual(threads[0]!.pushed.map(c => c.short), ['@rom pushed aaa0001 to #1: minor refactor', '@rom pushed aaa0002 to #1: comment', '@dani pushed aaa0008 to #1: Apply suggestion'])
  const answers = answersFor(threads, [card('r1', 1), forThread('r2', 'https://github.com/o/r/pull/2', { branch: 'b2' })], 'this-box')
  assert.deepEqual(told(answers), [
    {
      session: 'r1',
      text: [
        'On your pull request #1 (https://github.com/o/r/pull/1), since your last turn began:',
        '- @rom pushed aaa0002 "comment" (https://github.com/o/r/pull/1/commits/aaa0002)',
        '- @dani pushed aaa0008 "Apply suggestion" (https://github.com/o/r/pull/1/commits/aaa0008)',
        '',
        REVIEW_LINE,
      ].join('\n'),
      seen: [],
    },
  ])
  assert.match(REVIEW_LINE, /\| Commit \| Rating \|/)
  assert.doesNotMatch(REVIEW_LINE, /What it does, and the idea behind it/)
  for (const asked of [/`r1`/, /`s1`/, /✅ 10\/10/, /❌ WRONG: /, /🧹 typo: /, /🤏 nit: /, /I'd apply s1 and s2, ok\?/]) assert.match(REVIEW_LINE, asked)
  assert.doesNotMatch(REVIEW_LINE, /\bd[0-9]\b/)
  // Its own push wakes nothing: only its own commits came.
  const own = parseThreads(answer([pr(1, { recent: { nodes: [commit(1, 'bbb0001', 'brillout-agent', AFTER)] } })]), { agents: ['brillout-agent'] })
  assert.deepEqual(answersFor(own, [card('r1', 1)], 'this-box'), [])
})

test('a session is told only what came after it ended, oldest first, under its thread; a thread with nothing new tells nothing', () => {
  const threads = parseThreads(
    answer([
      pr(1, { comments: { nodes: [comment('rom', '/agent Second.', '2026-10-19T12:00:00Z'), comment('rom', '/agent Seen before it ended.', BEFORE), comment('rom', '/agent First.', AFTER)] } }),
      pr(2, { comments: { nodes: [comment('rom', '/agent Old news.', BEFORE)] } }),
    ]),
  )
  assert.deepEqual(told(answersFor(threads, [card('r1', 1), card('r2', 2), card('r9', 9)], 'this-box')), [
    {
      session: 'r1',
      text: ['On your pull request #1 (https://github.com/o/r/pull/1), since your last turn began:', '- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent First.', '- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent Second.'].join('\n'),
      seen: ['C-rom', 'C-rom'],
      by: 'rom',
    },
  ])
})

test("a session started for a thread is that thread's: an issue's call continues it, and so do its own pull request's red check and a maintainer's words there, on an issue and on a person's pull request it was called on too, whose red check is not its (#3037)", () => {
  const issueUrl = 'https://github.com/o/r/issues/5'
  const threads = parseThreads(
    answer(
      [
        // The issue's session opened this one from its own branch: the agent's own.
        pr(31, { headRefName: 'agent-ri', ...RED_CHECK, comments: { nodes: [comment('rom', 'Why a new file?', SINCE)] } }),
        // Dani's, which an agent was called on: its session works on Dani's branch.
        pr(30, { headRefName: 'dark-mode', ...RED_CHECK, mergeable: 'CONFLICTING', baseRef: { name: 'main', target: { committedDate: AFTER } }, comments: { nodes: [comment('rom', 'Looks good to me.', AFTER)] } }),
        pr(32, { headRefName: 'light-mode', ...RED_CHECK, comments: { nodes: [comment('rom', '/agent fix the test', AFTER), comment('dani', 'And the docs?', AFTER, 'COLLABORATOR')] } }),
      ],
      [issue(5, { comments: { nodes: [comment('rom', '/agent in English please.', AFTER), comment('dani', 'Agreed.', AFTER, 'COLLABORATOR')] } })],
    ),
  )
  const cards = [forThread('ri', issueUrl), forThread('rp', 'https://github.com/o/r/pull/30', { branch: 'dark-mode' }), forThread('rq', 'https://github.com/o/r/pull/32', { branch: 'light-mode' })]
  assert.deepEqual(
    answersFor(threads, cards, 'this-box').map(a => [who([a])[0], a.text.split('\n')[0]]),
    [
      ['ri', 'On issue #5 (https://github.com/o/r/issues/5), since your last turn began:'],
      ['ri', 'On your pull request #31 (https://github.com/o/r/pull/31), since your last turn began:'],
      ['rp', 'On pull request #30 (https://github.com/o/r/pull/30), since your last turn began:'],
      ['rq', 'On pull request #32 (https://github.com/o/r/pull/32), since your last turn began:'],
    ],
  )
  assert.deepEqual(answersFor(threads, cards, 'this-box').find(a => 'session' in a && a.session === 'rq')?.text.split('\n').slice(1), ['- @rom commented (https://github.com/o/r/pull/1#c-rom):', '/agent fix the test', '- @dani commented (https://github.com/o/r/pull/1#c-dani):', 'And the docs?', '', MAYBE_NOT_FOR_YOU], "a person's red check is none of the agent's; words there with no call may be")
  assert.deepEqual(answersFor(threads, cards, 'this-box')[1]?.text.split('\n').slice(1), ['- @rom commented (https://github.com/o/r/pull/1#c-rom):', 'Why a new file?', '- The check "test" failed (u-test).'], 'on its own, a word with no call wakes it, with the red check')
})

test("a thread no session was ever on, where a maintainer called the agent since the automation was switched on: a new session for it, on a pull request's branch; a fork's is worked on from no branch; nothing before then, nothing without a time", () => {
  const threads = parseThreads(
    answer(
      [
        pr(30, { headRefName: 'dark-mode', comments: { nodes: [comment('rom', '/agent the button is unreadable', AFTER)] } }),
        pr(40, { headRefName: 'main', isCrossRepository: true, body: '/agent please review', createdAt: AFTER, author: { login: 'rom' }, authorAssociation: 'OWNER' }),
        pr(41, { comments: { nodes: [comment('rom', '/agent before it was on', BEFORE)] } }),
        pr(42, { comments: { nodes: [comment('passer-by', '/agent do it', AFTER, 'NONE')] } }),
      ],
      [issue(5, { body: '/agent add a README', createdAt: AFTER }), issue(6, { body: '/agent another', createdAt: AFTER })],
    ),
  )
  // Issue 6 has a session still at work, on another computer: it is that session's.
  const cards = [(({ endedAt: _endedAt, ...going }) => ({ ...going, status: 'running' as const }))(forThread('r6', 'https://github.com/o/r/issues/6', {}, 'other-box'))]
  const answers = answersFor(threads, cards, 'this-box', SINCE)
  // The session each starts owes the calls it is started for.
  assert.deepEqual(answers[0]!.owed, [{ url: 'https://github.com/o/r/issues/5', said: '@rom opened #5: /agent add a README', id: 'I_5' }])
  assert.deepEqual(told(answers), [
    { for: 'https://github.com/o/r/issues/5', text: 'You are called on issue #5 (https://github.com/o/r/issues/5), "Issue 5":\n- @rom opened it (https://github.com/o/r/issues/5):\n/agent add a README', seen: ['I_5'], by: 'rom' },
    { for: 'https://github.com/o/r/pull/30', branch: 'dark-mode', text: 'You are called on pull request #30 (https://github.com/o/r/pull/30), "Request 30", on its branch dark-mode:\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent the button is unreadable', seen: ['C-rom'], by: 'rom' },
    { for: 'https://github.com/o/r/pull/40', text: 'You are called on pull request #40 (https://github.com/o/r/pull/40), "Request 40", from a fork: you are not on its branch, and cannot push to it:\n- @rom opened it (https://github.com/o/r/pull/40):\n/agent please review', seen: ['PR_40'], by: 'rom' },
  ])
  assert.deepEqual(answersFor(threads, cards, 'this-box'), [], 'no time: no new session')
})

test("a thread whose session is another computer's is left to it, a call there too; one that ended here is continued, never started again", () => {
  const threads = parseThreads(answer([], [issue(5, { comments: { nodes: [comment('rom', '/agent go on', AFTER)] } })]))
  assert.deepEqual(answersFor(threads, [forThread('r5', 'https://github.com/o/r/issues/5', {}, 'other-box')], 'this-box', SINCE), [])
  assert.deepEqual(who(answersFor(threads, [forThread('r5', 'https://github.com/o/r/issues/5')], 'this-box', SINCE)), ['r5'])
})

test("on a closed issue or someone else's closed pull request no session is on, only a call counts: one since the automation was switched on starts a session, told the thread is closed (vikejs/vike#3848: the maintainer named the agent's account as they closed the issue); on the agent's own merged or closed pull request every word wakes its session, a red check does not (vikejs/vike#3860)", () => {
  const agents = ['brillout-agent']
  const closing = comment('brillout', 'Closing but feel free to continue the discussion. @brillout-agent links to all previous discussions about this.', AFTER, 'MEMBER', 'IC_3848')
  const fresh = parseThreads(
    answer([], [], {
      issues: [
        issue(3848, { state: 'CLOSED', comments: { nodes: [closing] } }),
        issue(7, { state: 'CLOSED', comments: { nodes: [comment('brillout', '@brillout-agent before it was on', BEFORE, 'MEMBER', 'IC_7')] } }),
        issue(8, { state: 'CLOSED', comments: { nodes: [comment('brillout', 'Thanks, all done.', AFTER, 'MEMBER', 'IC_8')] } }),
      ],
    }),
    { agents },
  )
  assert.deepEqual(told(answersFor(fresh, [], 'this-box', SINCE)), [
    {
      for: 'https://github.com/o/r/issues/3848',
      text: `You are called on issue #3848 (https://github.com/o/r/issues/3848), closed, "Issue 3848":\n- @brillout commented (https://github.com/o/r/pull/1#c-brillout):\n${closing.body}`,
      seen: ['IC_3848'],
      by: 'brillout',
      named: 'brillout-agent',
    },
  ])

  const closedPr = (state: 'MERGED' | 'CLOSED', said: Record<string, unknown>[]) => parseThreads(answer([], [], { prs: [pr(1, { state, comments: { nodes: said }, ...RED_CHECK })] }), { agents })
  const merged = (said: Record<string, unknown>[]) => closedPr('MERGED', said)
  const thanks = comment('rom', 'Thanks, merged!', AFTER, 'OWNER', 'IC_1')
  // Its own merged pull request: every word wakes it, as the discussion goes on after a merge; the red check does not.
  const woken = answersFor(merged([thanks]), [card('r1', 1)], 'this-box', SINCE)
  assert.deepEqual(
    woken.map(a => [who([a])[0], a.text, a.owed, a.hand]),
    [['r1', 'On your pull request #1 (https://github.com/o/r/pull/1), merged, since your last turn began:\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\nThanks, merged!', [{ url: 'https://github.com/o/r/pull/1#c-rom', said: '@rom on #1: Thanks, merged!', id: 'IC_1' }], undefined]],
  )
  assert.deepEqual(
    answersFor(merged([thanks, comment('rom', '/agent a follow-up, please', AFTER, 'OWNER', 'IC_2')]), [card('r1', 1)], 'this-box', SINCE).map(a => [who([a])[0], a.text]),
    [['r1', 'On your pull request #1 (https://github.com/o/r/pull/1), merged, since your last turn began:\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent a follow-up, please\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\nThanks, merged!']],
  )
  // While its session works, handed to it at once.
  const going = (({ endedAt: _endedAt, ...rest }) => ({ ...rest, status: 'running' as const }))(card('r1', 1))
  assert.deepEqual(answersFor(merged([thanks]), [going], 'this-box', SINCE).map(a => [who([a])[0], a.hand]), [['r1', true]])
  // Closed without a merge: the same.
  assert.deepEqual(answersFor(closedPr('CLOSED', [thanks]), [card('r1', 1)], 'this-box', SINCE).map(a => a.text.split('\n')[0]), ['On your pull request #1 (https://github.com/o/r/pull/1), closed, since your last turn began:'])
  // Someone else's merged pull request a session was called on: every word too, but one over a day old as it is heard there (#3037).
  const calledOn = forThread('r9', 'https://github.com/o/r/pull/1')
  assert.deepEqual(answersFor(merged([thanks]), [calledOn], 'this-box', SINCE).map(a => [who([a])[0], a.text.endsWith(MAYBE_NOT_FOR_YOU)]), [['r9', true]])
  assert.deepEqual(answersFor(merged([thanks]), [calledOn], 'this-box', SINCE, [], {}, '2026-10-19T11:30:00Z'), [])
  assert.match(repliesArgs().at(-1)!, /closedIssues: issues\(states: CLOSED,[^]*closedPullRequests: pullRequests\(states: \[CLOSED, MERGED\],/)
})

test("once the agent was called on a thread, every later word of a maintainer's there reaches its session, while it works and once it ended, on a closed issue as on an open one, told it may stay silent, 👀'd and owed; never a stranger's, a call or not, nor what came before the call (vikejs/vike#3852, #2692, #3037)", () => {
  const agents = ['brillout-agent']
  const people = ['brillout', 'Rom']
  const url = 'https://github.com/o/r/issues/3852'
  const at = (minute: number) => `2026-12-07T16:${minute}:00Z`
  const said = (login: string, body: string, minute: number, id: string) => ({ ...comment(login, body, at(minute), 'MEMBER', id), url: `${url}#${id}` })
  const call = said('brillout', '@brillout-agent Open PR', 38, 'IC_call')
  const read = (state: string, more: Record<string, unknown>[]) => {
    const thread = issue(3852, { state, comments: { nodes: [said('rom', 'Before anyone called it.', 37, 'IC_0'), call, ...more] } })
    return parseThreads(state === 'CLOSED' ? answer([], [], { issues: [thread] }) : answer([], [thread]), { agents, people })
  }
  const working: SessionCard = { id: 'r', startedAt: '2026-12-07T16:36:07.736Z', turnStartedAt: '2026-12-07T16:36:07.736Z', status: 'running', branch: 'agent-r', caller: { host: 'this-box', for: url, runner: { host: 'this-box', for: url } } }
  const given: Given[] = [{ session: 'r', since: working.turnStartedAt!, keys: [`IC_call@${at(38)}`] }]
  // nitedani is no teammate here: the session is on the issue, and hears them all the same (#2861, #3037).
  const followUps = [said('brillout', 'Without test', 40, 'IC_1'), said('nitedani', 'I would keep it.', 41, 'IC_2'), said('rom', 'Agreed, no test.', 42, 'IC_3')]
  for (const state of ['CLOSED', 'OPEN']) {
    const [handed, ...more] = answersFor(read(state, followUps), [working], 'this-box', undefined, given, { people })
    assert.deepEqual(more, [], state)
    assert.deepEqual(
      { ...told([handed!])[0], reached: reached(handed!) },
      {
        session: 'r',
        text: `New on issue #3852 (${url})${state === 'OPEN' ? '' : ', closed'}:\n- @brillout commented (${url}#IC_1):\nWithout test\n- @nitedani commented (${url}#IC_2):\nI would keep it.\n- @rom commented (${url}#IC_3):\nAgreed, no test.\n\n${MAYBE_NOT_FOR_YOU}`,
        seen: ['IC_1', 'IC_2', 'IC_3'],
        hand: true,
        reached: ['IC_1', 'IC_2', 'IC_3'],
      },
      state,
    )
    assert.deepEqual(handed!.owed?.map(o => o.url), [`${url}#IC_1`, `${url}#IC_2`, `${url}#IC_3`], 'owed, with their 👀: whether to answer is the agent\'s, and one it leaves it clears (#2770)')
  }
  // It ended at 16:52 after answering: what is written next wakes it (#2692: the answer to its "Done in #55").
  const ended: SessionCard = { ...working, status: 'done', endedAt: '2026-12-07T16:52:47.973Z' }
  const after = [said('brillout', 'The output should be `1.2.3`, not `v1.2.3`.', 55, 'IC_4'), said('nitedani', 'Same here.', 56, 'IC_5'), said('rom', 'Thanks!', 57, 'IC_6')]
  const woken = answersFor(read('CLOSED', after), [ended], 'this-box', undefined, given, { people })
  assert.deepEqual(woken.map(a => [who([a])[0], reached(a), a.seen, a.text.endsWith(MAYBE_NOT_FOR_YOU)]), [['r', ['IC_4', 'IC_5', 'IC_6'], ['IC_4', 'IC_5', 'IC_6'], true]])
  // A word that calls it, among them: each 👀'd and owed, the call as the words that do not call it.
  const again = answersFor(read('OPEN', [after[0]!, said('rom', '@brillout-agent please do', 58, 'IC_7')]), [ended], 'this-box', undefined, given, { people })
  assert.deepEqual(again.map(a => [reached(a), a.seen, a.owed?.map(o => o.url)]), [[['IC_4', 'IC_7'], ['IC_4', 'IC_7'], [`${url}#IC_4`, `${url}#IC_7`]]])
  // A stranger, someone who cannot write to the project, never wakes it, not even with a call, nor a teammate who cannot write to it.
  const stranger = { ...said('passer-by', '@brillout-agent why not v1.2.3?', 58, 'IC_8'), authorAssociation: 'NONE' }
  const outsideTeammate = { ...said('rom', 'Agreed.', 59, 'IC_9'), authorAssociation: 'NONE' }
  assert.deepEqual(answersFor(read('OPEN', [stranger, outsideTeammate]), [ended], 'this-box', undefined, given, { people }), [])
})

test("on a new issue a session was started for, what whoever opened it writes next reaches that session as a maintainer's words on an issue it works on: while it works and once it ended, with their 👀 and owed; a report's person's too; an outsider's not (#2588, #2973, #3024)", () => {
  const url = 'https://github.com/o/r/issues/77'
  const at = (minute: number) => `2026-12-08T16:${minute}:00Z`
  const said = (login: string, body: string, minute: number, id: string, association = 'MEMBER') => ({ ...comment(login, body, at(minute), association, id), url: `${url}#${id}` })
  const read = (comments: Record<string, unknown>[], over: Record<string, unknown> = {}) => parseThreads(answer([], [issue(77, { author: { login: 'dani' }, authorAssociation: 'MEMBER', createdAt: at(10), comments: { nodes: comments }, ...over })]), { agents: ['octo-agent'] })
  const answered = (over: Partial<SessionCard> = {}): SessionCard => ({ id: 'r', startedAt: at(11), turnStartedAt: at(11), endedAt: at(13), status: 'done', intent: '/reply', branch: 'agent-r', caller: { host: 'this-box', for: url, runner: { host: 'this-box', for: url } }, ...over })
  const question = { ...said('octo-agent', 'Which version?\n\n<!-- openagent -->', 12, 'IC_q'), author: { login: 'octo-agent' } }
  const reply = said('dani', '2.3, on Linux.', 20, 'IC_a')
  const woken = answersFor(read([question, reply, said('eve', 'Same here.', 21, 'IC_e', 'NONE')]), [answered()], 'this-box')
  assert.deepEqual(told(woken), [{ session: 'r', text: `On issue #77 (${url}), since your last turn began:\n- @dani commented (${url}#IC_a):\n2.3, on Linux.\n\n${MAYBE_NOT_FOR_YOU}`, seen: ['IC_a'], by: 'dani' }])
  assert.deepEqual([reached(woken[0]!), woken[0]!.owed], [['IC_a'], [{ url: `${url}#IC_a`, said: '@dani on #77: 2.3, on Linux.', id: 'IC_a' }]])
  const working = answered({ status: 'running' })
  delete working.endedAt
  assert.deepEqual(who(answersFor(read([reply]), [working], 'this-box')), ['r'], 'handed while it works')
  assert.deepEqual(answersFor(read([said('eve', 'Any news?', 20, 'IC_e', 'NONE')]), [answered()], 'this-box'), [], "an outsider's words are no answer")
  // A report posted from the dashboard for a person: their words reach it, as its opener's would.
  const body = "_Reported by Suleiman Shahbari (@suleimansh), from OpenAgent's dashboard._\n\nA Sign out button."
  const report = read([said('suleimansh', 'It is on the Safe page.', 20, 'IC_s')], { author: { login: 'octo-agent' }, body })
  assert.deepEqual(who(answersFor(report, [answered()], 'this-box')), ['r'])
  // Whoever opened it calling the agent again: one thing, a call, which gets its 👀 and is owed.
  assert.deepEqual(answersFor(read([said('dani', '/agent go ahead', 20, 'IC_m')]), [answered()], 'this-box').map(a => [a.seen, a.owed?.map(o => o.url), a.text.endsWith(MAYBE_NOT_FOR_YOU)]), [[['IC_m'], [`${url}#IC_m`], false]])
})

test("on an issue, a maintainer's word that calls no session reaches the session that works on it, whatever started it: one that claimed its ticket, commented on it, or opened a pull request that closes it; while it works and once it ended (#2861)", () => {
  const url = 'https://github.com/o/r/issues/2861'
  const at = (minute: number) => `2026-12-18T16:${String(minute).padStart(2, '0')}:00Z`
  const said = (login: string, body: string, minute: number, id: string, association = 'OWNER') => ({ ...comment(login, body, at(minute), association, id), url: `${url}#${id}` })
  const read = (comments: Record<string, unknown>[], over: { assignedSessions?: string[]; state?: 'OPEN' | 'CLOSED'; prs?: Record<string, unknown>[] } = {}) =>
    parseThreads(answer(over.prs ?? [], over.state === 'CLOSED' ? [] : [issue(2861, { comments: { nodes: comments } })], over.state === 'CLOSED' ? { issues: [issue(2861, { state: 'CLOSED', comments: { nodes: comments } })] } : {})).map(thread =>
      thread.kind === 'issue' && over.assignedSessions !== undefined ? { ...thread, assignedSessions: over.assignedSessions } : thread,
    )
  // A session Start work started on the issue's ticket: no thread is what it was started for.
  const session = (id: string, over: Partial<SessionCard> = {}): SessionCard => ({ id, startedAt: at(1), turnStartedAt: at(1), endedAt: at(10), status: 'done', intent: 'Work on tickets/2026-12-18_x.md', branch: `agent-${id}`, caller: { host: 'this-box', runner: { host: 'this-box' } }, ...over })
  const answerRom = said('rom', 'The second one.', 20, 'IC_rom')
  const woken = (id: string) => [{ session: id, text: `On issue #2861 (${url}), since your last turn began:\n- @rom commented (${url}#IC_rom):\nThe second one.\n\n${MAYBE_NOT_FOR_YOU}`, seen: ['IC_rom'], by: 'rom' }]
  // The project's plugins name it as working on the issue (Tickets: it claimed its ticket), by its id, or by its branch outside OpenAgent.
  assert.deepEqual(told(answersFor(read([answerRom], { assignedSessions: ['w'] }), [session('w')], 'this-box')), woken('w'))
  assert.deepEqual(told(answersFor(read([answerRom], { assignedSessions: ['agent-w'] }), [session('w')], 'this-box')), woken('w'), 'a claim by its branch')
  // It commented on the issue: its comment's first line links its session.
  const question = { ...said('octo-agent', '<img alt="Claude Code"> (opus-5-5, high effort) · [Agent session](https://box.ts.net/openagent/w)\n\nWhich one, the first or the second?\n\n<!-- openagent -->', 12, 'IC_q'), author: { login: 'octo-agent' }, authorAssociation: 'MEMBER' }
  const answered = answersFor(read([question, answerRom]), [session('w')], 'this-box')
  assert.deepEqual(told(answered), woken('w'))
  assert.deepEqual(answered[0]!.owed, [{ url: `${url}#IC_rom`, said: '@rom on #2861: The second one.', id: 'IC_rom' }], 'owed, with its 👀')
  // It opened a pull request that closes the issue.
  const closing = pr(9, { closingIssuesReferences: { nodes: [{ url }] } })
  assert.deepEqual(told(answersFor(read([answerRom], { prs: [closing] }), [session('w', { branch: 'b9' })], 'this-box')), woken('w'))
  // Handed while it works.
  const working = session('w', { status: 'running' })
  delete working.endedAt
  assert.deepEqual(answersFor(read([answerRom], { assignedSessions: ['w'] }), [working], 'this-box').map(a => [who([a])[0], a.hand]), [['w', true]])
  // Of several, the one that works, else the one that ended last.
  assert.deepEqual(who(answersFor(read([answerRom], { assignedSessions: ['w', 'v'] }), [session('v', { endedAt: at(15) }), session('w')], 'this-box')), ['v'])
  assert.deepEqual(who(answersFor(read([answerRom], { assignedSessions: ['w', 'v'] }), [session('v', { endedAt: at(15) }), working], 'this-box')), ['w'])
  // A call there goes to it too, rather than to a new session.
  assert.deepEqual(who(answersFor(read([said('rom', '/agent go on', 20, 'IC_call')], { assignedSessions: ['w'] }), [session('w')], 'this-box', SINCE)), ['w'])
  // Nothing works on it: nothing. Nor a session that works on another issue, or someone who cannot write to the project.
  assert.deepEqual(answersFor(read([answerRom]), [session('w')], 'this-box'), [])
  assert.deepEqual(answersFor(read([answerRom], { assignedSessions: ['other'], prs: [pr(9, { closingIssuesReferences: { nodes: [{ url: 'https://github.com/o/r/issues/1' }] } })] }), [session('w', { branch: 'b9' })], 'this-box'), [])
  // Closed, the same (#3037): #2925's follow-up, 12 minutes after it was closed, went to nobody.
  assert.deepEqual(told(answersFor(read([question, answerRom], { state: 'CLOSED' }), [session('w')], 'this-box'))[0], { ...woken('w')[0]!, text: woken('w')[0]!.text.replace(`(${url})`, `(${url}), closed`) })
  assert.deepEqual(answersFor(read([said('passer-by', 'The second one.', 20, 'IC_p', 'NONE')], { assignedSessions: ['w'] }), [session('w')], 'this-box'), [])
  // What it had before its last turn began, it has.
  assert.deepEqual(answersFor(read([said('rom', 'Old words.', 0, 'IC_old')], { assignedSessions: ['w'] }), [session('w')], 'this-box'), [])
})

test("the text of an issue as a person edited it reaches the session that works on it, while it works and once it ended, once an edit; not an agent's edit, a bot's, an outsider's text, nor an old one (#3049)", () => {
  const url = 'https://github.com/o/r/issues/3048'
  const at = (minute: number, second = 0) => `2026-12-23T20:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}Z`
  // #3048: opened at 20:03:32, read by its session at 20:04:14, a line added at 20:05:45, answered at 20:06:20 without it.
  const text = '- List of agent errors shown in the sidebar\n- Errors are also shown to the user via notifications'
  const editor = (login: string, type = 'User') => ({ __typename: type, login })
  const edited = { createdAt: at(3, 32), lastEditedAt: at(5, 45), editor: editor('rom'), body: text }
  const read = (over: Record<string, unknown> = {}) => parseThreads(answer([], [issue(3048, { ...edited, ...over })]), { agents: ['octo-agent'] })
  const ended = (over: Partial<SessionCard> = {}): SessionCard => ({ id: 'r', startedAt: at(4), turnStartedAt: at(4), endedAt: at(6, 31), status: 'done', intent: '/reply', branch: 'agent-r', caller: { host: 'this-box', for: url, runner: { host: 'this-box', for: url } }, ...over })
  const working = ended({ status: 'running' })
  delete working.endedAt
  const [handed, ...more] = answersFor(read(), [working], 'this-box')
  assert.deepEqual(more, [])
  assert.deepEqual(told([handed!]), [{ session: 'r', text: `New on issue #3048 (${url}):\n- @rom edited its text (${url}), which now reads:\n${text}\n\n${EDITED_TEXT}`, seen: ['I_3048'], by: 'rom', hand: true }])
  assert.deepEqual(handed!.owed, [{ url, said: `@rom edited the text of #3048: ${text}`, id: 'I_3048' }])
  assert.deepEqual(answersFor(read(), [ended()], 'this-box').map(a => [who([a])[0], a.text.split('\n')[0]]), [['r', `On issue #3048 (${url}), since your last turn began:`]], 'an ended session is woken')
  // Each edit once: the next one is new.
  const given: Given[] = [{ session: 'r', since: handed!.since!, keys: handed!.keys! }]
  assert.deepEqual(answersFor(read(), [ended()], 'this-box', undefined, given), [])
  assert.deepEqual(who(answersFor(read({ lastEditedAt: at(9) }), [ended()], 'this-box', undefined, given)), ['r'])
  // Made a moment before the session went on for something else, whose prompt did not have it.
  const wentOn = ended({ turnStartedAt: at(7), endedAt: at(8) })
  assert.deepEqual(who(answersFor(read({ reactionGroups: [{ content: 'EYES', createdAt: at(4) }] }), [wentOn], 'this-box')), ['r'])
  assert.deepEqual(answersFor(read(), [wentOn], 'this-box', undefined, given), [], 'it had it')
  // Never edited, or edited before it started: the session read it so.
  assert.deepEqual(answersFor(read({ lastEditedAt: null, editor: null }), [ended()], 'this-box'), [])
  assert.deepEqual(answersFor(read({ lastEditedAt: at(3, 50) }), [ended()], 'this-box'), [])
  for (const by of [editor('Octo-Agent'), editor('github-actions', 'Bot'), null]) assert.deepEqual(answersFor(read({ editor: by }), [ended()], 'this-box'), [], `edited by ${by?.login}`)
  assert.deepEqual(answersFor(read({ authorAssociation: 'NONE' }), [ended()], 'this-box'), [], "someone's who cannot write to the project")
  assert.deepEqual(answersFor(read(), [ended()], 'this-box', SINCE, [], {}, at(5, 46)), [], 'too old to wake a session')
  // A text with an agent's mark is an agent's, whoever's account edits it: no words of a person's, nor a reply of its session's, which works on no issue it only opened.
  const marked = read({ author: { login: 'octo-agent' }, body: `[@rom's session](https://box.ts.net/openagent/r)\n\n${text}\n\n🤖` })
  assert.deepEqual(marked.map(thread => [thread.calls, thread.talk, thread.replies]), [[[], [], []]])
  // Unlike a comment, a text that begins with @ and a person is no less its session's.
  assert.deepEqual(answersFor(read({ body: `@dani ${text}` }), [ended()], 'this-box').map(a => [who([a])[0], a.eyesOnly, a.owed?.length]), [['r', undefined, 1]])
  // Its caller's, while the session of their call is not started: with the call, once.
  const next = answersFor(read({ comments: { nodes: [{ ...comment('rom', '/agent go on', at(5), 'OWNER', 'IC_2'), url: `${url}#IC_2` }] } }), [], 'this-box', at(1))
  assert.deepEqual(next.map(a => [who([a])[0], a.owed?.map(line => line.id), a.text.includes(EDITED_TEXT), a.text.includes(MAYBE_NOT_FOR_YOU)]), [[`new: ${url}`, ['IC_2', 'I_3048'], true, false]])
  // One that calls the agent is a call, as before, and nothing more.
  assert.deepEqual(read({ body: '/agent do it' }).map(thread => [thread.calls.length, thread.talk.length]), [[1, 0]])
  // A comment beside it may be people talking; the edit is said apart.
  const both = answersFor(read({ comments: { nodes: [{ ...comment('rom', 'And Discord.', at(7), 'OWNER', 'IC_1'), url: `${url}#IC_1` }] } }), [ended({ intent: '/reply' })], 'this-box')
  assert.deepEqual(both.map(a => [reached(a), a.text.endsWith(`\n\n${EDITED_TEXT}\n\n${MAYBE_NOT_FOR_YOU}`)]), [[['I_3048', 'IC_1'], true]])
})

test("the text of a discussion or of an issue the agent opened, as a person edited it, reaches the session that opened it, or starts one that takes it over (#3049)", () => {
  const edit = { ...OPENED, lastEditedAt: AFTER, editor: { __typename: 'User', login: 'rom' }, body: 'Do the second one.' }
  const read = (output: unknown) => parseThreads(output, { agents: ['octo-agent'] })
  const opener = card('o', undefined, { branch: 'agent-o' })
  for (const output of [answer([], [issue(7, edit)]), answer([], [], {}, [discussion([], edit)])]) {
    const threads = read(output)
    assert.deepEqual(answersFor(threads.map(thread => ({ ...thread, opener: 'o' })), [opener], 'this-box').map(a => [who([a])[0], a.text.endsWith(EDITED_TEXT)]), [['o', true]])
    const started = answersFor(threads.map(thread => ({ ...thread, lost: { account: 'octo-agent' } })), [], 'this-box', SINCE)
    assert.deepEqual(started.map(a => [who([a])[0], a.by, a.text.includes(EDITED_TEXT), a.text.includes(MAYBE_NOT_FOR_YOU)]), [[`new: ${threads[0]!.url}`, 'rom', true, false]])
  }
})

/** A thread octo-agent opened, an issue unless said, with `comments`. */
const OPENED = { author: { login: 'octo-agent' }, authorAssociation: 'MEMBER', body: 'Left over from #1.' }
const ROM = { ...comment('rom', 'Do the second one.', AFTER, 'OWNER', 'IC_rom'), url: 'https://github.com/o/r/issues/7#IC_rom' }
const ASIDE = { ...comment('rom', '@dani your call', AFTER, 'OWNER', 'IC_aside'), url: 'https://github.com/o/r/issues/7#IC_aside' }

test("on an issue or a discussion the agent opened, open or closed, every maintainer's word reaches the session that opened it, unless another works on it (#3035)", () => {
  const read = (output: unknown) => parseThreads(output, { agents: ['octo-agent'] }).map(thread => (thread.own !== undefined ? { ...thread, opener: 'o' } : thread))
  const opener = card('o', undefined, { branch: 'agent-o' })
  const mine = issue(7, { ...OPENED, comments: { nodes: [ROM] } })
  assert.deepEqual(told(answersFor(read(answer([], [mine])), [opener], 'this-box')), [{ session: 'o', text: `On your issue #7 (https://github.com/o/r/issues/7), since your last turn began:\n- @rom commented (${ROM.url}):\nDo the second one.\n\n${MAYBE_NOT_FOR_YOU}`, seen: ['IC_rom'], by: 'rom' }])
  assert.deepEqual(who(answersFor(read(answer([], [], { issues: [{ ...mine, state: 'CLOSED' }] })), [opener], 'this-box')), ['o'], 'closed too')
  assert.deepEqual(who(answersFor(read(answer([], [], {}, [discussion([discussionComment('rom', 'Shorter please', AFTER, 'OWNER', 1)], OPENED)])), [opener], 'this-box')), ['o'], 'a discussion')
  // One session hears a word: the one that works on the issue, when there is one.
  const worked = read(answer([], [mine])).map(thread => ({ ...thread, assignedSessions: ['w'] }))
  assert.deepEqual(who(answersFor(worked, [opener, card('w', undefined, { branch: 'agent-w' })], 'this-box')), ['w'])
  // Someone else's issue is not its, nor a report the dashboard posted as the account for a person.
  const report = "_Reported by Rom (@rom), from OpenAgent's dashboard._\n\nBroken."
  assert.deepEqual(parseThreads(answer([], [issue(7), issue(8, { ...OPENED, body: report })]), { agents: ['octo-agent'] }).map(thread => thread.own), [undefined, undefined])
})

test("what a maintainer says on a thread the agent opened whose session is not found starts one that takes it over, once: not words to a person, old ones, nor with no --since (#3035)", () => {
  const url = 'https://github.com/o/r/issues/7'
  const lost = (comments: Record<string, unknown>[]) => parseThreads(answer([], [issue(7, { ...OPENED, comments: { nodes: comments } })]), { agents: ['octo-agent'] }).map(thread => ({ ...thread, lost: { account: 'octo-agent' } }))
  const [started, aside, ...more] = answersFor(lost([ROM, ASIDE]), [], 'this-box', SINCE)
  assert.deepEqual([aside?.eyesOnly, aside?.seen], [true, ['IC_aside']])
  assert.deepEqual(more, [])
  assert.deepEqual(told([started!]), [{ for: url, text: `New on your issue #7 (${url}), "Issue 7". You opened it in a session that is not found, so you take it over:\n- @rom commented (${ROM.url}):\nDo the second one.\n\n${MAYBE_NOT_FOR_YOU}`, seen: ['IC_rom'], by: 'rom', named: 'octo-agent' }])
  assert.deepEqual(started!.owed?.map(line => line.id), ['IC_rom'])
  assert.deepEqual(told(answersFor(lost([ASIDE]), [], 'this-box', SINCE)), [{ for: url, text: '', seen: ['IC_aside'], as: 'octo-agent', eyesOnly: true }], 'their 👀 alone')
  assert.deepEqual(answersFor(lost([ROM]), [], 'this-box'), [])
  assert.deepEqual(answersFor(lost([ROM]), [], 'this-box', SINCE, [], {}, '2026-10-19T11:30:00Z'), [], 'said before the time a lost thread is heard from')
  // The session that took it over hears what comes next, once the thread is closed too.
  const next = { ...ROM, id: 'IC_next', createdAt: '2026-10-19T12:00:00Z' }
  const closed = parseThreads(answer([], [], { issues: [issue(7, { ...OPENED, state: 'CLOSED', comments: { nodes: [ROM, next] } })] }), { agents: ['octo-agent'] })
  const took = forThread('t', url, { turnStartedAt: '2026-10-19T11:01:00Z', endedAt: '2026-10-19T11:05:00Z' })
  assert.deepEqual(answersFor(closed, [took], 'this-box', SINCE).map(a => [who([a])[0], reached(a)]), [['t', ['IC_next']]])
})

test("a look finds the session that opened an issue by its log, read once, and with none found starts one, unless another computer's session is linked there", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-opener-'))
  try {
    const url = 'https://github.com/o/r/issues/7'
    const later = { ...ROM, id: 'IC_later', createdAt: '2026-10-19T11:10:00Z' }
    const elsewhere = { ...comment('octo-agent', '<img alt="Claude Code"> · [@rom\'s session](https://other.example/r/2026-10-19T08-00-00-000Z)\n\nOne more.\n\n<!-- openagent -->', BEFORE, 'MEMBER', 'IC_agent'), url: `${url}#IC_agent` }
    let comments: Record<string, unknown>[] = [ROM]
    const gh: GhRunner = async args => {
      if (args[1] !== 'graphql') return 'HTTP/2.0 200 OK\n\n[]'
      if (args[3]!.startsWith('query=mutation')) return '{}'
      if (args.some(arg => arg.includes('reactions(content: EYES'))) return JSON.stringify({ data: { nodes: [] } })
      return JSON.stringify(answer([], [issue(7, { ...OPENED, comments: { nodes: comments } })]))
    }
    let read = 0
    const look = (cache: string, log: string, now = '2026-10-19T11:20:00Z') =>
      listReplies(dir, fakePlugins(), {
        gh, host: 'this-box', since: SINCE, now: () => Date.parse(now), cache: join(dir, cache), agents: () => ['octo-agent'], people: async () => ['rom'], calledAs: async (_writer, named) => named, runsAs: () => 'octo-agent', assignedSessions: async () => [],
        sessions: async () => [card('o', undefined, { branch: 'agent-o' })], dashboard: async () => 'https://box.example', owed: session => join(dir, `${session}.json`), owedFor: () => join(dir, 'for.json'),
        diary: async () => (read++, [{ kind: 'output', id: 't', text: log, at: '2026-10-19T09:00:03Z' }]),
      })
    assert.deepEqual(who(await look('a.json', url)), ['o'])
    comments = [ROM, later]
    assert.deepEqual(who(await look('a.json', url)), ['o'])
    assert.equal(read, 1, 'its log is read once')
    assert.deepEqual((await look('b.json', `${url}0`)).map(told => [who([told])[0], 'for' in told ? told.gitAccount : undefined]), [[`new: ${url}`, 'octo-agent']], 'no log names it')
    assert.deepEqual(await look('c.json', '', '2026-10-21T11:20:00Z'), [], 'words over a day old start none')
    comments = [elsewhere, ROM]
    assert.deepEqual(await look('d.json', ''), [], "another computer's")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("words of a caller go to their call's session, and a maintainer who called none to the session that works on the issue", () => {
  const url = 'https://github.com/o/r/issues/2861'
  const at = (minute: number) => `2026-12-18T16:${String(minute).padStart(2, '0')}:00Z`
  const said = (login: string, body: string, minute: number, id: string) => ({ ...comment(login, body, at(minute), 'OWNER', id), url: `${url}#${id}` })
  const threads = parseThreads(answer([], [issue(2861, { comments: { nodes: [said('brillout', '/agent what is it?', 5, 'IC_call'), said('brillout', 'More.', 20, 'IC_b'), said('rom', 'Mine.', 21, 'IC_r')] } })])).map(thread => ({ ...thread, assignedSessions: ['w'] }))
  // Brillout's call started r before w claimed the ticket and went on: w works on the issue now.
  const called: SessionCard = { id: 'r', startedAt: at(6), turnStartedAt: at(6), endedAt: at(8), status: 'done', intent: '/reply', branch: 'agent-r', caller: { host: 'this-box', for: url, runner: { host: 'this-box', for: url } } }
  const working: SessionCard = { id: 'w', startedAt: at(9), turnStartedAt: at(9), status: 'running', branch: 'agent-w', caller: { host: 'this-box', runner: { host: 'this-box' } } }
  assert.deepEqual(
    answersFor(threads, [called, working], 'this-box').map(a => [who([a])[0], reached(a)]),
    [['w', ['IC_b', 'IC_r']]],
    "the call went to the issue's last session, as a call naming none does, and so do brillout's next words; rom's too. The call came before w's turn began: w has it",
  )
  const ended: SessionCard = { ...working, status: 'done', endedAt: at(10) }
  assert.deepEqual(answersFor(threads, [called, { ...ended, endedAt: at(4) }], 'this-box').map(a => [who([a])[0], reached(a)]), [['r', ['IC_b', 'IC_r']]], 'the session that ended last')
})

test("a look hands a maintainer's word on an issue to the session the project's plugins name as working on it (Tickets: who claimed its ticket)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-working-'))
  try {
    const url = 'https://github.com/o/r/issues/2861'
    const cache = join(dir, 'look.json')
    const rom = { ...comment('rom', 'The second one.', AFTER, 'OWNER', 'IC_rom'), url: `${url}#IC_rom` }
    const gh: GhRunner = async args => {
      if (args[1] !== 'graphql') return 'HTTP/2.0 200 OK\n\n[]'
      if (args[3]!.startsWith('query=mutation')) return '{}'
      return JSON.stringify(answer([], [issue(2861, { comments: { nodes: [rom] } }), issue(1)]))
    }
    const session = card('w', undefined, { branch: 'agent-w', intent: 'Work on tickets/2026-12-18_x.md' })
    const assignedSessions = async () => [{ issue: url, agents: ['w'] }, { issue: 'https://github.com/o/r/issues/1', agents: ['someone-else'] }]
    const told = await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [session], cache, assignedSessions, agents: () => [], people: async () => [] })
    assert.deepEqual(told, [{ session: 'w', text: `On issue #2861 (${url}), since your last turn began:\n- @rom commented (${url}#IC_rom):\nThe second one.\n\n${MAYBE_NOT_FOR_YOU}`, by: 'rom', direct: true }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the session that wrote a comment, as its first line links its session; none for a comment that links none', () => {
  assert.deepEqual(sessionOfComment('🤖 *automated* · [Agent session](https://box.ts.net/openagent/2026-12-18T16-30-31-067Z)\n\nHi\n\n<!-- openagent -->'), { session: '2026-12-18T16-30-31-067Z' })
  assert.deepEqual(sessionOfComment("<img> · [Ticket](https://box.ts.net/openagent/tickets/a.md) · [@brillout's session](https://box.ts.net/session/r%201)\n\nHi"), { session: 'r 1' })
  assert.deepEqual(sessionOfComment('🤖 *automated* · Agent session\n\nHi'), {})
  assert.deepEqual(sessionOfComment('Hi\n\n[Agent session](https://box.ts.net/openagent/w)'), {}, 'only the first line says who wrote it')
})

test('the words a session is told, by their ids, for their 👀: a thread\'s text, a line comment and a review too; a red check is none', () => {
  const threads = parseThreads(
    answer([
      pr(1, {
        body: '/agent look',
        createdAt: AFTER,
        comments: { nodes: [comment('rom', '/agent First.', AFTER, 'OWNER', 'IC_1'), comment('dani', '/agent Seen before it ended.', BEFORE, 'COLLABORATOR', 'IC_0')] },
        reviews: { nodes: [{ id: 'PRR_1', author: { login: 'dani' }, authorAssociation: 'COLLABORATOR', body: '/agent One thing.', state: 'COMMENTED', submittedAt: AFTER, url: 'u-r', comments: { nodes: [{ ...comment('dani', '/agent Off by one.', AFTER, 'COLLABORATOR', 'PRRC_1'), path: 'a.ts', line: 3 }] } }] },
      }),
      pr(2, RED_CHECK),
    ]),
  )
  const answers = answersFor(threads, [card('r1', 1), card('r2', 2)], 'this-box')
  assert.deepEqual(answers.map(a => [who([a])[0], a.seen]), [['r1', ['PR_1', 'IC_1', 'PRR_1', 'PRRC_1']], ['r2', []]])
  assert.deepEqual(seenArgs(['IC_1', 'PRR_1']), ['api', 'graphql', '-f', 'query=mutation { r0: addReaction(input: { subjectId: "IC_1", content: EYES }) { clientMutationId } r1: addReaction(input: { subjectId: "PRR_1", content: EYES }) { clientMutationId } }'])
})

test("a session in the project's own folder is never woken nor handed to from GitHub, and the branches that folder was on are not read as its: a call on its pull request starts a session of its own", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-folder-'))
  try {
    const gh: GhRunner = async args => {
      if (args[1] === 'graphql' && args[3]!.startsWith('query=mutation')) return '{}'
      return args[1] === 'graphql' ? JSON.stringify(answer([pr(1, { comments: { nodes: [comment('rom', '/agent Why?', AFTER)] } })])) : 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
    }
    const inFolder = { options: { 'git-branches': { worksIn: 'folder' } } }
    const ended = card('r1', undefined, { pr: { number: 1, url: 'https://github.com/o/r/pull/1' }, caller: { host: 'this-box', runner: { host: 'this-box' }, ...inFolder } })
    const { endedAt: _ended, ...going } = card('r2', undefined)
    const working: SessionCard = { ...going, status: 'running', caller: { host: 'this-box', runner: { host: 'this-box' }, workspace: dir, ...inFolder } }
    const read: string[] = []
    const handed: string[] = []
    const told = await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [ended, working], worked: async card => (read.push(card.id), ['b1']), hand: async session => (handed.push(session.id), true), cache: join(dir, 'look.json'), since: SINCE, agents: () => [], people: async () => [], calledAs: async () => undefined })
    assert.deepEqual(who(told), ['new: https://github.com/o/r/pull/1'])
    assert.deepEqual([read, handed], [[], []])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a look asks first whether anything changed, then reads every issue and pull request in one GitHub call, in the repository the working directory is in, and puts its 👀 on what it tells; nothing to continue and no time asks GitHub nothing; GitHub that cannot answer throws', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-cache-'))
  try {
    const cache = join(dir, 'replies.json')
    const calls: string[][] = []
    const gh: GhRunner = async args => {
      calls.push(args)
      if (args[1] === 'graphql' && args[3]!.startsWith('query=mutation')) return '{}'
      return args[1] === 'graphql' ? JSON.stringify(answer([pr(1, { comments: { nodes: [comment('rom', '/agent Why?', AFTER)] } })])) : 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
    }
    const replies = await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [card('r1', 1), card('r2', 2)], cache })
    assert.deepEqual(replies, [{ session: 'r1', text: `On your pull request #1 (https://github.com/o/r/pull/1), since your last turn began:\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent Why?`, by: 'rom', direct: true }], 'the session and its words, as the scheduler reads them: how it clears one is its conversation\'s already')
    assert.deepEqual(calls.map(c => c.slice(0, 3)), [
      ['api', '--include', 'repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1'],
      ['api', '--include', 'repos/{owner}/{repo}/issues/comments?sort=updated&direction=desc&per_page=1'],
      ['api', '--include', 'repos/{owner}/{repo}/pulls/comments?sort=updated&direction=desc&per_page=1'],
      ['api', '--include', 'repos/{owner}/{repo}/actions/runs?status=failure&per_page=1'],
      repliesArgs().slice(0, 3),
      seenArgs(['C-rom']).slice(0, 3),
    ])
    assert.deepEqual(calls.at(-1), seenArgs(['C-rom']), "the 👀 as it is told, as the account sessions use: the session has none of its own")
    assert.deepEqual(repliesArgs().slice(0, 6), ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}'])

    calls.length = 0
    assert.deepEqual(await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [card('r2', 2, {}, 'other-box')], cache: join(dir, 'second.json') }), [])
    assert.deepEqual(calls, [])
    // With a time, a look is made with no session at all: a thread may call the agent.
    assert.deepEqual(who(await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [], cache: join(dir, 'third.json'), since: SINCE })), ['new: https://github.com/o/r/pull/1'])
    await assert.rejects(listReplies(dir, fakePlugins(), { gh: async () => { throw new Error('gh: not logged in') }, host: 'this-box', sessions: async () => [card('r1', 1)], cache }), /not logged in/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a 👀 is put as what came is told, as its session's account, never the account that reads; one no session took (its automation's cap held by another session) keeps it, and is handed again, though nothing changed on GitHub, as it was told, read from no GitHub, until a session takes it, with no second 👀 (vikejs/vike#3820)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-handed-'))
  try {
    const cache = join(dir, 'replies.json')
    const read: string[][] = []
    let review = 'PRRC_1'
    let etag = 'e1'
    const gh: GhRunner = async args => {
      read.push(args)
      if (args[1] === 'graphql') return JSON.stringify(answer([pr(1, { reviews: { nodes: [{ id: 'PRR_1', author: { login: 'rom' }, authorAssociation: 'MEMBER', body: '', state: 'COMMENTED', submittedAt: AFTER, url: 'u-r', comments: { nodes: [{ ...comment('rom', '/agent Could a better type drop the `!`?', AFTER, 'MEMBER', review), path: 'a.ts', line: 3 }] } }] } })]))
      // Nothing changes on GitHub after a look, unless the test says so.
      if (args.includes(`If-None-Match: W/"${etag}"`)) throw new Error('gh: HTTP 304')
      return `HTTP/2.0 200 OK\nEtag: W/"${etag}"\n\n[]`
    }
    const reacted: { as: string | undefined; args: string[] }[] = []
    const actAs = async (as: string | undefined): Promise<GhRunner> => async args => (reacted.push({ as, args }), '{}')
    const ended = card('r1', 1, { caller: { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' } } })
    let sessions = [ended]
    let now = Date.parse('2026-10-19T12:00:00Z')
    const look = () => listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache, now: () => now })

    const first = await look()
    assert.deepEqual(who(first), ['r1'])
    assert.deepEqual(reacted, [{ as: 'brillout-agent', args: seenArgs(['PRRC_1']) }], 'seen: its 👀 at once, as the account of the session it goes to')
    assert.ok(read.every(args => !args[3]?.startsWith('query=mutation')), 'the account that reads puts nothing')
    // The scheduler could not go on with it: another session holds the automation's cap. The next look, 15 seconds on, hands it again; its 👀 stays, as it is read in the end.
    now += 15_000
    read.length = 0
    reacted.length = 0
    assert.deepEqual(await look(), first)
    assert.ok(read.every(args => args[1] !== 'graphql'), 'nothing changed on GitHub: told again as it was, not read again')
    assert.deepEqual(reacted, [], 'its 👀 neither taken back nor put again')
    // A whole read, every few minutes, hands it again read anew: no second 👀.
    now += WHOLE_READ_EVERY_MS
    assert.deepEqual(await look(), first)
    assert.deepEqual(reacted, [])
    // Now it goes on: the next look hands nothing, and puts nothing.
    now += 15_000
    sessions = [{ ...ended, status: 'running' }]
    assert.deepEqual(await look(), [])
    assert.deepEqual(reacted, [])

    // One with no account of its own puts it as the account sessions use.
    const quick = join(dir, 'quick.json')
    sessions = [card('r1', 1)]
    await listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache: quick, now: () => now })
    assert.deepEqual(reacted, [{ as: undefined, args: seenArgs(['PRRC_1']) }])

    // A new word on a thread whose earlier one waits for a session: the new one gets its 👀 as it is told, the one that waits has it already.
    const held = join(dir, 'held.json')
    sessions = [ended]
    await listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache: held, now: () => now })
    now += 15_000
    await listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache: held, now: () => now })
    reacted.length = 0
    review = 'PRRC_2'
    etag = 'e2'
    now += 15_000
    await listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache: held, now: () => now })
    assert.deepEqual(reacted, [{ as: 'brillout-agent', args: seenArgs(['PRRC_2']) }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a look takes the fork this computer pushes to from origin's push address", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-fork-'))
  try {
    const gh: GhRunner = async args =>
      args[1] === 'graphql' && args[3]!.startsWith('query=mutation') ? '{}' : args[1] === 'graphql' ? JSON.stringify(answer([pr(9, { isCrossRepository: true, headRepository: { nameWithOwner: 'agent/r' }, comments: { nodes: [comment('rom', '/agent Why?', AFTER)] } })])) : 'HTTP/2.0 200 OK\n\n[]'
    const git = async (args: string[]) => (args.includes('--push') ? 'https://github.com/agent/r.git\n' : 'https://github.com/o/r.git\n')
    assert.deepEqual(who(await listReplies(dir, fakePlugins(), { gh, git, host: 'this-box', sessions: async () => [card('r9', 9)], cache: join(dir, 'replies.json') })), ['r9'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("on a computer shared by a team, a new session is whoever called first's and works as their agent account, its 👀 put as that account as it is told; a writer with no account, as the project's agent", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-team-'))
  try {
    const calls = [comment('dani', '/agent first', AFTER, 'COLLABORATOR', 'C-1'), comment('brillout', '/agent fix it', '2026-10-19T11:05:00Z', 'OWNER', 'C-2')]
    const written: string[][] = []
    const gh: GhRunner = async args => {
      if (args[1] === 'graphql' && args[3]!.startsWith('query=mutation')) return (written.push(args), '{}')
      if (args[1] === 'graphql') return JSON.stringify(answer([], [issue(5, { comments: { nodes: calls } }), issue(6, { comments: { nodes: [comment('jo', '/agent help', AFTER, 'COLLABORATOR', 'C-3')] } })]))
      if (args.includes('-f')) written.push(args)
      return 'HTTP/2.0 200 OK\n\n[]'
    }
    const reacted: { as: string | undefined; args: string[] }[] = []
    const actAs = async (as: string | undefined): Promise<GhRunner> => async args => (reacted.push({ as, args }), '{}')
    const accounts: Record<string, string | undefined> = { brillout: 'brillout-agent', dani: 'dani-agent' }
    const asked: string[] = []
    let sessions: SessionCard[] = []
    const cache = join(dir, 'look.json')
    const look = () => listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache, since: SINCE, people: async () => ['brillout', 'dani', 'jo'], calledAs: async writer => (asked.push(writer), accounts[writer]) })
    const first = await look()
    assert.deepEqual(asked, ['dani', 'jo'], 'the first call’s writer: dani on #5, before brillout')
    assert.deepEqual(first.map(one => ('for' in one ? [one.for, one.gitAccount, one.by] : [])), [['https://github.com/o/r/issues/5', 'dani-agent', 'dani'], ['https://github.com/o/r/issues/6', undefined, 'jo']])
    assert.deepEqual(written, [], 'nothing put as the account that reads')
    assert.deepEqual(reacted, [{ as: 'dani-agent', args: seenArgs(['C-1', 'C-2']) }, { as: undefined, args: seenArgs(['C-3']) }], "each call's 👀 as it is told, as the account its session will work as: #6's, with none, as the account sessions use")
    // The scheduler started the session for #5, and none for #6: each keeps its 👀, put once.
    const url = 'https://github.com/o/r/issues/5'
    sessions = [forThread('r5', url, { status: 'running', caller: { host: 'this-box', for: url, gitAccount: 'Dani-Agent', runner: { host: 'this-box', for: url } } })]
    reacted.length = 0
    await look()
    assert.deepEqual(reacted, [])
    assert.deepEqual(written, [])
    // Once jo added an account, their call starts a session as it.
    accounts['jo'] = 'jo-agent'
    assert.deepEqual((await look()).map(one => ('for' in one ? [one.for, one.gitAccount] : [])), [['https://github.com/o/r/issues/6', 'jo-agent']])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("the scheduler is told a comment or a review of a person is a direct instruction, also beside a red check, and one still open as its session ended; a red check, a merge and a push alone are none (#3468)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-direct-'))
  try {
    const pushed = { recent: { nodes: [commit(4, 'aaa0001', 'rom', AFTER)] } }
    const review = { id: 'R_3', author: { login: 'rom' }, authorAssociation: 'OWNER', body: 'Rename it.', state: 'CHANGES_REQUESTED', submittedAt: AFTER, url: 'u-r', comments: { nodes: [] } }
    const open = [pr(1, RED_CHECK), pr(2, { ...RED_CHECK, comments: { nodes: [comment('rom', 'ok', AFTER)] } }), pr(3, { reviews: { nodes: [review] } }), pr(4, pushed)]
    const merged: Record<string, unknown>[] = []
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? 'HTTP/2.0 200 OK\n\n[]' : args[3]!.startsWith('query=mutation') ? '{}' : JSON.stringify(answer(open, [], { prs: merged })))
    const sessions = [1, 2, 3, 4, 5].map(n => card(`r${n}`, n))
    const look = async (now: string) => (await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => sessions, cache: join(dir, 'look.json'), now: () => Date.parse(now), agents: () => [], people: async () => ['rom'] })).map(one => [who([one])[0], one.direct]).sort()
    const told4 = [['r1', undefined], ['r2', true], ['r3', true], ['r4', undefined]]
    assert.deepEqual(await look('2026-10-19T12:00:00Z'), told4)
    merged.push(pr(5, { state: 'MERGED', mergedAt: '2026-10-19T12:01:00Z', mergedBy: { login: 'rom' }, autoMergeRequest: null }))
    assert.deepEqual(await look('2026-10-19T12:02:00Z'), [...told4, ['r5', undefined]], 'told again while no session took it, and the merge')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("an agent's pull request wakes its session for a red check, a conflict, pushed commits and its merge, each unless a person unticked its box, and once ticked again, from then on; a person's words always do; a change of a box is seen at the next look (#3467)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-auto-'))
  try {
    const conflict = { mergeable: 'CONFLICTING', baseRef: { name: 'main', target: { committedDate: AFTER } } }
    const open = [pr(1, { ...RED_CHECK, comments: { nodes: [comment('rom', 'Why?', AFTER)] } }), pr(2, RED_CHECK), pr(3, conflict), pr(4, { recent: { nodes: [commit(4, 'aaa0001', 'rom', AFTER)] } })]
    const merged = [pr(5, { state: 'MERGED', mergedAt: AFTER, mergedBy: { login: 'rom' }, autoMergeRequest: null })]
    let whole = 0
    const gh: GhRunner = async args => {
      if (args[1] !== 'graphql') return 'HTTP/2.0 200 OK\n\n[]'
      if (args[3]!.startsWith('query=mutation')) return '{}'
      if (args.some(arg => arg.startsWith('issues='))) whole++
      return JSON.stringify(answer(open, [], { prs: merged }))
    }
    let followUps: Boxes<FollowUp> = {}
    const look = async (cache: string, now = '2026-10-19T12:00:00Z') => {
      const sessions = [1, 2, 3, 4, 5].map(n => card(`r${n}`, n))
      await writeFile(join(dir, cache), JSON.stringify({ etags: {}, mergesFrom: Date.parse(BEFORE) }), { flag: 'wx' }).catch(() => {})
      return (await listReplies(dir, fakePlugins(), { followUps: async () => followUps, gh, host: 'this-box', sessions: async () => sessions, cache: join(dir, cache), now: () => Date.parse(now), agents: () => [], people: async () => ['rom'] })).map(one => `${who([one])[0]} ${/The check/.test(one.text) ? 'check' : ''}`.trim()).sort()
    }
    assert.deepEqual(await look('b.json'), ['r1 check', 'r2 check', 'r3', 'r4', 'r5'])
    followUps = { checks: false, commits: false }
    assert.deepEqual(await look('b.json'), ['r1', 'r3', 'r5'], 'what waited for its session is told no more')
    followUps = { conflicts: false, merges: false }
    assert.deepEqual(await look('b.json'), ['r1 check', 'r2 check', 'r4'])
    followUps = { checks: false, conflicts: false, commits: false, merges: false }
    assert.deepEqual(await look('b.json'), ['r1'], 'the comment alone, with no word of the red check')
    const again = '2026-10-19T11:30:00Z'
    followUps = { checks: again, conflicts: again, commits: again, merges: again }
    assert.deepEqual(await look('b.json'), ['r1'], 'what came before its box was ticked again wakes nobody')
    assert.ok(whole >= 4)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("outside Team mode a new session works as the account sessions use: the check names none; it is whoever called's, as its guest unless they are this computer's person", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-solo-'))
  try {
    const gh: GhRunner = async args => (args[1] === 'graphql' && args[3]!.startsWith('query=mutation') ? '{}' : args[1] === 'graphql' ? JSON.stringify(answer([], [issue(5, { body: '/agent add a README', createdAt: AFTER })])) : 'HTTP/2.0 200 OK\n\n[]')
    const look = (people: string[]) => listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [], cache: join(dir, `look-${people.length}.json`), since: SINCE, people: async () => people, calledAs: async () => undefined })
    const told = { for: 'https://github.com/o/r/issues/5', text: 'You are called on issue #5 (https://github.com/o/r/issues/5), "Issue 5":\n- @rom opened it (https://github.com/o/r/issues/5):\n/agent add a README', by: 'rom', direct: true }
    assert.deepEqual(await look(['rom']), [told])
    assert.deepEqual(await look(['suleimansh', 'other']), [{ ...told, guest: true }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('when nothing changed, a look reads nothing more, but for the whole read every five minutes; a change, or a failed workflow run, is read at once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-cache-'))
  try {
    const cache = join(dir, 'replies.json')
    /** What GitHub says changed, of the cheap questions' addresses. */
    let changed = (_path: string) => true
    const calls: string[][] = []
    const gh: GhRunner = async args => {
      calls.push(args)
      // Nothing new for the session: nothing handed, which a look would read again.
      if (args[1] === 'graphql') return JSON.stringify(answer([pr(1, { comments: { nodes: [comment('rom', '/agent Why?', BEFORE)] } })]))
      if (!changed(args.at(-1)!) && args.includes('If-None-Match: W/"e1"')) throw new Error('gh: HTTP 304')
      return 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
    }
    let now = 1_000_000
    const look = () => listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [card('r1', 1)], cache, now: () => now })
    await look()
    assert.equal(calls.at(-1)?.[1], 'graphql', 'the first look reads it all')
    changed = () => false
    calls.length = 0
    now += 15_000
    assert.deepEqual(await look(), [], 'nothing changed: nothing read')
    assert.deepEqual(calls.map(c => c[1]), ['--include', '--include', '--include', '--include'], 'four free questions, each with the answer it last had')
    assert.ok(calls.every(c => c.includes('If-None-Match: W/"e1"')))
    now += WHOLE_READ_EVERY_MS - 15_000 - 1
    calls.length = 0
    await look()
    assert.ok(calls.every(c => c[1] !== 'graphql'), 'nearly five minutes on: nothing read yet')
    now += 1
    await look()
    assert.equal(calls.at(-1)?.[1], 'graphql', 'five minutes on: the whole read, for conflicts and checks of no workflow')
    assert.equal(WHOLE_READ_EVERY_MS, 5 * 60_000)
    changed = path => path.includes('/comments?')
    now += 5_000
    calls.length = 0
    await look()
    assert.equal(calls.at(-1)?.[1], 'graphql', 'a change is read at once')
    changed = path => path.includes('/actions/runs?status=failure')
    now += 5_000
    calls.length = 0
    await look()
    assert.equal(calls.at(-1)?.[1], 'graphql', 'a workflow run that failed is read at once: its pull request may be the session\'s')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a read asks for ten more open issues, and open pull requests, than the read before found, up to 50: GitHub charges it by what it asks for', async () => {
  const sizes = (args: string[]) => args.filter(arg => /^(issues|prs)=/.test(arg))
  assert.deepEqual(sizes(repliesArgs()), ['issues=50', 'prs=50'], 'none known: all it may')
  assert.deepEqual(sizes(repliesArgs({ issues: 3, prs: 0 })), ['issues=13', 'prs=10'])
  assert.deepEqual(sizes(repliesArgs({ issues: 45, prs: 40 })), ['issues=50', 'prs=50'])
  assert.equal(OPEN_SLACK, 10)
  const dir = await mkdtemp(join(tmpdir(), 'replies-sizes-'))
  try {
    const asked: string[][] = []
    const gh: GhRunner = async args => {
      if (args[1] !== 'graphql') return 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
      asked.push(sizes(args))
      const read = answer([pr(1)]) as { data: { repository: Record<string, { nodes: unknown[]; totalCount?: number }> } }
      read.data.repository['issues']!.totalCount = 2
      read.data.repository['pullRequests']!.totalCount = 1
      return JSON.stringify(read)
    }
    const look = () => listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [card('r1', 1)], cache: join(dir, 'replies.json') })
    await look()
    await look()
    assert.deepEqual(asked, [['issues=50', 'prs=50'], ['issues=12', 'prs=11']])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a removed project's looks are forgotten: the caches in its clone's .git, the replies' and the new issues', and the folder once nothing else is in it", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-forget-'))
  try {
    const kept = join(dir, '.git', 'openagent')
    await mkdir(kept, { recursive: true })
    await writeFile(join(kept, 'replies.json'), '{}')
    await writeFile(join(kept, 'issues.json'), '{}')
    await forgetLooks(dir)
    assert.equal(await stat(kept).then(() => true, () => false), false, 'the folder went with the cache')
    await mkdir(kept, { recursive: true })
    await writeFile(join(kept, 'replies.json'), '{}')
    await writeFile(join(kept, 'other.json'), '{}')
    await forgetLooks(dir)
    assert.deepEqual(await readdir(kept), ['other.json'], "what is not the check's stays")
    await forgetLooks(join(dir, 'no-clone'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("on the agent's own pull request, every maintainer's comment, review and line comment since its session ended wakes it with no /agent, all in one wake, oldest first; never a passer-by's, an agent's, its own text, or what came before it ended", () => {
  const threads = parseThreads(
    answer([
      pr(3820, {
        author: { login: 'brillout-agent' },
        authorAssociation: 'MEMBER',
        body: 'Adds the option. Edited after it ended.',
        lastEditedAt: AFTER,
        comments: {
          nodes: [
            comment('rom', 'Seen before it ended.', BEFORE, 'MEMBER', 'IC_0'),
            comment('passer-by', 'Nice!', AFTER, 'NONE', 'IC_1'),
            comment('brillout-agent', '<logo> opus-5-5\n\nDone.\n\n<!-- openagent -->', AFTER, 'MEMBER', 'IC_2'),
            comment('rom', '🤖 *automated*\nPosted by an agent.', AFTER, 'MEMBER', 'IC_3'),
            comment('rom', 'Thanks, one more thing below.', '2026-10-19T12:00:00Z', 'MEMBER', 'IC_4'),
          ],
        },
        reviews: {
          nodes: [
            {
              id: 'PRR_1',
              author: { login: 'rom' },
              authorAssociation: 'MEMBER',
              body: 'Mostly good.',
              state: 'COMMENTED',
              submittedAt: AFTER,
              url: 'u-review',
              comments: { nodes: [{ ...comment('rom', 'Suggestion: use `satisfies` here.', AFTER, 'MEMBER', 'PRRC_1'), path: 'src/a.ts', line: 7, url: 'https://github.com/o/r/pull/3820#discussion_r1' }] },
            },
          ],
        },
      }),
    ]),
  )
  assert.deepEqual(told(answersFor(threads, [card('r1', 3820)], 'this-box')), [
    {
      session: 'r1',
      text: [
        'On your pull request #3820 (https://github.com/o/r/pull/3820), since your last turn began:',
        '- @rom reviewed (u-review):\nMostly good.',
        '- @rom on src/a.ts line 7 (https://github.com/o/r/pull/3820#discussion_r1):\nSuggestion: use `satisfies` here.',
        '- @rom commented (https://github.com/o/r/pull/1#c-rom):\nThanks, one more thing below.',
      ].join('\n'),
      seen: ['PRR_1', 'PRRC_1', 'IC_4'],
      by: 'rom',
    },
  ])
  assert.deepEqual(answersFor(threads, [card('r1', 3820)], 'this-box', SINCE).length, 1, 'with a time too, it continues the session, starts none')
  assert.deepEqual(answersFor(threads, [], 'this-box', SINCE), [], 'no session made its branch: no call, no new session')
})

test("a session with no project that worked on a copy of the project is the session of the pull request its record names as its copy's: every maintainer's word on it wakes it, as on a session's own (vikejs/vike#3827)", () => {
  // From the fork this computer's agent pushed to by a remote of its own: no branch of the project's, a fork's.
  const threads = parseThreads(
    answer([
      pr(3827, { isCrossRepository: true, headRepository: { nameWithOwner: 'brillout-agent/r' }, comments: { nodes: [comment('rom', 'Please also handle the server side.', AFTER, 'MEMBER', 'IC_1')] } }),
      pr(3828, { comments: { nodes: [comment('rom', 'Not yours.', AFTER, 'MEMBER', 'IC_2')] } }),
    ]),
  )
  const session = card('s1', undefined, { caller: { host: 'this-box', runner: { host: 'this-box' }, copyPrs: [{ repo: 'r', number: 3827, url: 'https://github.com/o/r/pull/3827' }] } })
  assert.deepEqual(told(answersFor(threads, [session], 'this-box')), [
    {
      session: 's1',
      text: ['On your pull request #3827 (https://github.com/o/r/pull/3827), since your last turn began:', '- @rom commented (https://github.com/o/r/pull/1#c-rom):\nPlease also handle the server side.'].join('\n'),
      seen: ['IC_1'],
      by: 'rom',
    },
  ])
})

/** The session r1, of suleimansh-agent, on its own pull request #2802, and on the issue #2597 it commented on; what it is told for `bodies`, suleimansh's and brillout's account. */
const PERSONS = { agents: ['suleimansh-agent'], people: ['suleimansh', 'brillout'] }
const onIts = (kind: 'pull request' | 'issue', bodies: string[], over: Partial<SessionCard> = {}, login = 'suleimansh-agent', given: Given[] = []) => {
  const words = bodies.map((body, i) => comment('brillout', body, AFTER, 'MEMBER', `IC_${i + 1}`))
  const its = { ...comment('suleimansh-agent', '[Agent session](https://x/openagent/r1)\n\nHere is a mock.\n\n<!-- openagent -->', BEFORE, 'COLLABORATOR', 'IC_mock') }
  const read = kind === 'issue' ? answer([], [issue(2597, { comments: { nodes: [its, ...words] } })]) : answer([pr(2802, { comments: { nodes: words } })])
  return answersFor(parseThreads(read, PERSONS), [card('r1', kind === 'issue' ? undefined : 2802, { ...over, caller: { host: 'this-box', runner: { host: 'this-box' }, gitAccount: login } })], 'this-box', undefined, given, { people: PERSONS.people })
}

test("words that begin with @ and a person are for that person, on an issue as on the session's own pull request: they wake no ended session, and a working one has them as context, owed nothing; they get their 👀 all the same (#2597, #2803, #2932)", () => {
  const body = '@suleimansh Is there a version of this lingering around? We can merge a non-perfect solution for now.'
  for (const kind of ['issue', 'pull request'] as const) {
    assert.deepEqual(told(onIts(kind, [body])), [{ session: 'r1', text: '', seen: ['IC_1'], as: 'suleimansh-agent', eyesOnly: true }], `${kind}: no session is woken, the words get their 👀`)
    const [handed, ...more] = onIts(kind, [body], { status: 'running', startedAt: BEFORE })
    assert.deepEqual(more, [])
    assert.ok(handed!.text.endsWith(`${body}\n\n${ADDRESSED_TO_OTHERS}`), `${kind}: told as context, and nothing else`)
    assert.deepEqual([handed!.seen, handed!.owed, handed!.hand, reached(handed!)], [['IC_1'], undefined, true, ['IC_1']], `${kind}: 👀, owed nothing, handed once`)
  }
})

test('words written to a person come as context with what wakes the session next: all get 👀, only the others are owed', () => {
  for (const kind of ['issue', 'pull request'] as const) {
    const [woken, ...more] = onIts(kind, ['@suleimansh Shall we land it?', 'Please rename it.'])
    assert.deepEqual(more, [])
    assert.match(woken!.text, /@suleimansh Shall we land it\?\n- @brillout commented .*\nPlease rename it\./)
    assert.ok(woken!.text.endsWith(ADDRESSED_TO_OTHERS))
    assert.equal(woken!.text.includes(MAYBE_NOT_FOR_YOU), kind === 'issue')
    assert.deepEqual([woken!.seen, woken!.owed?.map(o => o.id), reached(woken!)], [['IC_1', 'IC_2'], ['IC_2'], ['IC_1', 'IC_2']])
    assert.deepEqual(onIts(kind, ['@suleimansh Shall we land it?', 'Please rename it.'], {}, 'suleimansh-agent', [{ session: 'r1', since: woken!.since!, keys: woken!.keys! }]), [], 'each once')
  }
})

test('who words are written to: the login they begin with, after a quote too; a call of the agent, a name further on, a team and a package are no person they are written to', () => {
  const wakes = (body: string, login?: string) => onIts('pull request', [body], {}, login).filter(answer => !answer.eyesOnly).length === 1
  for (const body of ['@brillout: landing it?', '  @Suleimansh what do you think?', '> Which one?\n> A or B?\n\n@suleimansh B I think', '@rom-agent rename it.']) assert.equal(wakes(body), false, body)
  for (const body of ['Please rename it.', 'Thanks @brillout, landing it.', '@suleimansh-agent rename it.', '@Suleimansh-Agent: rename it.', '@suleimansh I let @suleimansh-agent fix it.', '@suleimansh fine. /agent fix it', '@openagt/plugins does not build.', '> @suleimansh B?\n\nYes, do B.']) assert.equal(wakes(body), true, body)
  // A session that works as the person's own account: an @ of it names the person all the same (#2665).
  assert.equal(wakes('@suleimansh what do you think?', 'suleimansh'), false)
})

test("words written to a person on an ended session's thread get its account's 👀 at once, and once, though they wake it for nothing: with what wakes it next, the rest get theirs (#2932)", async () => {
  // #2932: Rom's "@suleimansh I'll let you merge this" on the agent's pull request got no 👀, and looked missed.
  const dir = await mkdtemp(join(tmpdir(), 'replies-eyes-to-person-'))
  try {
    let etag = 0
    const words = [comment('brillout', "@suleimansh I'll let you merge this.", AFTER, 'OWNER', 'IC_1')]
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]` : JSON.stringify(answer([pr(2932, { comments: { nodes: words } })])))
    const reacted: { as: string | undefined; ids: string[] }[] = []
    const actAs = async (as: string | undefined): Promise<GhRunner> => async args => (reacted.push({ as, ids: [...args[3]!.matchAll(/subjectId: "([^"]+)"/g)].map(m => m[1]!) }), '{}')
    const sessions = [card('r1', 2932, { caller: { host: 'this-box', runner: { host: 'this-box' }, gitAccount: 'suleimansh-agent' } })]
    let clock = Date.parse(AFTER) + 60_000
    const look = () => listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache: join(dir, 'replies.json'), now: () => clock, people: async () => PERSONS.people, agents: () => PERSONS.agents, runsAs: () => undefined })
    assert.deepEqual(await look(), [], 'it wakes no session')
    assert.deepEqual(reacted, [{ as: 'suleimansh-agent', ids: ['IC_1'] }])
    assert.deepEqual(await readOwed(owedPath(dir, 'r1')), [], 'owed nothing')
    clock += WHOLE_READ_EVERY_MS
    assert.deepEqual(await look(), [])
    assert.equal(reacted.length, 1, 'its 👀 once')
    words.push(comment('brillout', 'Please rename it.', AFTER, 'OWNER', 'IC_2'))
    clock += WHOLE_READ_EVERY_MS
    assert.deepEqual(who(await look()), ['r1'], 'woken by the next')
    assert.deepEqual(reacted.slice(1), [{ as: 'suleimansh-agent', ids: ['IC_2'] }])
    assert.deepEqual((await readOwed(owedPath(dir, 'r1'))).map(line => line.id), ['IC_2'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a word that lands on the session's own pull request while its turn works wakes it once that turn ends; what came before the turn began, it was handed or left, and wakes it no more (vikejs/vike#3841)", () => {
  // The comment that woke its second turn came before that turn began.
  const threads = parseThreads(
    answer([
      pr(3841, {
        comments: { nodes: [comment('brillout', 'Use the helper.', '2026-12-06T15:05:00Z', 'OWNER', 'IC_1')] },
        reviews: {
          nodes: [
            {
              id: 'PRR_1',
              author: { login: 'brillout' },
              authorAssociation: 'OWNER',
              body: '',
              state: 'COMMENTED',
              submittedAt: '2026-12-06T15:18:34Z',
              url: 'u-review',
              comments: { nodes: [{ ...comment('brillout', "Why? Let's remove?", '2026-12-06T15:18:34Z', 'OWNER', 'PRRC_1'), path: 'src/a.ts', line: 3, url: 'https://github.com/o/r/pull/3841#discussion_r1' }] },
            },
          ],
        },
      }),
    ]),
  )
  // It began at 14:00, and its last turn worked from 15:12 to 15:20.
  const turn = (startedAt: string, endedAt: string): SessionCard => card('r1', 3841, { startedAt: '2026-12-06T14:00:00.000Z', turnStartedAt: startedAt, endedAt })
  assert.deepEqual(told(answersFor(threads, [turn('2026-12-06T15:12:00.000Z', '2026-12-06T15:20:00.000Z')], 'this-box')), [
    {
      session: 'r1',
      text: ["On your pull request #3841 (https://github.com/o/r/pull/3841), since your last turn began:", "- @brillout on src/a.ts line 3 (https://github.com/o/r/pull/3841#discussion_r1):\nWhy? Let's remove?"].join('\n'),
      seen: ['PRRC_1'],
      by: 'brillout',
    },
  ])
  assert.deepEqual(answersFor(threads, [turn('2026-12-06T15:20:10.000Z', '2026-12-06T15:30:00.000Z')], 'this-box'), [], 'the turn it woke was handed it: nothing wakes the session twice')
  assert.deepEqual(answersFor(threads, [card('r1', 3841, { startedAt: '2026-12-06T14:00:00.000Z', endedAt: '2026-12-06T15:20:00.000Z' })], 'this-box'), [], 'a record that says no turn counts from its end')
})

test("what lands on a working session's thread is handed to it at once, in its turn under way, each thing once, as its account's 👀, and its comments are owed; once the session ended nothing of it is handed again, and what came after a hand and before the turn it woke is handed then, not lost (vikejs/vike#3841)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-hand-'))
  try {
    const cache = join(dir, 'replies.json')
    const lineComment = (id: string, body: string, at: string) => ({ ...comment('brillout', body, at, 'OWNER', id), path: 'src/a.ts', line: 3, url: `https://github.com/o/r/pull/3841#discussion_${id}` })
    const said: Record<string, unknown>[] = []
    let red: string | undefined
    let etag = 0
    const gh: GhRunner = async args => {
      if (args[1] !== 'graphql') return `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]`
      const checks = red !== undefined ? { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', completedAt: red, detailsUrl: 'u-test' }] } } } }] } } : {}
      return JSON.stringify(answer([pr(3841, { reviews: { nodes: [{ id: 'PRR_1', author: { login: 'brillout' }, authorAssociation: 'OWNER', body: '', state: 'COMMENTED', submittedAt: '2026-12-06T15:00:00Z', url: 'u-r', comments: { nodes: said } }] }, ...checks })]))
    }
    const reacted: { as: string | undefined; ids: string[] }[] = []
    const actAs = async (as: string | undefined): Promise<GhRunner> => async args => (reacted.push({ as, ids: [...args[3]!.matchAll(/subjectId: "([^"]+)"/g)].map(m => m[1]!) }), '{}')
    const queued: { session: string; message: { text: string; id: string; later?: true }; now: boolean }[] = []
    let takes = true
    const hand = async (session: SessionCard, message: { text: string; id: string; later?: true }, now: boolean) => (takes && queued.push({ session: session.id, message, now }), takes)
    const caller = { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' } }
    // Its turn began at 15:12 and works on.
    const working = (turnStartedAt: string): SessionCard => ({ id: 'r1', startedAt: '2026-12-06T14:00:00.000Z', turnStartedAt, status: 'running', branch: 'b3841', caller })
    const ended = (turnStartedAt: string, endedAt: string): SessionCard => ({ ...working(turnStartedAt), status: 'done', endedAt })
    let sessions = [working('2026-12-06T15:12:00.000Z')]
    let clock = Date.parse('2026-12-06T15:18:40Z')
    const look = () => listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache, hand, now: () => clock })
    const texts = () => queued.map(q => q.message.text)
    const PR = 'New on your pull request #3841 (https://github.com/o/r/pull/3841):'
    const url = (id: string) => `https://github.com/o/r/pull/3841#discussion_${id}`
    const owed = async () => (await readOwed(owedPath(dir, 'r1'))).map(line => `${line.url.slice(-2)}${line.done ? ' done' : ''}${line.woken ? ' woken' : ''}`)
    /** The agent's reply in the thread of the line comment `to`, as its account, posted with OpenAgent's mark. */
    const agentReply = (id: string, body: string, at: string, to: string) => ({ id, author: { login: 'brillout-agent' }, authorAssociation: 'NONE', body: `${body}\n\n<!-- openagent -->`, createdAt: at, url: url(id), path: 'src/a.ts', line: 3, replyTo: { url: url(to) } })

    // Asked before the turn began: the turn's prompt had it. Asked at 15:18:34, while it works: handed at once, with a check that turned red meanwhile.
    said.push(lineComment('r0', 'Use the helper.', '2026-12-06T15:05:00Z'), lineComment('r1', "Why? Let's remove?", '2026-12-06T15:18:34Z'))
    red = '2026-12-06T15:15:00Z'
    assert.deepEqual(await look(), [], 'the scheduler is told nothing: the session has it')
    assert.deepEqual(texts(), [[PR, '- The check "test" failed (u-test).', `- @brillout on src/a.ts line 3 (${url('r1')}):\nWhy? Let's remove?`].join('\n')])
    assert.equal(queued[0]!.session, 'r1')
    assert.equal(queued[0]!.message.later, undefined, 'a message for the turn under way, not one for after it')
    assert.equal(queued[0]!.now, true, 'read now, whatever command the agent waits on: its writer waits for the 🚀 (#3056)')
    assert.match(queued[0]!.message.id, /^github-/)
    assert.deepEqual((queued[0]!.message as { by?: unknown }).by, { openagent: 'scheduler', automation: 'reply' }, "the reply automation's (a red check with the comment: nobody's alone): the page names its command")
    assert.deepEqual(reacted, [{ as: 'brillout-agent', ids: ['r1'] }], "its 👀, as the session's account")
    assert.deepEqual(await readOwed(owedPath(dir, 'r1')), [{ url: url('r1'), said: "@brillout on #3841, src/a.ts line 3: Why? Let's remove?", id: 'r1', handed: '2026-12-06T15:18:40.000Z' }], 'the comment is owed, with its id on GitHub for its 🚀; the red check is not')

    // Nothing new: nothing handed again. A second word: only it is handed.
    clock = Date.parse('2026-12-06T15:19:00Z')
    assert.deepEqual(await look(), [])
    assert.equal(queued.length, 1)
    said.push(lineComment('r2', 'And rename it.', '2026-12-06T15:19:10Z'))
    clock = Date.parse('2026-12-06T15:19:15Z')
    await look()
    assert.deepEqual(texts().slice(1), [[PR, `- @brillout on src/a.ts line 3 (${url('r2')}):\nAnd rename it.`].join('\n')])
    assert.deepEqual(await owed(), ['r1', 'r2'])

    // A check that turned red, alone: nobody waits for its answer, so it is read once the command the agent waits on ended.
    red = '2026-12-06T15:19:20Z'
    clock = Date.parse('2026-12-06T15:19:25Z')
    await look()
    assert.deepEqual(queued.slice(2).map(({ message, now }) => [message.text, now]), [[[PR, '- The check "test" failed (u-test).'].join('\n'), false]])

    // The agent answered both in their threads, as its account: both are cleared. Its turn ended at 15:20 with all of it
    // given and answered: nothing is handed, the red check it may have chosen to leave neither.
    said.push(agentReply('a1', 'Removed.', '2026-12-06T15:19:30Z', 'r1'), agentReply('a2', 'Renamed.', '2026-12-06T15:19:40Z', 'r2'))
    sessions = [ended('2026-12-06T15:12:00.000Z', '2026-12-06T15:20:00.000Z')]
    clock = Date.parse('2026-12-06T15:20:30Z')
    assert.deepEqual(await look(), [])
    assert.deepEqual(await owed(), ['r1 done', 'r2 done'])
    assert.equal((await readOwed(owedPath(dir, 'r1')))[0]!.done?.how, url('a1'), 'cleared by the reply that answered it')

    // A word after it ended is handed, as before. One that lands after that hand and before the turn it woke begins is
    // handed to that turn, not lost.
    said.push(lineComment('r3', 'Ping.', '2026-12-06T15:25:00Z'))
    clock = Date.parse('2026-12-06T15:25:10Z')
    assert.deepEqual(who(await look()), ['r1'])
    assert.deepEqual(await owed(), ['r1 done', 'r2 done', 'r3'], 'owed as it is handed: the session may answer it before a look sees it took it (ticket-platform#18)')
    said.push(lineComment('r4', 'One more.', '2026-12-06T15:25:30Z'))
    sessions = [working('2026-12-06T15:25:40.000Z')]
    clock = Date.parse('2026-12-06T15:25:50Z')
    assert.deepEqual(await look(), [])
    assert.deepEqual(texts().slice(3), [[PR, `- @brillout on src/a.ts line 3 (${url('r4')}):\nOne more.`].join('\n')], 'the handed word is not handed again')
    assert.deepEqual(await owed(), ['r1 done', 'r2 done', 'r3', 'r4'])

    // A session that ended as its words came does not have them: they are handed at the next look, once it ended. It ended
    // with two comments open: the same wake reminds it of them.
    takes = false
    said.push(lineComment('r5', 'Last one.', '2026-12-06T15:27:00Z'))
    clock = Date.parse('2026-12-06T15:27:02Z')
    assert.deepEqual(await look(), [])
    takes = true
    sessions = [ended('2026-12-06T15:25:40.000Z', '2026-12-06T15:27:05.000Z')]
    clock = Date.parse('2026-12-06T15:27:10Z')
    assert.deepEqual((await look()).map(a => a.text), [
      [
        'On your pull request #3841 (https://github.com/o/r/pull/3841), since your last turn began:',
        `- @brillout on src/a.ts line 3 (${url('r5')}):\nLast one.`,
        '',
        'On GitHub, you were handed these and have not cleared them:',
        `- @brillout on #3841, src/a.ts line 3: Ping. (${url('r3')})`,
        `- @brillout on #3841, src/a.ts line 3: One more. (${url('r4')})`,
      ].join('\n'),
    ])

    // It goes on with them: the new one is owed, the two it was woken for are marked so. It ends again with all three
    // open: it is woken for the new one alone, never twice for a comment.
    sessions = [working('2026-12-06T15:27:20.000Z')]
    clock = Date.parse('2026-12-06T15:27:30Z')
    assert.deepEqual(await look(), [])
    assert.deepEqual(await owed(), ['r1 done', 'r2 done', 'r3 woken', 'r4 woken', 'r5'])
    sessions = [ended('2026-12-06T15:27:20.000Z', '2026-12-06T15:30:00.000Z')]
    clock = Date.parse('2026-12-06T15:30:10Z')
    assert.deepEqual((await look()).map(a => [a.text, a.direct]), [[['On GitHub, you were handed these and have not cleared them:', `- @brillout on #3841, src/a.ts line 3: Last one. (${url('r5')})`].join('\n'), true]], "a person's words still: a direct instruction")
    sessions = [working('2026-12-06T15:30:20.000Z')]
    clock = Date.parse('2026-12-06T15:30:30Z')
    await look()
    sessions = [ended('2026-12-06T15:30:20.000Z', '2026-12-06T15:31:00.000Z')]
    clock = Date.parse('2026-12-06T15:31:10Z')
    assert.deepEqual(await look(), [], 'each open comment woke it once: it is only shown on its page now')
    assert.deepEqual(await owed(), ['r1 done', 'r2 done', 'r3 woken', 'r4 woken', 'r5 woken'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a wake whose leg failed before the agent did anything (Claude Code refused the account) is given back, and the session woken again, three times at most; one that reached the agent is spent (#3014)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-missed-'))
  try {
    const url = 'https://github.com/o/r/pull/3841#discussion_r1'
    const said = [{ ...comment('brillout', 'Why?', '2026-12-22T17:16:00Z', 'OWNER', 'r1'), path: 'src/a.ts', line: 3, url }]
    let etag = 0
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]` : JSON.stringify(answer([pr(3841, { reviews: { nodes: [{ id: 'PRR_1', author: { login: 'brillout' }, authorAssociation: 'OWNER', body: '', state: 'COMMENTED', submittedAt: '2026-12-22T17:16:00Z', url: 'u-r', comments: { nodes: said } }] } })])))
    const actAs = async (): Promise<GhRunner> => async () => '{}'
    const caller = { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' } }
    const leg = (turnStartedAt: string, endedAt: string | undefined, status: SessionCard['status']): SessionCard => ({ id: 'r1', startedAt: '2026-12-22T10:00:00.000Z', turnStartedAt, status, branch: 'b3841', caller, ...(endedAt !== undefined ? { endedAt } : {}) })
    // The session was handed the comment while it worked, and ended without answering it.
    await updateOwed(owedPath(dir, 'r1'), () => [{ url, said: '@brillout on #3841, src/a.ts line 3: Why?', id: 'r1', handed: '2026-12-22T17:18:16.000Z' }])
    let sessions = [leg('2026-12-22T17:10:00.000Z', '2026-12-22T17:18:30.000Z', 'done')]
    let didSomething = false
    const asked: string[] = []
    let clock = Date.parse('2026-12-22T17:23:00Z')
    const look = () => listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache: join(dir, 'replies.json'), hand: async () => true, now: () => clock, acted: async (_run, since) => (asked.push(since), didSomething) })
    const owed = async () => (await readOwed(owedPath(dir, 'r1'))).map(line => [line.woken ?? null, line.missed ?? 0])
    const reminded = (told: Told[]) => told.filter(one => one.text.includes('you were handed these and have not cleared them') && one.text.includes(url)).length
    // A first look reads it all; the next wakes the session for the comment.
    await look()
    clock = Date.parse('2026-12-22T17:23:40Z')
    assert.equal(reminded(await look()), 1)
    /** The session takes the wake at `start`, and its leg ends `status` at `end`: the look after it says what is owed. */
    const wokenLeg = async (start: string, end: string, status: SessionCard['status']): Promise<Told[]> => {
      sessions = [leg(start, undefined, 'running')]
      clock = Date.parse(start) + 5_000
      await look()
      sessions = [leg(start, end, status)]
      clock = Date.parse(end) + 10_000
      return look()
    }
    // Its leg failed at once, Claude Code refusing the account: the wake is given back, and it is woken again.
    assert.equal(reminded(await wokenLeg('2026-12-22T17:23:44.000Z', '2026-12-22T17:23:47.000Z', 'failed')), 1)
    assert.deepEqual(asked, ['2026-12-22T17:23:44.000Z'], 'asked whether the agent did anything in that leg')
    assert.deepEqual(await owed(), [[null, 1]])
    // Twice more, then the wake stands: a session that cannot start is not woken at every look.
    assert.equal(reminded(await wokenLeg('2026-12-22T17:29:00.000Z', '2026-12-22T17:29:03.000Z', 'failed')), 1)
    assert.equal(reminded(await wokenLeg('2026-12-22T17:35:00.000Z', '2026-12-22T17:35:03.000Z', 'failed')), 1)
    assert.equal(reminded(await wokenLeg('2026-12-22T17:41:00.000Z', '2026-12-22T17:41:03.000Z', 'failed')), 0)
    assert.deepEqual((await owed()).map(([woken, missed]) => [typeof woken, missed]), [['string', 3]])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a wake whose leg reached the agent is spent, even when the leg failed (#3014)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-reached-'))
  try {
    const url = 'https://github.com/o/r/pull/3841#discussion_r1'
    const said = [{ ...comment('brillout', 'Why?', '2026-12-22T17:16:00Z', 'OWNER', 'r1'), path: 'src/a.ts', line: 3, url }]
    let etag = 0
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]` : JSON.stringify(answer([pr(3841, { reviews: { nodes: [{ id: 'PRR_1', author: { login: 'brillout' }, authorAssociation: 'OWNER', body: '', state: 'COMMENTED', submittedAt: '2026-12-22T17:16:00Z', url: 'u-r', comments: { nodes: said } }] } })])))
    const actAs = async (): Promise<GhRunner> => async () => '{}'
    const caller = { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' } }
    const leg = (turnStartedAt: string, endedAt: string | undefined, status: SessionCard['status']): SessionCard => ({ id: 'r1', startedAt: '2026-12-22T10:00:00.000Z', turnStartedAt, status, branch: 'b3841', caller, ...(endedAt !== undefined ? { endedAt } : {}) })
    await updateOwed(owedPath(dir, 'r1'), () => [{ url, said: '@brillout on #3841, src/a.ts line 3: Why?', id: 'r1', handed: '2026-12-22T17:18:16.000Z' }])
    let sessions = [leg('2026-12-22T17:10:00.000Z', '2026-12-22T17:18:30.000Z', 'done')]
    let clock = Date.parse('2026-12-22T17:23:00Z')
    const look = () => listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache: join(dir, 'replies.json'), hand: async () => true, now: () => clock, acted: async () => true })
    await look()
    clock = Date.parse('2026-12-22T17:23:40Z')
    assert.equal((await look()).length, 1)
    sessions = [leg('2026-12-22T17:23:44.000Z', undefined, 'running')]
    clock = Date.parse('2026-12-22T17:23:50Z')
    await look()
    sessions = [leg('2026-12-22T17:23:44.000Z', '2026-12-22T17:30:00.000Z', 'failed')]
    clock = Date.parse('2026-12-22T17:30:10Z')
    assert.deepEqual(await look(), [])
    assert.deepEqual((await readOwed(owedPath(dir, 'r1'))).map(line => [line.woken, line.missed]), [['2026-12-22T17:23:40.000Z', undefined]])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("the words of its caller that do not call it get the 👀 of the session's account once it has them, and are owed, while it works and once it ended: whether to answer is the agent's, and one it answers is cleared (#2770, after #2700)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-left-'))
  try {
    const url = 'https://github.com/o/r/issues/2672'
    const said = (body: string, at: string, id: string) => ({ ...comment('rom', body, at, 'MEMBER', id), url: `${url}#${id}` })
    const words = [said('/agent look', '2026-12-10T10:00:00Z', 'IC_call'), said('And the docs?', '2026-12-10T10:05:00Z', 'IC_2')]
    let etag = 0
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]` : JSON.stringify(answer([], [issue(2672, { comments: { nodes: words } })])))
    const reacted: { as: string | undefined; ids: string[] }[] = []
    const actAs = async (as: string | undefined): Promise<GhRunner> => async args => (reacted.push({ as, ids: [...args[3]!.matchAll(/subjectId: "([^"]+)"/g)].map(m => m[1]!) }), '{}')
    const queued: string[] = []
    const hand = async (_run: SessionCard, message: { text: string }) => (queued.push(message.text), true)
    const caller = { host: 'this-box', for: url, gitAccount: 'octo-agent', runner: { host: 'this-box', for: url } }
    const working: SessionCard = { id: 'r1', startedAt: '2026-12-10T10:00:30.000Z', turnStartedAt: '2026-12-10T10:00:30.000Z', status: 'running', branch: 'agent-r1', caller }
    let sessions = [working]
    let clock = Date.parse('2026-12-10T10:05:10Z')
    const look = () => listReplies(dir, fakePlugins(), { gh, actAs, host: 'this-box', sessions: async () => sessions, cache: join(dir, 'replies.json'), hand, now: () => clock, people: async () => [], agents: () => [], runsAs: () => undefined })
    const owed = async () => (await readOwed(owedPath(dir, 'r1'))).map(line => `${line.url.split('#')[1]}${line.done ? ` done by ${line.done.how.split('#')[1] ?? line.done.how}` : ''}`)

    assert.deepEqual(await look(), [])
    assert.equal(queued.length, 1)
    assert.ok(queued[0]!.endsWith(MAYBE_NOT_FOR_YOU), 'told whether to answer is its call, and to clear one it leaves')
    assert.deepEqual(reacted, [{ as: 'octo-agent', ids: ['IC_2'] }], "its 👀, as the session's account: an agent has it")
    assert.deepEqual(await owed(), ['IC_2'])

    // Ended, it is woken for the next, owed as it is told, its 👀 then too.
    words.push(said('Never mind.', '2026-12-10T10:20:00Z', 'IC_3'))
    sessions = [{ ...working, status: 'done', endedAt: '2026-12-10T10:10:00.000Z' }]
    clock = Date.parse('2026-12-10T10:20:10Z')
    assert.deepEqual(who(await look()), ['r1'])
    assert.deepEqual(reacted.at(-1), { as: 'octo-agent', ids: ['IC_3'] }, 'its 👀 as it is told')
    assert.deepEqual(await owed(), ['IC_2', 'IC_3'])

    // It answered the first, quoting it, and left the second, clearing it: the look clears the first by its reply.
    await updateOwed(owedPath(dir, 'r1'), lines => clear(lines, `${url}#IC_3`, '2026-12-10T10:24:00.000Z', 'not for me'))
    words.push({ ...comment('octo-agent', '> And the docs?\n\nAdded them.\n\n<!-- openagent -->', '2026-12-10T10:25:00Z', 'NONE', 'IC_4'), url: `${url}#IC_4` })
    sessions = [{ ...working, status: 'done', turnStartedAt: '2026-12-10T10:20:20.000Z', endedAt: '2026-12-10T10:26:00.000Z' }]
    clock = Date.parse('2026-12-10T10:30:00Z')
    await look()
    assert.equal(reacted.length, 2, 'taken by the turn it woke: its 👀 was put already')
    assert.deepEqual(await owed(), ['IC_2 done by IC_4', 'IC_3 done by not for me'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
test('a working session of another computer is left to it; one of this computer is handed only what came since its turn began, when nothing was given it yet', () => {
  const threads = parseThreads(answer([pr(1, { comments: { nodes: [comment('rom', 'Before.', '2026-12-06T15:00:00Z', 'OWNER', 'IC_0'), comment('rom', 'During.', '2026-12-06T15:18:00Z', 'OWNER', 'IC_1')] } })]))
  const going = (host: string): SessionCard => ({ id: 'r1', startedAt: '2026-12-06T14:00:00.000Z', turnStartedAt: '2026-12-06T15:12:00.000Z', status: 'running', branch: 'b1', caller: { host, runner: { host } } })
  assert.deepEqual(answersFor(threads, [going('other-box')], 'this-box'), [])
  assert.deepEqual(answersFor(threads, [going('this-box')], 'this-box'), [
    {
      session: 'r1',
      text: 'New on your pull request #1 (https://github.com/o/r/pull/1):\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\nDuring.',
      seen: ['IC_1'],
      owed: [{ url: 'https://github.com/o/r/pull/1#c-rom', said: '@rom on #1: During.', id: 'IC_1' }],
      keys: ['IC_1@2026-12-06T15:18:00Z'],
      since: '2026-12-06T15:12:00.000Z',
      by: 'rom',
      hand: true,
    },
  ])
  assert.deepEqual(answersFor(threads, [going('this-box')], 'this-box', undefined, [{ session: 'r1', since: '2026-12-06T15:12:00.000Z', keys: ['IC_1@2026-12-06T15:18:00Z'] }]), [], 'given: never again')
  assert.deepEqual(who(answersFor(threads, [going('this-box')], 'this-box', undefined, [{ session: 'r1', since: '2026-12-06T14:30:00.000Z', keys: ['IC_1@2026-12-06T15:18:00Z'] }])), ['r1'], 'its window began before this turn: what it was not given since is new')
})

test("a pull request from the fork of the account its session worked as is that session's, though this computer's clone pushes to the project itself: the session's copy pushed there; a fork of another account with the same branch is not (suleimansh/ticket-platform#17)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-account-fork-'))
  try {
    const fromFork = (number: number, owner: string) => pr(number, { isCrossRepository: true, headRefName: 'agent-x', headRepository: { nameWithOwner: `${owner}/ticket-platform` }, comments: { nodes: [comment('suleimansh', 'Queue test comment: please answer this with the single word received.', '2026-12-06T17:24:02Z', 'OWNER', `IC_${number}`)] } })
    const gh: GhRunner = async args => (args[1] === 'graphql' && args[3]!.startsWith('query=mutation') ? '{}' : args[1] === 'graphql' ? JSON.stringify(answer([fromFork(17, 'suleimansh-agent'), fromFork(18, 'someone')])) : 'HTTP/2.0 200 OK\n\n[]')
    // The project's clone reads and pushes the project; only the session's own copy pushes to the fork.
    const git = async () => 'https://github.com/suleimansh/ticket-platform.git\n'
    const session = (gitAccount?: string): SessionCard => ({ id: 'r1', startedAt: '2026-12-06T17:23:34.960Z', status: 'running', branch: 'agent-x', caller: { host: 'this-box', ...(gitAccount !== undefined ? { gitAccount } : {}), runner: { host: 'this-box' } } })
    const queued: { session: string; text: string }[] = []
    const hand = async (session: SessionCard, message: { text: string }) => (queued.push({ session: session.id, text: message.text }), true)
    assert.deepEqual(await listReplies(dir, fakePlugins(), { gh, git, host: 'this-box', sessions: async () => [session('suleimansh-agent')], cache: join(dir, 'a.json'), hand }), [])
    assert.deepEqual(
      queued.map(q => `${q.session}: ${q.text.split('\n')[0]}`),
      ['r1: New on your pull request #17 (https://github.com/o/r/pull/17):'],
      "#17 is the session's own: its comment is handed to it; #18, on another account's fork, is not",
    )
    queued.length = 0
    assert.deepEqual(await listReplies(dir, fakePlugins(), { gh, git, host: 'this-box', sessions: async () => [session()], cache: join(dir, 'b.json'), hand }), [])
    assert.deepEqual(queued, [], 'a session that names no account of its own has no fork of its own')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a comment a session owes is cleared only by its account's exact answer: a link to its address, a quote of it, or a reply in a line comment's own thread after it; nothing looser", () => {
  const owedUrl = 'https://github.com/o/r/pull/1#discussion_r12'
  const comment = { at: '2026-12-06T15:00:00Z', body: 'Why does this keep the old helper around? Remove it.', thread: owedUrl }
  const reply = (body: string, over: Partial<{ by: string; at: string; thread: string }> = {}) => ({ by: 'brillout-agent', body, at: '2026-12-06T15:10:00Z', url: 'u-reply', ...over })
  const answers = (body: string, over: Partial<{ by: string; at: string; thread: string }> = {}) => answeredBy({ url: owedUrl }, comment, [reply(body, over)], 'brillout-agent') !== undefined
  assert.equal(answers(`Done in abc123, see ${owedUrl}.`), true, 'a link to it')
  assert.equal(answers('Done, see https://github.com/o/r/pull/1#discussion_r123.'), false, "another comment's address that starts like it")
  assert.equal(answers('> Why does this keep the old helper around? Remove it.\n\nRemoved.'), true, 'the whole of it quoted')
  assert.equal(answers('> Why does this keep the old helper\n> around?\n\nIt is gone.'), true, 'a part of it quoted, over lines')
  assert.equal(answers('> Remove it.\n\nRemoved.'), false, 'a few words could be any comment')
  assert.equal(answers('Removed.', { thread: owedUrl }), true, 'a reply in its own thread')
  assert.equal(answers('Removed.', { thread: owedUrl, at: '2026-12-06T14:00:00Z' }), false, 'a reply in its thread before it was written')
  assert.equal(answers('Removed.'), false, 'a reply that says nothing of it')
  assert.equal(answers(`See ${owedUrl}`, { by: 'another-agent' }), false, "another account's")
  assert.notEqual(answeredBy({ url: owedUrl }, comment, [reply(`See ${owedUrl}`, { by: 'another-agent' })], undefined), undefined, "a session working as the account sessions use: any agent's")
  assert.equal(answeredBy({ url: owedUrl }, undefined, [reply(`See ${owedUrl}`)], 'brillout-agent') !== undefined, true, 'a comment gone from the read is cleared by its link alone')
  assert.equal(answeredBy({ url: owedUrl }, undefined, [reply('Removed.', { thread: owedUrl })], 'brillout-agent'), undefined)
  // A thread's own text: every comment that names the thread, or links to one of its comments, has its address (#3049).
  const own = 'https://github.com/o/r/issues/5'
  assert.equal(answeredBy({ url: own }, undefined, [reply(`Like ${own}, and ${own}#issuecomment-9.`)], 'brillout-agent'), undefined)
})

test("what agents wrote is read apart, with OpenAgent's mark or the agent's line, a line comment's reply with its thread: a person's words never answer for the session", () => {
  const [read] = parseThreads(
    answer([
      pr(1, {
        comments: { nodes: [comment('brillout-agent', 'Done.\n\n<!-- openagent -->', AFTER, 'NONE', 'IC_1'), comment('rom', 'Looks good, see https://github.com/o/r/pull/1#discussion_r1', AFTER, 'OWNER', 'IC_2')] },
        reviews: {
          nodes: [
            {
              id: 'PRR_1',
              author: { login: 'brillout-agent' },
              authorAssociation: 'NONE',
              body: '',
              state: 'COMMENTED',
              submittedAt: AFTER,
              url: 'u-r',
              comments: { nodes: [{ ...comment('brillout-agent', 'Removed.\n\n<!-- openagent -->', AFTER, 'NONE', 'PRRC_2'), path: 'a.ts', line: 3, url: 'u-reply', replyTo: { url: 'https://github.com/o/r/pull/1#discussion_r1' } }] },
            },
          ],
        },
      }),
    ]),
  )
  assert.deepEqual(read!.replies, [
    { body: 'Done.\n\n<!-- openagent -->', at: AFTER, by: 'brillout-agent', url: 'https://github.com/o/r/pull/1#c-brillout-agent' },
    { body: 'Removed.\n\n<!-- openagent -->', at: AFTER, by: 'brillout-agent', url: 'u-reply', thread: 'https://github.com/o/r/pull/1#discussion_r1' },
  ])
})

test("ticket-platform#18: a first leg's comment is handed mid-turn, its session read with its live card, which names its branch; a comment told the scheduler is owed at once; an open line wakes no session its account wrote on since, nor one the last look just handed", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-tp18-'))
  try {
    const prUrl = 'https://github.com/suleimansh/ticket-platform/pull/18'
    const said: Record<string, unknown>[] = []
    let etag = 0
    const gh: GhRunner = async args => {
      if (args[1] !== 'graphql') return `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]`
      if (args[3]!.startsWith('query=mutation')) return '{}'
      return JSON.stringify(answer([pr(18, { url: prUrl, isCrossRepository: true, headRefName: 'agent-r1', headRepository: { nameWithOwner: 'suleimansh-agent/ticket-platform' }, comments: { nodes: said } })]))
    }
    const git = async () => 'https://github.com/suleimansh/ticket-platform.git\n'
    const asked = (at: string, n: number) => ({ ...comment('suleimansh', 'Owed test comment: please answer this with the single word received.', at, 'OWNER', `IC_${n}`), url: `${prUrl}#issuecomment-${n}` })
    const received = (at: string) => ({ ...comment('suleimansh-agent', 'received\n\n<!-- openagent -->', at, 'NONE', 'IC_9'), url: `${prUrl}#issuecomment-9` })
    // The record of a first leg while it works: the marker written as it started, which names no branch. Its live card does.
    const marker: SessionCard = { id: 'r1', startedAt: '2026-12-06T18:30:19.200Z', status: 'running', caller: { host: 'this-box', gitAccount: 'suleimansh-agent', runner: { host: 'this-box' } } }
    const working = async (_dir: string, card: SessionCard): Promise<SessionCard> => (card.status === 'running' ? { ...card, branch: 'agent-r1', turnStartedAt: card.turnStartedAt ?? card.startedAt } : card)
    const ended = (endedAt: string, turnStartedAt = marker.startedAt): SessionCard => ({ ...marker, status: 'done', branch: 'agent-r1', turnStartedAt, endedAt })
    const handed: string[] = []
    const hand = async (_run: SessionCard, message: { text: string }) => (handed.push(message.text), true)
    let sessions: SessionCard[] = [marker]
    let clock = 0
    const look = (cache: string) => {
      const at = (iso: string) => ((clock = Date.parse(iso)), listReplies(dir, fakePlugins(), { gh, git, host: 'this-box', sessions: async () => sessions, cache: join(dir, cache), hand, now: () => clock, working }))
      return at
    }
    const owed = async () => (await readOwed(owedPath(dir, 'r1'))).map(line => `${line.url.split('#')[1]}${line.done ? ' done' : ''}${line.woken ? ' woken' : ''}`)

    // 1. Asked at 18:31:03, while the first leg works: handed at once, and owed.
    said.push(asked('2026-12-06T18:31:03Z', 1))
    const first = look('first.json')
    assert.deepEqual(await first('2026-12-06T18:31:10Z'), [])
    assert.deepEqual(handed.map(text => text.split('\n')[0]), [`New on your pull request #18 (${prUrl}):`])
    assert.deepEqual(await owed(), ['issuecomment-1'])

    // 3a. Its turn ends at 18:31:20 with the line open. The look right after the one that handed it wakes nothing: the
    // agent may be answering; the next one does, once.
    sessions = [ended('2026-12-06T18:31:20.000Z')]
    assert.deepEqual(await first('2026-12-06T18:31:25Z'), [], 'handed by the last look: not yet')
    assert.deepEqual((await first('2026-12-06T18:31:40Z')).map(a => a.text.split('\n')[0]), ['On GitHub, you were handed these and have not cleared them:'])

    // 2. On another look's cache, a comment that came once the session ended is told the scheduler, and owed as it is
    // told: the agent that answers it and clears it before any look sees it took it finds it there.
    said.length = 0
    await rm(owedPath(dir, 'r1'))
    said.push(asked('2026-12-06T18:36:00Z', 2))
    sessions = [ended('2026-12-06T18:35:42.000Z')]
    const second = look('second.json')
    assert.deepEqual(who(await second('2026-12-06T18:36:33Z')), ['r1'])
    assert.deepEqual(await owed(), ['issuecomment-2'])
    // Not taken yet (the automation's cap is held): told again as it was, never as one it owes since it ended.
    assert.deepEqual((await second('2026-12-06T18:36:34Z')).map(a => a.text.includes('have not cleared')), [false])
    assert.deepEqual((await second('2026-12-06T18:36:37Z')).map(a => a.text.includes('have not cleared')), [false], 'a look later too: it was handed after the session ended')

    // 3b. It went on, answered with a plain "received" at 18:36:43 and ended without clearing it: no rule reads that
    // reply as the answer, but its account wrote there since the comment came, so it is not woken for it.
    sessions = [{ ...marker, turnStartedAt: '2026-12-06T18:36:35.000Z' }]
    assert.deepEqual(await second('2026-12-06T18:36:40Z'), [])
    said.push(received('2026-12-06T18:36:43Z'))
    sessions = [ended('2026-12-06T18:36:50.000Z', '2026-12-06T18:36:35.000Z')]
    assert.deepEqual(await second('2026-12-06T18:36:55Z'), [])
    assert.deepEqual(await second('2026-12-06T18:37:10Z'), [], 'nor later')
    assert.deepEqual(await owed(), ['issuecomment-2'], 'still open on its page: the agent clears it')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("ticket-platform#19: a working session whose agent renamed its branch and opened its pull request from there is handed the comment mid-turn, its copy's branches read as its page reads them; a branch it only passed through claims no one else's request; an ended session is its record's requests' too", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-tp19-'))
  try {
    const repo = 'https://github.com/suleimansh/ticket-platform'
    const request = (number: number, over: Record<string, unknown>, said: Record<string, unknown>[]) => pr(number, { url: `${repo}/pull/${number}`, comments: { nodes: said }, ...over })
    const asked = (number: number, at: string) => ({ ...comment('suleimansh', 'Mid-turn comment: please answer with the single word received.', at, 'OWNER', `IC_${number}`), url: `${repo}/pull/${number}#issuecomment-${number}` })
    let prs: Record<string, unknown>[] = []
    let etag = 0
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]` : args[3]!.startsWith('query=mutation') ? '{}' : JSON.stringify(answer(prs)))
    const git = async () => 'https://github.com/suleimansh/ticket-platform.git\n'
    const id = '2026-12-06T19-00-57-263Z'
    // While it works: its record the marker, no branch; its live card the branch it was born on and its copy.
    const marker: SessionCard = { id, startedAt: '2026-12-06T19:00:57.533Z', status: 'running', caller: { host: 'this-box', gitAccount: 'suleimansh-agent', runner: { host: 'this-box' } } }
    const working = async (_dir: string, card: SessionCard): Promise<SessionCard> => (card.status === 'running' ? { ...card, branch: `agent-${id}`, turnStartedAt: card.startedAt, caller: { ...card.caller, workspace: `/projects/tp/.branches/agent-${id}` } } : card)
    // Its reflog: the agent renamed its branch at 19:01:04, then checked main out a moment.
    const asks: string[] = []
    const worked = async (card: SessionCard, folder: string | undefined) => (asks.push(`${folder} since ${card.startedAt}`), [`agent-${id}`, 'agent-mid-turn-test', 'main'])
    const handed: string[] = []
    const hand = async (_run: SessionCard, message: { text: string }) => (handed.push(message.text.split('\n')[0]!), true)
    const look = (cache: string, sessions: SessionCard[], at: string) => listReplies(dir, fakePlugins(), { gh, git, host: 'this-box', sessions: async () => sessions, cache: join(dir, cache), hand, now: () => Date.parse(at), working, worked })

    // #19 from its fork, on the branch it renamed to, opened at 19:01:10; asked at 19:01:40. A person's request from
    // main, and one of its account's from main opened before it started: not its.
    const fromFork = { isCrossRepository: true, headRefName: 'agent-mid-turn-test', headRepository: { nameWithOwner: 'suleimansh-agent/ticket-platform' }, author: { login: 'suleimansh-agent' }, createdAt: '2026-12-06T19:01:10Z' }
    prs = [
      request(19, fromFork, [asked(19, '2026-12-06T19:01:40Z')]),
      request(20, { headRefName: 'main', author: { login: 'someone' }, createdAt: '2026-12-06T19:02:00Z' }, [asked(20, '2026-12-06T19:02:10Z')]),
      request(21, { headRefName: 'main', author: { login: 'suleimansh-agent' }, createdAt: '2026-12-06T18:00:00Z' }, [asked(21, '2026-12-06T19:02:20Z')]),
    ]
    assert.deepEqual(await look('a.json', [marker], '2026-12-06T19:02:30Z'), [])
    assert.deepEqual(handed, [`New on your pull request #19 (${repo}/pull/19):`], '#19 alone, mid-turn')
    assert.deepEqual(asks, [`/projects/tp/.branches/agent-${id} since 2026-12-06T19:00:57.533Z`])
    assert.deepEqual((await readOwed(owedPath(dir, id))).map(line => line.url), [`${repo}/pull/19#issuecomment-19`])

    // Ended, its record names the request it opened: one on a branch it left (#22, before it renamed again) is its own too.
    handed.length = 0
    prs = [request(22, { ...fromFork, headRefName: 'agent-first-try' }, [asked(22, '2026-12-06T19:08:00Z')])]
    const ended: SessionCard = { ...marker, status: 'done', branch: 'agent-mid-turn-test', endedAt: '2026-12-06T19:07:20.242Z', turnStartedAt: '2026-12-06T19:07:12.315Z', pr: { number: 19, url: `${repo}/pull/19` }, caller: { ...marker.caller, earlierPrs: [{ number: 22, url: `${repo}/pull/22` }] } }
    assert.deepEqual(who(await look('b.json', [ended], '2026-12-06T19:08:30Z')), [id])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("vikejs/vike#3858: a working session with no project, whose agent made a second copy in its copy and opened a request from there, is handed a comment on it; one its account opened before it started, or another account's, is not; ended, every request its record names as its copy's is its own", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-3858-'))
  try {
    const repo = 'https://github.com/vikejs/vike'
    const request = (number: number, over: Record<string, unknown>, said: Record<string, unknown>[]) => pr(number, { url: `${repo}/pull/${number}`, comments: { nodes: said }, ...over })
    const asked = (number: number, at: string) => ({ ...comment('brillout', 'Why not hydrate it on the client?', at, 'MEMBER', `IC_${number}`), url: `${repo}/pull/${number}#issuecomment-${number}` })
    let prs: Record<string, unknown>[] = []
    let etag = 0
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]` : args[3]!.startsWith('query=mutation') ? '{}' : JSON.stringify(answer(prs)))
    const git = async () => 'https://github.com/vikejs/vike.git\n'
    const id = '2026-12-08T06-57-33-642Z'
    // A session with no project: no copy of the project, its record the request of its copy's branch.
    const session: SessionCard = { id, startedAt: '2026-12-08T06:57:33.642Z', turnStartedAt: '2026-12-08T07:50:00.000Z', status: 'running', caller: { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' }, copyPrs: [{ repo: 'vike', number: 3857, url: `${repo}/pull/3857` }] } }
    // Its copy's branches: its own, and the one of the copy it made in it.
    const asks: string[] = []
    const worked = async (card: SessionCard, folder: string | undefined) => (asks.push(`${card.id} ${folder}`), ['agent-2026-12-08T06-57-33-642Z', 'agent-previous-page-context-hydration', 'main'])
    const handed: string[] = []
    const hand = async (_run: SessionCard, message: { text: string }) => (handed.push(message.text.split('\n')[0]!), true)
    const look = (cache: string, sessions: SessionCard[], at: string) => listReplies(dir, fakePlugins(), { gh, git, host: 'this-box', sessions: async () => sessions, cache: join(dir, cache), hand, now: () => Date.parse(at), working: async (_dir, card) => card, worked })

    const fromFork = { isCrossRepository: true, headRefName: 'agent-previous-page-context-hydration', headRepository: { nameWithOwner: 'brillout-agent/vike' }, author: { login: 'brillout-agent' }, createdAt: '2026-12-08T08:00:00Z' }
    prs = [
      request(3858, fromFork, [asked(3858, '2026-12-08T08:20:00Z')]),
      request(3850, { ...fromFork, headRefName: 'main', createdAt: '2026-12-01T08:00:00Z' }, [asked(3850, '2026-12-08T08:21:00Z')]),
      request(3859, { ...fromFork, headRefName: 'main', headRepository: { nameWithOwner: 'someone/vike' }, author: { login: 'someone' }, createdAt: '2026-12-08T08:10:00Z' }, [asked(3859, '2026-12-08T08:22:00Z')]),
    ]
    assert.deepEqual(await look('a.json', [session], '2026-12-08T08:30:00Z'), [])
    assert.deepEqual(handed, [`New on your pull request #3858 (${repo}/pull/3858):`], '#3858 alone, mid-turn')
    assert.deepEqual(asks, [`${id} undefined`], 'read with no copy: its copies are')

    // Ended, its record names both of its copy's requests: a comment on #3858 wakes it.
    handed.length = 0
    prs = [request(3858, fromFork, [asked(3858, '2026-12-08T09:00:00Z')])]
    const ended: SessionCard = { ...session, status: 'done', endedAt: '2026-12-08T08:40:00.000Z', turnStartedAt: '2026-12-08T08:35:00.000Z', caller: { ...session.caller, copyPrs: [{ repo: 'vike', number: 3857, url: `${repo}/pull/3857` }, { repo: 'vike', number: 3858, url: `${repo}/pull/3858`, branch: 'agent-previous-page-context-hydration' }] } }
    assert.deepEqual(who(await look('b.json', [ended], '2026-12-08T09:01:00Z')), [id])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/** A discussion's comment, or a reply, as GitHub answers it: by its id, at the repository's address. */
const discussionComment = (login: string, body: string, createdAt: string, association: string, id: number, replies?: Record<string, unknown>[]) => ({
  id: `DC_${id}`, author: { login }, authorAssociation: association, body, createdAt, lastEditedAt: null, url: `https://github.com/o/r/discussions/3869#discussioncomment-${id}`, ...(replies !== undefined ? { replies: { nodes: replies } } : {}),
})

/** A discussion as GitHub answers it, at the organization's address as it gives an organization's discussion, a question from someone outside, its comments said. */
const discussion = (comments: Record<string, unknown>[], over: Record<string, unknown> = {}) => ({
  id: 'D_3869', number: 3869, title: 'Benchmark review', closed: false, isAnswered: false, updatedAt: AFTER, author: { login: 'fdumay' }, authorAssociation: 'NONE', body: 'Is this setup the one you recommend?', createdAt: BEFORE, lastEditedAt: null, url: 'https://github.com/orgs/o/discussions/3869', comments: { nodes: comments }, ...over,
})

/** vikejs/vike#3869's shape: a maintainer's answer, the asker's reply under it, then the maintainer's call, a reply in that thread. */
const VIKE_3869 = [
  discussionComment('brillout', 'Hono might not be needed.', BEFORE, 'MEMBER', 1, [
    discussionComment('fdumay', 'Where would I put the routes then?', AFTER, 'NONE', 2),
    discussionComment('brillout', '@brillout-agent answer', AFTER, 'MEMBER', 3),
  ]),
]

test("a maintainer's call in a discussion, a reply under a comment, starts a session for the discussion, by the repository's address, told to answer in that comment's thread; the asker's words are no call, and an agent's reply in the thread answers it (vikejs/vike#3869)", () => {
  const threads = parseThreads(answer([], [], {}, [discussion(VIKE_3869)]), { agents: ['brillout-agent'] })
  const [read] = threads
  assert.equal(read?.kind, 'discussion')
  assert.equal(read?.url, 'https://github.com/o/r/discussions/3869', "the repository's address, as its comments have, not the organization's")
  assert.deepEqual(read?.calls.map(c => [c.by, c.thread, c.named]), [['brillout', 'https://github.com/o/r/discussions/3869#discussioncomment-1', 'brillout-agent']])
  assert.deepEqual(read?.talk.map(c => c.by), ['brillout'], "the maintainer's first answer is talk; the asker's reply is nobody's to the agent")

  const [started] = answersFor(threads, [], 'this-box', SINCE)
  assert.deepEqual(told([started!]), [
    {
      for: 'https://github.com/o/r/discussions/3869',
      text: `You are called on discussion #3869 (https://github.com/o/r/discussions/3869), "Benchmark review":\n- @brillout commented (https://github.com/o/r/discussions/3869#discussioncomment-3):\n@brillout-agent answer\n\n${discussionLine(3869)}`,
      seen: ['DC_3'],
      by: 'brillout',
      named: 'brillout-agent',
    },
  ])
  assert.match(discussionLine(3869), /github comment 3869 --reply-to <that comment's address>/)
  assert.deepEqual(started!.owed, [{ url: 'https://github.com/o/r/discussions/3869#discussioncomment-3', said: '@brillout on #3869: @brillout-agent answer', id: 'DC_3' }])

  // Once started, the session is the discussion's: the caller's next words reach it while it works; the asker's do not.
  const working = (({ endedAt: _endedAt, ...going }) => ({ ...going, status: 'running' as const, turnStartedAt: SINCE }))(forThread('rd', 'https://github.com/o/r/discussions/3869'))
  const later = parseThreads(answer([], [], {}, [discussion([{ ...VIKE_3869[0]!, replies: { nodes: [...(VIKE_3869[0]!['replies'] as { nodes: unknown[] }).nodes, discussionComment('brillout', 'Keep it short.', '2026-10-19T11:05:00Z', 'MEMBER', 4), discussionComment('fdumay', 'Thanks!', '2026-10-19T11:06:00Z', 'NONE', 5)] } }])]), { agents: ['brillout-agent'] })
  assert.deepEqual(answersFor(later, [working], 'this-box', SINCE, [{ session: 'rd', since: SINCE, keys: ['DC_3@' + AFTER] }]).map(a => a.text), ['New on discussion #3869 (https://github.com/o/r/discussions/3869):\n- @brillout commented (https://github.com/o/r/discussions/3869#discussioncomment-4):\nKeep it short.\n\n' + MAYBE_NOT_FOR_YOU])

  // The agent's reply in the thread of the comment it was called in answers the call; one in another thread does not.
  const call = read!.calls[0]!
  const reply = (thread: string) => ({ by: 'brillout-agent', body: 'Put them in +server.ts.\n\n<!-- openagent -->', at: '2026-10-19T11:10:00Z', thread })
  assert.notEqual(answeredBy({ url: call.url! }, call, [reply('https://github.com/o/r/discussions/3869#discussioncomment-1')], 'brillout-agent'), undefined)
  assert.equal(answeredBy({ url: call.url! }, call, [reply('https://github.com/o/r/discussions/3869#discussioncomment-9')], 'brillout-agent'), undefined)
  const answeredThreads = parseThreads(answer([], [], {}, [discussion([{ ...VIKE_3869[0]!, replies: { nodes: [discussionComment('brillout-agent', 'Put them in +server.ts.\n\n<!-- openagent -->', '2026-10-19T11:10:00Z', 'NONE', 6)] } }])]))
  assert.deepEqual(answeredThreads[0]?.replies.map(r => r.thread), ['https://github.com/o/r/discussions/3869#discussioncomment-1'], "an agent's reply is read with its thread")
})

test("a discussion's own text that calls the agent is a call; a closed discussion, or one marked answered, is said so; no address of the repository: the discussion's own", () => {
  const opened = discussion([], { author: { login: 'rom' }, authorAssociation: 'OWNER', body: '/agent compare the two setups', createdAt: AFTER })
  assert.deepEqual(answersFor(parseThreads(answer([], [], {}, [opened])), [], 'this-box', SINCE).map(a => a.text.split('\n').slice(0, 2)), [['You are called on discussion #3869 (https://github.com/o/r/discussions/3869), "Benchmark review":', '- @rom opened it (https://github.com/o/r/discussions/3869):']])
  assert.deepEqual(answersFor(parseThreads(answer([], [], {}, [{ ...opened, closed: true }])), [], 'this-box', SINCE).map(a => a.text.split('\n')[0]), ['You are called on discussion #3869 (https://github.com/o/r/discussions/3869), closed, "Benchmark review":'])
  assert.deepEqual(answersFor(parseThreads(answer([], [], {}, [{ ...opened, isAnswered: true }])), [], 'this-box', SINCE).map(a => a.text.split('\n')[0]), ['You are called on discussion #3869 (https://github.com/o/r/discussions/3869), answered, "Benchmark review":'])
  const bare = { data: { repository: { discussions: { nodes: [opened] } } } }
  assert.equal(parseThreads(bare)[0]?.url, 'https://github.com/orgs/o/discussions/3869')
})

test("a look lists the discussions changed last, and reads one whole only when it changed since, every page of it: a call in a reply under its first comment, of more than a page, is found; what counts of it is kept, and nothing is read of it again until it changes (#2631)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-discussions-'))
  try {
    const cache = join(dir, 'replies.json')
    let updatedAt = AFTER
    const calls: string[][] = []
    // A discussion of 150 comments: the call is a reply under the first, on the first page; the second page has the rest.
    const comments = [discussionComment('dani', 'First answer.', BEFORE, 'NONE', 1, [discussionComment('brillout', '@brillout-agent answer', AFTER, 'MEMBER', 3)]), ...Array.from({ length: 149 }, (_, i) => discussionComment('fan', `+1 #${i}`, BEFORE, 'NONE', 100 + i, []))]
    const pages = [comments.slice(0, 100), comments.slice(100)]
    const gh: GhRunner = async args => {
      calls.push(args)
      if (args[1] !== 'graphql') return 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
      if (args[3]!.startsWith('query=mutation')) return '{}'
      if (!args.includes('number=3869')) return JSON.stringify(answer([], [], {}, [{ number: 3869, updatedAt }]))
      const page = args.includes('after=c1') ? 1 : 0
      return JSON.stringify({ data: { repository: { discussion: discussion(pages[page]!, { updatedAt, comments: { pageInfo: { hasNextPage: page === 0, endCursor: 'c1' }, nodes: pages[page] } }) } } })
    }
    let now = 1_000_000
    const look = () => listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [], cache, since: SINCE, now: () => now, agents: () => ['brillout-agent'], calledAs: async () => undefined, owedFor: thread => join(dir, 'owed', encodeURIComponent(thread)) })
    assert.deepEqual(who(await look()), ['new: https://github.com/o/r/discussions/3869'])
    assert.deepEqual(calls.filter(c => c.includes('number=3869')).map(c => c.slice(0, -1)), [discussionArgs(3869).slice(0, -1), discussionArgs(3869, 'c1').slice(0, -1)], 'read whole, page after page')

    // Nothing changed in it: the next whole read reads it no more, and still finds the call, from what it kept.
    calls.length = 0
    now += WHOLE_READ_EVERY_MS
    assert.deepEqual(who(await look()), ['new: https://github.com/o/r/discussions/3869'])
    assert.equal(calls.filter(c => c.includes('number=3869')).length, 0)
    const kept = JSON.stringify(JSON.parse(await readFile(cache, 'utf8')).discussions)
    assert.ok(kept.includes('@brillout-agent answer') && !kept.includes('+1 #'), "what counts is kept, not everyone's words")

    // It changed: read whole again.
    calls.length = 0
    now += WHOLE_READ_EVERY_MS
    updatedAt = '2026-10-19T11:30:00Z'
    await look()
    assert.equal(calls.filter(c => c.includes('number=3869')).length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a comment on a discussion is read at the next look, though nothing else changed on GitHub: a look asks which discussion changed last, only where the repository has Discussions on; one GitHub cannot answer leaves the look as it was (#3021)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-discussion-asked-'))
  try {
    let on = true
    let updatedAt = BEFORE
    let replies: Record<string, unknown>[] = []
    let fails = false
    let calls: string[][] = []
    const asks = (args: string[]) => args.at(-1) === lastDiscussionArgs().at(-1)
    const gh: GhRunner = async args => {
      calls.push(args)
      if (args[1] !== 'graphql') {
        // Nothing the free questions ask about ever changes.
        if (args.includes('If-None-Match: W/"e1"')) throw new Error('gh: HTTP 304')
        return 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
      }
      if (args.at(-1)!.startsWith('query=mutation')) return '{}'
      if (asks(args) && fails) throw new Error('gh: API rate limit exceeded')
      if (args.includes('number=3869')) return JSON.stringify({ data: { repository: { discussion: discussion([discussionComment('dani', 'First answer.', BEFORE, 'NONE', 1, replies)], { updatedAt }) } } })
      const read = answer([], [], {}, on ? [{ number: 3869, updatedAt }] : []) as { data: { repository: Record<string, unknown> } }
      read.data.repository['hasDiscussionsEnabled'] = on
      return JSON.stringify(read)
    }
    let now = 1_000_000
    let cache = join(dir, 'replies.json')
    const look = async (after: number) => {
      now += after
      calls = []
      return who(await listReplies(dir, fakePlugins(), { gh, host: 'this-box', sessions: async () => [], cache, since: SINCE, now: () => now, agents: () => ['brillout-agent'], calledAs: async () => undefined, owedFor: thread => join(dir, 'owed', encodeURIComponent(thread)) }))
    }
    const graphql = () => calls.filter(args => args[1] === 'graphql')
    assert.deepEqual(await look(0), [])

    assert.deepEqual(await look(15_000), [])
    assert.deepEqual(graphql(), [lastDiscussionArgs()], 'asked, and none changed: nothing else read')

    // The comment of #3021: nothing changed on GitHub but the discussion.
    updatedAt = AFTER
    replies = [discussionComment('brillout', '@brillout-agent answer', AFTER, 'MEMBER', 3)]
    fails = true
    assert.deepEqual(await look(15_000), [], 'GitHub cannot say: the look goes on without it')
    fails = false
    assert.deepEqual(await look(15_000), ['new: https://github.com/o/r/discussions/3869'])
    assert.deepEqual(calls.at(-1), seenArgs(['DC_3']), 'its 👀, at once')

    on = false
    cache = join(dir, 'off.json')
    await look(0)
    await look(15_000)
    assert.deepEqual(graphql(), [], 'Discussions are off: never asked')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("#2770: a session of another project that opened a pull request from its clone of this project's repository is that request's session: a line comment there is owed and wakes it where it is, in its own project", async () => {
  const base = await mkdtemp(join(tmpdir(), 'replies-elsewhere-'))
  const git = nodeGitRunner()
  try {
    // This project, release-me, at o/r; the session is vike-app's, whose agent cloned o/r itself and opened #59 from there.
    const [lib, app] = [join(base, 'release-me'), join(base, 'vike-app')]
    for (const [dir, remote] of [[lib, 'https://github.com/o/r'], [app, 'https://github.com/o/vike-app']] as const) {
      await mkdir(dir)
      await git(['init', '-q', '-b', 'main'], dir)
      await git(['remote', 'add', 'origin', remote], dir)
    }
    const id = '2026-12-13T12-30-59-325Z'
    const pr59 = 'https://github.com/o/r/pull/59'
    const session: SessionCard = { id, startedAt: '2026-12-13T12:30:59.325Z', endedAt: '2026-12-13T13:10:00.000Z', status: 'done', branch: 'agent-update-universal-middleware', caller: { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' }, copyPrs: [{ repo: 'release-me', number: 59, url: pr59, branch: 'agent-multi-package-scope' }] } }
    assert.equal((await writeSession(app, session, [], { projects: async () => [app, lib] })).ok, true)
    const line = { ...comment('brillout', 'Wrong place', '2026-12-13T13:23:00Z', 'OWNER', 'PRRC_1'), path: 'src/index.ts', line: 1, url: `${pr59}#discussion_r1` }
    const review = { id: 'PRR_1', author: { login: 'brillout' }, authorAssociation: 'OWNER', body: '', state: 'COMMENTED', submittedAt: '2026-12-13T13:23:00Z', url: 'u-r', comments: { nodes: [line] } }
    let etag = 0
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]` : JSON.stringify(answer([pr(59, { headRefName: 'agent-multi-package-scope', author: { login: 'brillout-agent' }, reviews: { nodes: [review] } })])))
    const told = await listReplies(lib, fakePlugins(), { gh, actAs: async () => async () => '{}', git, host: 'this-box', cache: join(base, 'replies.json'), now: () => Date.parse('2026-12-13T13:24:00Z'), people: async () => ['brillout'], agents: () => ['brillout-agent'], runsAs: () => undefined })
    assert.deepEqual(who(told), [id], 'the scheduler is told to wake it')
    assert.deepEqual((await readOwed(owedPath(app, id))).map(owed => owed.url), [`${pr59}#discussion_r1`], "owed in its own project's, where it goes on")
    assert.deepEqual(await readOwed(owedPath(lib, id)), [], 'not in this one')
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
