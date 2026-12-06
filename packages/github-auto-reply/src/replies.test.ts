import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunCard } from '@openagt/agent-driver'
import type { CalledAs, GhRunner } from '@openagt/github'
import { WHOLE_READ_EVERY_MS, answersFor, type Answer, forgetLooks, goneFrom, listReplies, noLongerAsked, parseThreads, repliesArgs, seenArgs } from './replies.js'

// What came on the project's open issues and pull requests for this machine's agents: which run a
// thread is, what of GitHub's answer counts, the threads a new run is started for, and the one read.

const ENDED = '2026-10-19T10:00:00.250Z'
const BEFORE = '2026-10-19T09:00:00Z'
const AFTER = '2026-10-19T11:00:00Z'
/** When the row was switched on: what came before starts no run. */
const SINCE = '2026-10-19T10:30:00Z'

/** A run's record on branch `b<n>`, the branch of pull request n in {@link pr}; none with no number. */
function card(id: string, branch: number | undefined, over: Partial<RunCard> = {}, host = 'this-box'): RunCard {
  return { id, startedAt: '2026-10-19T08:00:00.000Z', endedAt: ENDED, status: 'done', ...(branch !== undefined ? { branch: `b${branch}` } : {}), caller: { host, runner: { host } }, ...over }
}

/** A run's record started for the thread at `url`, as the runner writes it beside the host. */
const forThread = (id: string, url: string, over: Partial<RunCard> = {}, host = 'this-box'): RunCard => card(id, undefined, { branch: `agent-${id}`, caller: { host, for: url, runner: { host, for: url } }, ...over }, host)

/** A pull request as GitHub answers it, with nothing on it unless said. */
function pr(number: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: `PR_${number}`, number, title: `Request ${number}`, url: `https://github.com/o/r/pull/${number}`, author: { login: 'dani' }, authorAssociation: 'COLLABORATOR', body: 'A change.', createdAt: BEFORE, headRefName: `b${number}`, isCrossRepository: false, mergeable: 'MERGEABLE', baseRef: { name: 'main', target: { committedDate: BEFORE } }, comments: { nodes: [] }, reviews: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: null } }] }, ...over }
}

/** An issue as GitHub answers it, with nothing on it unless said. */
function issue(number: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: `I_${number}`, number, title: `Issue ${number}`, url: `https://github.com/o/r/issues/${number}`, author: { login: 'rom' }, authorAssociation: 'OWNER', body: 'Something.', createdAt: BEFORE, comments: { nodes: [] }, ...over }
}

const answer = (prs: Record<string, unknown>[], issues: Record<string, unknown>[] = []): unknown => ({ data: { repository: { issues: { nodes: issues }, pullRequests: { nodes: prs } } } })

const comment = (login: string, body: string, createdAt: string, association = 'OWNER', id = `C-${login}`) => ({ id, author: { login }, authorAssociation: association, body, createdAt, url: `https://github.com/o/r/pull/1#c-${login}` })

const RED_CHECK = { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', completedAt: AFTER, detailsUrl: 'u-test' }] } } } }] } }

/** The run each answer continues, or what a new run is for. */
const who = (answers: { run?: string; for?: string }[]): string[] => answers.map(a => a.run ?? `new: ${a.for}`)

/** The answers as they are told, without what the look keeps of them (what each gives its run, and from when). */
const told = (answers: Answer[]) => answers.map(({ keys: _keys, since: _since, ...a }) => a)

test("a pull request is the run's that last worked on its branch, when that run is this machine's and has ended; one a run still works on, on any machine, is left to it", () => {
  const threads = parseThreads(answer([1, 2, 3].map(n => pr(n, { comments: { nodes: [comment('rom', '/agent Why?', AFTER)] } }))))
  const cards = [
    card('r1', 1),
    // A later run on the same branch, a follow-up: it is the one told.
    card('r1b', 1, { endedAt: '2026-10-19T10:30:00.000Z' }),
    card('r2', 2, {}, 'other-box'),
    card('r3', 3),
    (({ endedAt: _endedAt, ...going }) => ({ ...going, status: 'running' as const }))(card('r3b', 3, {}, 'other-box')),
    card('r4', undefined),
  ]
  assert.deepEqual(who(answersFor(threads, cards, 'this-box')), ['r1b'])
})

test("a pull request is the run's whose branch it is: one the run's record never learned, opened by its agent with no git host behind the run, is answered; a fork's of the same branch name is not", () => {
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

test("a pull request from the fork this machine pushes to is the run's whose branch it is, its red check too; another fork's of the same branch name is not", () => {
  const prs = [
    pr(8, { headRefName: 'agent-footer', isCrossRepository: true, headRepository: { nameWithOwner: 'dani/r' }, comments: { nodes: [comment('rom', '/agent From a fork.', AFTER)] } }),
    pr(9, { headRefName: 'agent-footer', isCrossRepository: true, headRepository: { nameWithOwner: 'Agent/R' }, ...RED_CHECK }),
  ]
  const cards = [card('r9', undefined, { branch: 'agent-footer' })]
  assert.deepEqual(
    answersFor(parseThreads(answer(prs), 'agent/r'), cards, 'this-box').map(a => a.text),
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
      [AFTER, '@rom commented (https://github.com/o/r/pull/1#c-rom):\nAsk `/agent`, it knows.'],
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
      '@rom on src/a.ts line 14 (https://github.com/o/r/pull/1#c-rom):\nNit.',
      '@dani reviewed (u-r3):\nLooks fine, one question.',
    ],
    "a maintainer's words without a call, apart: none of a passer-by's, an agent's, or a review with no words",
  )
  assert.deepEqual(read!.broken.map(c => c.line), ['The check "test" failed (u-test).', 'The check "ci/old" failed (u-old).', 'It conflicts with main, which moved since.'])
  assert.deepEqual(parseThreads({ errors: [{ message: 'no' }] }), [])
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
    // Everyone's words, a passer-by's too: what tells whether the run's account answered one.
    written: [
      { by: 'rom', at: BEFORE, body: '/agent add a README' },
      { by: 'rom', at: AFTER, body: '/agent in English.' },
      { by: 'rom', at: AFTER, body: 'Thanks.' },
      { by: 'someone', at: AFTER, body: '/agent please' },
    ],
  })
})

test('a run is told only what came after it ended, oldest first, under its thread; a thread with nothing new tells nothing', () => {
  const threads = parseThreads(
    answer([
      pr(1, { comments: { nodes: [comment('rom', '/agent Second.', '2026-10-19T12:00:00Z'), comment('rom', '/agent Seen before it ended.', BEFORE), comment('rom', '/agent First.', AFTER)] } }),
      pr(2, { comments: { nodes: [comment('rom', '/agent Old news.', BEFORE)] } }),
    ]),
  )
  assert.deepEqual(told(answersFor(threads, [card('r1', 1), card('r2', 2), card('r9', 9)], 'this-box')), [
    {
      run: 'r1',
      text: ['On your pull request #1 (https://github.com/o/r/pull/1), since your last turn began:', '- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent First.', '- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent Second.'].join('\n'),
      seen: ['C-rom', 'C-rom'],
    },
  ])
})

test("a run started for a thread is that thread's: an issue's call continues it, and so do its own pull request's red check and a maintainer's words there; on an issue and on a person's pull request it was called on, only a call does", () => {
  const issueUrl = 'https://github.com/o/r/issues/5'
  const threads = parseThreads(
    answer(
      [
        // The issue's run opened this one from its own branch: the agent's own.
        pr(31, { headRefName: 'agent-ri', ...RED_CHECK, comments: { nodes: [comment('rom', 'Why a new file?', SINCE)] } }),
        // Dani's, which an agent was called on: its run works on Dani's branch.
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
      ['rq', 'On pull request #32 (https://github.com/o/r/pull/32), since your last turn began:'],
    ],
  )
  assert.deepEqual(answersFor(threads, cards, 'this-box').find(a => 'run' in a && a.run === 'rq')?.text.split('\n').slice(1), ['- @rom commented (https://github.com/o/r/pull/1#c-rom):', '/agent fix the test'], "a person's red check, and words there with no call, are none of the agent's")
  assert.deepEqual(answersFor(threads, cards, 'this-box')[1]?.text.split('\n').slice(1), ['- @rom commented (https://github.com/o/r/pull/1#c-rom):', 'Why a new file?', '- The check "test" failed (u-test).'], 'on its own, a word with no call wakes it, with the red check')
})

test("a thread no run was ever on, where a maintainer called the agent since the row was switched on: a new run for it, on a pull request's branch; a fork's is worked on from no branch; nothing before then, nothing without a time", () => {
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
  // Issue 6 has a run still at work, on another machine: it is that run's.
  const cards = [(({ endedAt: _endedAt, ...going }) => ({ ...going, status: 'running' as const }))(forThread('r6', 'https://github.com/o/r/issues/6', {}, 'other-box'))]
  const answers = answersFor(threads, cards, 'this-box', SINCE)
  assert.deepEqual(answers, [
    { for: 'https://github.com/o/r/issues/5', text: 'You are called on issue #5 (https://github.com/o/r/issues/5), "Issue 5":\n- @rom opened it (https://github.com/o/r/issues/5):\n/agent add a README', seen: ['I_5'], by: 'rom' },
    { for: 'https://github.com/o/r/pull/30', branch: 'dark-mode', text: 'You are called on pull request #30 (https://github.com/o/r/pull/30), "Request 30", on its branch dark-mode:\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent the button is unreadable', seen: ['C-rom'], by: 'rom' },
    { for: 'https://github.com/o/r/pull/40', text: 'You are called on pull request #40 (https://github.com/o/r/pull/40), "Request 40", from a fork: you are not on its branch, and cannot push to it:\n- @rom opened it (https://github.com/o/r/pull/40):\n/agent please review', seen: ['PR_40'], by: 'rom' },
  ])
  assert.deepEqual(answersFor(threads, cards, 'this-box'), [], 'no time: no new run')
})

test("a thread whose run is another machine's is left to it, a call there too; one that ended here is continued, never started again", () => {
  const threads = parseThreads(answer([], [issue(5, { comments: { nodes: [comment('rom', '/agent go on', AFTER)] } })]))
  assert.deepEqual(answersFor(threads, [forThread('r5', 'https://github.com/o/r/issues/5', {}, 'other-box')], 'this-box', SINCE), [])
  assert.deepEqual(who(answersFor(threads, [forThread('r5', 'https://github.com/o/r/issues/5')], 'this-box', SINCE)), ['r5'])
})

test('the words a run is told, by their ids, for their 👀: a thread\'s text, a line comment and a review too; a red check is none', () => {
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

test('a look asks first whether anything changed, then reads every issue and pull request in one GitHub call, in the repository the working directory is in, and puts no 👀 yet; nothing to continue and no time asks GitHub nothing; GitHub that cannot answer throws', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-cache-'))
  try {
    const cache = join(dir, 'replies.json')
    const calls: string[][] = []
    const gh: GhRunner = async args => {
      calls.push(args)
      if (args[1] === 'graphql' && args[3]!.startsWith('query=mutation')) return '{}'
      return args[1] === 'graphql' ? JSON.stringify(answer([pr(1, { comments: { nodes: [comment('rom', '/agent Why?', AFTER)] } })])) : 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
    }
    const replies = await listReplies('/repo', { gh, host: 'this-box', runs: async () => [card('r1', 1), card('r2', 2)], cache })
    assert.deepEqual(replies, [{ run: 'r1', text: 'On your pull request #1 (https://github.com/o/r/pull/1), since your last turn began:\n- @rom commented (https://github.com/o/r/pull/1#c-rom):\n/agent Why?' }], 'the run and its words, as the scheduler reads them')
    assert.deepEqual(calls.map(c => c.slice(0, 3)), [
      ['api', '--include', 'repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1'],
      ['api', '--include', 'repos/{owner}/{repo}/issues/comments?sort=updated&direction=desc&per_page=1'],
      ['api', '--include', 'repos/{owner}/{repo}/pulls/comments?sort=updated&direction=desc&per_page=1'],
      repliesArgs().slice(0, 3),
    ])
    assert.deepEqual(repliesArgs().slice(0, 6), ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}'])

    calls.length = 0
    assert.deepEqual(await listReplies('/repo', { gh, host: 'this-box', runs: async () => [card('r2', 2, {}, 'other-box')], cache: join(dir, 'second.json') }), [])
    assert.deepEqual(calls, [])
    // With a time, a look is made with no run at all: a thread may call the agent.
    assert.deepEqual(who(await listReplies('/repo', { gh, host: 'this-box', runs: async () => [], cache: join(dir, 'third.json'), since: SINCE })), ['new: https://github.com/o/r/pull/1'])
    await assert.rejects(listReplies('/repo', { gh: async () => { throw new Error('gh: not logged in') }, host: 'this-box', runs: async () => [card('r1', 1)], cache }), /not logged in/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a 👀 is put only once its run really goes on, as that run's account, never the account that reads; a continue the scheduler could not start (its row's cap held by another run) is handed again at the next look, though nothing changed on GitHub (vikejs/vike#3820)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-handed-'))
  try {
    const cache = join(dir, 'replies.json')
    const read: string[][] = []
    const gh: GhRunner = async args => {
      read.push(args)
      if (args[1] === 'graphql') return JSON.stringify(answer([pr(1, { reviews: { nodes: [{ id: 'PRR_1', author: { login: 'rom' }, authorAssociation: 'MEMBER', body: '', state: 'COMMENTED', submittedAt: AFTER, url: 'u-r', comments: { nodes: [{ ...comment('rom', '/agent Could a better type drop the `!`?', AFTER, 'MEMBER', 'PRRC_1'), path: 'a.ts', line: 3 }] } }] } })]))
      // Nothing changes on GitHub after the first look.
      if (args.includes('If-None-Match: W/"e1"')) throw new Error('gh: HTTP 304')
      return 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
    }
    const reacted: { as: string | undefined; args: string[] }[] = []
    const actAs = async (as: string | undefined): Promise<GhRunner> => async args => (reacted.push({ as, args }), '{}')
    const ended = card('r1', 1, { caller: { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' } } })
    let runs = [ended]
    let now = Date.parse('2026-10-19T12:00:00Z')
    const look = () => listReplies('/repo', { gh, actAs, host: 'this-box', runs: async () => runs, cache, now: () => now })

    assert.deepEqual(who(await look()), ['r1'])
    assert.deepEqual(reacted, [], 'handed, not taken yet: no 👀')
    // The scheduler could not go on with it: another run holds the row's cap. The next look, 15 seconds on, hands it again.
    now += 15_000
    read.length = 0
    assert.deepEqual(who(await look()), ['r1'])
    assert.equal(read.at(-1)?.[1], 'graphql', 'read whole again, though GitHub said nothing changed')
    assert.deepEqual(reacted, [])
    // Now it goes on: the next look puts the 👀, as the run's account, and hands nothing.
    now += 15_000
    runs = [{ ...ended, status: 'running' }]
    assert.deepEqual(await look(), [])
    assert.deepEqual(reacted, [{ as: 'brillout-agent', args: seenArgs(['PRRC_1']) }])
    assert.ok(read.every(args => !args[3]?.startsWith('query=mutation')), 'the account that reads puts nothing')
    // Once only.
    now += 15_000
    assert.deepEqual(await look(), [])
    assert.equal(reacted.length, 1)

    // A run that went on and ended before the next look took it too; one with no account of its own puts it as the account runs use.
    const quick = join(dir, 'quick.json')
    reacted.length = 0
    runs = [card('r1', 1)]
    await listReplies('/repo', { gh, actAs, host: 'this-box', runs: async () => runs, cache: quick, now: () => now })
    runs = [card('r1', 1, { endedAt: new Date(now + 5_000).toISOString() })]
    now += 15_000
    await listReplies('/repo', { gh, actAs, host: 'this-box', runs: async () => runs, cache: quick, now: () => now })
    assert.deepEqual(reacted, [{ as: undefined, args: seenArgs(['PRRC_1']) }])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a look takes the fork this machine pushes to from origin's push address", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-fork-'))
  try {
    const gh: GhRunner = async args =>
      args[1] === 'graphql' && args[3]!.startsWith('query=mutation') ? '{}' : args[1] === 'graphql' ? JSON.stringify(answer([pr(9, { isCrossRepository: true, headRepository: { nameWithOwner: 'agent/r' }, comments: { nodes: [comment('rom', '/agent Why?', AFTER)] } })])) : 'HTTP/2.0 200 OK\n\n[]'
    const git = async (args: string[]) => (args.includes('--push') ? 'https://github.com/agent/r.git\n' : 'https://github.com/o/r.git\n')
    assert.deepEqual(who(await listReplies('/repo', { gh, git, host: 'this-box', runs: async () => [card('r9', 9)], cache: join(dir, 'replies.json') })), ['r9'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("on a machine shared by a team, a new run works as the agent account of whoever called last, its 👀 put as that account once the run started; a writer on no team, or with no account, starts none, and nothing is put on their thread", async () => {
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
    const accounts: Record<string, CalledAs> = {
      brillout: { ok: true, login: 'brillout-agent' },
      jo: { ok: false, why: '@jo has no GitHub account for their agents on this OpenAgent: no run was started.' },
    }
    const asked: string[] = []
    let runs: RunCard[] = []
    const cache = join(dir, 'look.json')
    const look = () => listReplies('/repo', { gh, actAs, host: 'this-box', runs: async () => runs, cache, since: SINCE, calledAs: async writer => (asked.push(writer), accounts[writer]) })
    const first = await look()
    assert.deepEqual(asked, ['brillout', 'jo'], 'the last call’s writer: brillout on #5')
    assert.deepEqual(first.map(one => ('for' in one ? [one.for, one.gitAccount] : [])), [['https://github.com/o/r/issues/5', 'brillout-agent']])
    assert.deepEqual([written, reacted], [[], []], "nothing on jo's thread, and no 👀 before the run started")
    // The scheduler started the run for #5: its 👀 comes, as the account it works as.
    runs = [forThread('r5', 'https://github.com/o/r/issues/5', { status: 'running' })]
    await look()
    assert.deepEqual(reacted, [{ as: 'brillout-agent', args: seenArgs(['C-1', 'C-2']) }])
    assert.deepEqual(written, [])
    // Once jo added an account, their call starts a run as it.
    accounts['jo'] = { ok: true, login: 'jo-agent' }
    assert.deepEqual((await look()).map(one => ('for' in one ? [one.for, one.gitAccount] : [])), [['https://github.com/o/r/issues/6', 'jo-agent']])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('outside Team mode a new run works as the account runs use: the check names none', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-solo-'))
  try {
    const gh: GhRunner = async args => (args[1] === 'graphql' && args[3]!.startsWith('query=mutation') ? '{}' : args[1] === 'graphql' ? JSON.stringify(answer([], [issue(5, { body: '/agent add a README', createdAt: AFTER })])) : 'HTTP/2.0 200 OK\n\n[]')
    assert.deepEqual(await listReplies('/repo', { gh, host: 'this-box', runs: async () => [], cache: join(dir, 'look.json'), since: SINCE, calledAs: async () => undefined }), [
      { for: 'https://github.com/o/r/issues/5', text: 'You are called on issue #5 (https://github.com/o/r/issues/5), "Issue 5":\n- @rom opened it (https://github.com/o/r/issues/5):\n/agent add a README' },
    ])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('when nothing changed, a look reads nothing more, but for the whole read once a minute; a change is read at once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-cache-'))
  try {
    const cache = join(dir, 'replies.json')
    let changed = true
    const calls: string[][] = []
    const gh: GhRunner = async args => {
      calls.push(args)
      // Nothing new for the run: nothing handed, which a look would read again.
      if (args[1] === 'graphql') return JSON.stringify(answer([pr(1, { comments: { nodes: [comment('rom', '/agent Why?', BEFORE)] } })]))
      if (!changed && args.includes('If-None-Match: W/"e1"')) throw new Error('gh: HTTP 304')
      return 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
    }
    let now = 1_000_000
    const look = () => listReplies('/repo', { gh, host: 'this-box', runs: async () => [card('r1', 1)], cache, now: () => now })
    await look()
    assert.equal(calls.at(-1)?.[1], 'graphql', 'the first look reads it all')
    changed = false
    calls.length = 0
    now += 15_000
    assert.deepEqual(await look(), [], 'nothing changed: nothing read')
    assert.deepEqual(calls.map(c => c[1]), ['--include', '--include', '--include'], 'three free questions, each with the answer it last had')
    assert.ok(calls.every(c => c.includes('If-None-Match: W/"e1"')))
    now += WHOLE_READ_EVERY_MS
    calls.length = 0
    await look()
    assert.equal(calls.at(-1)?.[1], 'graphql', 'a minute on: the whole read, for reviews, checks and conflicts')
    changed = true
    now += 5_000
    calls.length = 0
    await look()
    assert.equal(calls.at(-1)?.[1], 'graphql', 'a change is read at once')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a removed project's looks are forgotten: the cache in its clone's .git, and the folder once nothing else is in it", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-forget-'))
  try {
    const kept = join(dir, '.git', 'openagent')
    await mkdir(kept, { recursive: true })
    await writeFile(join(kept, 'replies.json'), '{}')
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

test("on the agent's own pull request, every maintainer's comment, review and line comment since its run ended wakes it with no /agent, all in one wake, oldest first; never a passer-by's, an agent's, its own text, or what came before it ended", () => {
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
      run: 'r1',
      text: [
        'On your pull request #3820 (https://github.com/o/r/pull/3820), since your last turn began:',
        '- @rom reviewed (u-review):\nMostly good.',
        '- @rom on src/a.ts line 7 (https://github.com/o/r/pull/3820#discussion_r1):\nSuggestion: use `satisfies` here.',
        '- @rom commented (https://github.com/o/r/pull/1#c-rom):\nThanks, one more thing below.',
      ].join('\n'),
      seen: ['PRR_1', 'PRRC_1', 'IC_4'],
    },
  ])
  assert.deepEqual(answersFor(threads, [card('r1', 3820)], 'this-box', SINCE).length, 1, 'with a time too, it continues the run, starts none')
  assert.deepEqual(answersFor(threads, [], 'this-box', SINCE), [], 'no run made its branch: no call, no new run')
})

test("a session with no project that worked on a copy of the project is the run of the pull request its record names as its copy's: every maintainer's word on it wakes it, as on a run's own (vikejs/vike#3827)", () => {
  // From the fork this machine's agent pushed to by a remote of its own: no branch of the project's, a fork's.
  const threads = parseThreads(
    answer([
      pr(3827, { isCrossRepository: true, headRepository: { nameWithOwner: 'brillout-agent/r' }, comments: { nodes: [comment('rom', 'Please also handle the server side.', AFTER, 'MEMBER', 'IC_1')] } }),
      pr(3828, { comments: { nodes: [comment('rom', 'Not yours.', AFTER, 'MEMBER', 'IC_2')] } }),
    ]),
  )
  const session = card('s1', undefined, { caller: { host: 'this-box', runner: { host: 'this-box' }, copyPrs: [{ repo: 'r', number: 3827, url: 'https://github.com/o/r/pull/3827' }] } })
  assert.deepEqual(told(answersFor(threads, [session], 'this-box')), [
    {
      run: 's1',
      text: ['On your pull request #3827 (https://github.com/o/r/pull/3827), since your last turn began:', '- @rom commented (https://github.com/o/r/pull/1#c-rom):\nPlease also handle the server side.'].join('\n'),
      seen: ['IC_1'],
    },
  ])
})

test("a word that lands on the run's own pull request while its turn works wakes it once that turn ends; what came before the turn began, it was handed or left, and wakes it no more (vikejs/vike#3841)", () => {
  // Its first turn left a red check; the comment that woke its second turn came before that turn began.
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
        commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', completedAt: '2026-12-06T14:20:00Z', detailsUrl: 'u-test' }] } } } }] },
      }),
    ]),
  )
  // It began at 14:00, and its last turn worked from 15:12 to 15:20.
  const turn = (startedAt: string, endedAt: string): RunCard => card('r1', 3841, { startedAt: '2026-12-06T14:00:00.000Z', turnStartedAt: startedAt, endedAt })
  assert.deepEqual(told(answersFor(threads, [turn('2026-12-06T15:12:00.000Z', '2026-12-06T15:20:00.000Z')], 'this-box')), [
    {
      run: 'r1',
      text: ["On your pull request #3841 (https://github.com/o/r/pull/3841), since your last turn began:", "- @brillout on src/a.ts line 3 (https://github.com/o/r/pull/3841#discussion_r1):\nWhy? Let's remove?"].join('\n'),
      seen: ['PRRC_1'],
    },
  ])
  assert.deepEqual(answersFor(threads, [turn('2026-12-06T15:20:10.000Z', '2026-12-06T15:30:00.000Z')], 'this-box'), [], 'the turn it woke was handed it: nothing wakes the run twice')
  assert.deepEqual(answersFor(threads, [card('r1', 3841, { startedAt: '2026-12-06T14:00:00.000Z', endedAt: '2026-12-06T15:20:00.000Z' })], 'this-box'), [], 'a record that says no turn counts from its end')
})

test("what lands on a working run's thread is queued to it at once, for after its turn, each thing once, as its account's 👀; once the run ended nothing of it is handed again, and what came after a hand and before the turn it woke is queued then, not lost (vikejs/vike#3841)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-queue-'))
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
    const queued: { run: string; message: { text: string; id: string; later: true; group?: string } }[] = []
    let takes = true
    const queue = async (run: RunCard, message: { text: string; id: string; later: true; group?: string }) => (takes && queued.push({ run: run.id, message }), takes)
    const caller = { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' } }
    // Its turn began at 15:12 and works on.
    const working = (turnStartedAt: string): RunCard => ({ id: 'r1', startedAt: '2026-12-06T14:00:00.000Z', turnStartedAt, status: 'running', branch: 'b3841', caller })
    const ended = (turnStartedAt: string, endedAt: string): RunCard => ({ ...working(turnStartedAt), status: 'done', endedAt })
    let runs = [working('2026-12-06T15:12:00.000Z')]
    const look = () => listReplies('/repo', { gh, actAs, host: 'this-box', runs: async () => runs, cache, queue })
    const texts = () => queued.map(q => q.message.text)

    // Asked before the turn began: the turn's prompt had it. Asked at 15:18:34, while it works: queued at once, with a check that turned red meanwhile.
    said.push(lineComment('r0', 'Use the helper.', '2026-12-06T15:05:00Z'), lineComment('r1', "Why? Let's remove?", '2026-12-06T15:18:34Z'))
    red = '2026-12-06T15:15:00Z'
    assert.deepEqual(await look(), [], 'the scheduler is told nothing: the run has it')
    assert.deepEqual(texts(), ['The check "test" failed on #3841.\nu-test\n\n@brillout on #3841, src/a.ts line 3: Why? Let\'s remove?\nhttps://github.com/o/r/pull/3841#discussion_r1\n\nAnswer only what you have not answered yet.'])
    assert.equal(queued[0]!.run, 'r1')
    assert.equal(queued[0]!.message.later, true)
    assert.equal(queued[0]!.message.group, 'github', 'the next of them joins it while it waits')
    assert.match(queued[0]!.message.id, /^github-/)
    assert.deepEqual(reacted, [{ as: 'brillout-agent', ids: ['r1'] }], "its 👀, as the run's account")

    // Nothing new: nothing queued again. A second word: only it is queued.
    assert.deepEqual(await look(), [])
    assert.equal(queued.length, 1)
    said.push(lineComment('r2', 'And rename it.', '2026-12-06T15:19:10Z'))
    await look()
    assert.deepEqual(texts().slice(1), ['@brillout on #3841, src/a.ts line 3: And rename it.\nhttps://github.com/o/r/pull/3841#discussion_r2\n\nAnswer only what you have not answered yet.'])

    // The person removed the queued prompt, or it was the next turn's prompt: either way the run was given it. Its turn
    // ended at 15:20 with all of it given: nothing is handed, the red check it may have chosen to leave neither.
    runs = [ended('2026-12-06T15:12:00.000Z', '2026-12-06T15:20:00.000Z')]
    assert.deepEqual(await look(), [])

    // A word after it ended is handed, as before. One that lands after that hand and before the turn it woke begins is
    // queued to that turn, not lost.
    said.push(lineComment('r3', 'Ping.', '2026-12-06T15:25:00Z'))
    assert.deepEqual(who(await look()), ['r1'])
    said.push(lineComment('r4', 'One more.', '2026-12-06T15:25:30Z'))
    runs = [working('2026-12-06T15:25:40.000Z')]
    assert.deepEqual(await look(), [])
    assert.deepEqual(texts().slice(2), ['@brillout on #3841, src/a.ts line 3: One more.\nhttps://github.com/o/r/pull/3841#discussion_r4\n\nAnswer only what you have not answered yet.'], 'the handed word is not queued again')

    // A run that ended as its words came does not have them: they are handed at the next look, once it ended.
    takes = false
    said.push(lineComment('r5', 'Last one.', '2026-12-06T15:27:00Z'))
    assert.deepEqual(await look(), [])
    takes = true
    runs = [ended('2026-12-06T15:25:40.000Z', '2026-12-06T15:27:05.000Z')]
    const handed = await look()
    assert.deepEqual(handed.map(a => a.text.split('\n').slice(1)), [['- @brillout on src/a.ts line 3 (https://github.com/o/r/pull/3841#discussion_r5):', 'Last one.']])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a working run of another machine is left to it; one of this machine has only what came since its turn began queued, when nothing was given it yet', () => {
  const threads = parseThreads(answer([pr(1, { comments: { nodes: [comment('rom', 'Before.', '2026-12-06T15:00:00Z', 'OWNER', 'IC_0'), comment('rom', 'During.', '2026-12-06T15:18:00Z', 'OWNER', 'IC_1')] } })]))
  const going = (host: string): RunCard => ({ id: 'r1', startedAt: '2026-12-06T14:00:00.000Z', turnStartedAt: '2026-12-06T15:12:00.000Z', status: 'running', branch: 'b1', caller: { host, runner: { host } } })
  assert.deepEqual(answersFor(threads, [going('other-box')], 'this-box'), [])
  assert.deepEqual(answersFor(threads, [going('this-box')], 'this-box'), [{ run: 'r1', text: '@rom on #1: During.\nhttps://github.com/o/r/pull/1#c-rom\n\nAnswer only what you have not answered yet.', parts: [{ key: 'IC_1@2026-12-06T15:18:00Z', text: '@rom on #1: During.\nhttps://github.com/o/r/pull/1#c-rom' }], seen: ['IC_1'], keys: ['IC_1@2026-12-06T15:18:00Z'], since: '2026-12-06T15:12:00.000Z', queue: true }])
  assert.deepEqual(answersFor(threads, [going('this-box')], 'this-box', undefined, [{ run: 'r1', since: '2026-12-06T15:12:00.000Z', keys: ['IC_1@2026-12-06T15:18:00Z'] }]), [], 'given: never again')
  assert.deepEqual(who(answersFor(threads, [going('this-box')], 'this-box', undefined, [{ run: 'r1', since: '2026-12-06T14:30:00.000Z', keys: ['IC_1@2026-12-06T15:18:00Z'] }])), ['r1'], 'its window began before this turn: what it was not given since is new')
})

/** A line comment on pull request 3841, in the thread `root` began, or beginning one. */
const lineSaid = (id: string, login: string, body: string, at: string, root?: string, association = 'OWNER') => ({ ...comment(login, body, at, association, id), path: 'src/a.ts', line: 3, url: `https://github.com/o/r/pull/3841#discussion_${id}`, ...(root !== undefined ? { replyTo: { id: root } } : {}) })
const onPr = (lines: Record<string, unknown>[], comments: Record<string, unknown>[] = []) => answer([pr(3841, { comments: { nodes: comments }, reviews: { nodes: [{ id: 'PRR_1', author: { login: 'brillout' }, authorAssociation: 'OWNER', body: '', state: 'COMMENTED', submittedAt: '2026-12-06T15:00:00Z', url: 'u-r', comments: { nodes: lines } }] } })])

test("what no longer asks a run anything: a line comment its account answered in that comment's thread, a comment it answered with words that link or quote it, one written anew, and one GitHub knows no more; never someone else's answer, one that only fell out of the read, or a red check", async () => {
  const at = (minute: number) => `2026-12-06T15:${String(minute).padStart(2, '0')}:00Z`
  const threads = parseThreads(
    onPr(
      [
        lineSaid('r1', 'brillout', 'Why?', at(10)),
        lineSaid('r1a', 'brillout-agent', 'Because the API needs it.', at(11), 'r1', 'NONE'),
        lineSaid('r2', 'brillout', 'Rename it?', at(12)),
        lineSaid('r2a', 'rom', 'Agreed.', at(13), 'r2', 'MEMBER'),
        lineSaid('r3', 'brillout', 'Edited words.', at(14)),
      ],
      [comment('brillout', 'Add a test.', at(15), 'OWNER', 'IC_1'), comment('brillout', 'And docs.', at(16), 'OWNER', 'IC_2'), { ...comment('brillout-agent', '> Add a test.\n\nDone in 3f2a.', at(17), 'NONE', 'IC_3'), url: 'u-3' }],
    ),
  )
  const asked: string[][] = []
  const gone = async (ids: string[]) => (asked.push(ids), new Set(['r4']))
  const keys = ['r1@' + at(10), 'r2@' + at(12), 'r3@2026-12-06T15:13:30Z', 'r4@' + at(9), 'r5@' + at(8), 'IC_1@' + at(15), 'IC_2@' + at(16), 'The check "test" failed (u-test).@' + at(5)]
  assert.deepEqual(await noLongerAsked(threads, keys, 'brillout-agent', gone), ['r1@' + at(10), 'r3@2026-12-06T15:13:30Z', 'IC_1@' + at(15), 'r4@' + at(9)])
  assert.deepEqual(asked, [['r4', 'r5']], 'GitHub is asked only of the ids the read had none of')
  assert.deepEqual(await noLongerAsked(threads, keys.slice(0, 2), undefined, gone), [], 'a run that names no account answered nothing')
})

test('which ids GitHub knows no more is read from the one call that asks of them all; any other failure throws', async () => {
  const gh: GhRunner = async args => {
    if (args.at(-1)!.includes('"PRRC_gone"')) throw new Error("gh: Could not resolve to a node with the global id of 'PRRC_gone'")
    if (args.at(-1)!.includes('"down"')) throw new Error('gh: HTTP 502')
    return '{}'
  }
  assert.deepEqual([...(await goneFrom(gh, '/repo')(['PRRC_here', 'PRRC_gone']))], ['PRRC_gone'])
  assert.deepEqual([...(await goneFrom(gh, '/repo')(['PRRC_here']))], [])
  await assert.rejects(goneFrom(gh, '/repo')(['down']), /502/)
})

test("each look takes out of a working run's queued GitHub message what its account answered meanwhile and what is gone, once; a comment it answered before any look is never queued (vikejs/vike#3841)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'replies-drop-'))
  try {
    let lines: Record<string, unknown>[] = []
    let etag = 0
    const gh: GhRunner = async args => (args[1] !== 'graphql' ? `HTTP/2.0 200 OK\nEtag: W/"e${++etag}"\n\n[]` : args[3]!.startsWith('query=mutation') ? '{}' : JSON.stringify(onPr(lines)))
    const queued: { text: string; parts?: { key: string }[]; note?: string }[] = []
    const dropped: { group: string; keys: readonly string[] }[] = []
    const run: RunCard = { id: 'r1', startedAt: '2026-12-06T15:00:00.000Z', turnStartedAt: '2026-12-06T15:00:00.000Z', status: 'running', branch: 'b3841', caller: { host: 'this-box', gitAccount: 'brillout-agent', runner: { host: 'this-box' } } }
    const look = () =>
      listReplies('/repo', {
        gh,
        actAs: async () => async () => '{}',
        host: 'this-box',
        runs: async () => [run],
        cache: join(dir, 'replies.json'),
        queue: async (_run, message) => (queued.push(message), true),
        drop: async (_run, group, keys) => void dropped.push({ group, keys }),
        gone: async ids => new Set(ids.filter(id => id === 'r4817910313')),
      })
    lines = [lineSaid('r1', 'brillout', 'Why?', '2026-12-06T15:10:00Z'), lineSaid('r4817910313', 'brillout', 'Remove it?', '2026-12-06T15:11:00Z'), lineSaid('r3', 'brillout', 'Typo.', '2026-12-06T15:12:00Z')]
    await look()
    assert.deepEqual(queued.map(m => m.parts?.map(p => p.key)), [['r1@2026-12-06T15:10:00Z', 'r4817910313@2026-12-06T15:11:00Z', 'r3@2026-12-06T15:12:00Z']])
    assert.equal(queued[0]!.note, 'Answer only what you have not answered yet.')
    assert.match(queued[0]!.text, /\n\nAnswer only what you have not answered yet\.$/, 'one plain line, at its end')
    assert.deepEqual(dropped, [])

    // The agent read the pull request on its own and answered "Why?" in its thread; "Remove it?" was deleted and written again on another line.
    lines = [lineSaid('r1', 'brillout', 'Why?', '2026-12-06T15:10:00Z'), lineSaid('r1a', 'brillout-agent', 'Because.', '2026-12-06T15:13:00Z', 'r1', 'NONE'), lineSaid('r3', 'brillout', 'Typo.', '2026-12-06T15:12:00Z'), lineSaid('r5', 'brillout', 'Remove it?', '2026-12-06T15:14:00Z')]
    await look()
    assert.deepEqual(dropped, [{ group: 'github', keys: ['r1@2026-12-06T15:10:00Z', 'r4817910313@2026-12-06T15:11:00Z'] }])
    assert.deepEqual(queued.slice(1).map(m => m.parts?.map(p => p.key)), [['r5@2026-12-06T15:14:00Z']], 'the comment written again is a thing of its own')
    // Once only.
    await look()
    assert.equal(dropped.length, 1)

    // A comment its account answered before any look saw it is not queued.
    lines = [...lines, lineSaid('r6', 'brillout', 'And this?', '2026-12-06T15:15:00Z'), lineSaid('r6a', 'brillout-agent', 'Done.', '2026-12-06T15:15:30Z', 'r6', 'NONE')]
    await look()
    assert.equal(queued.length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
