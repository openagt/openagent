import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { memorySettings } from '@openagt/plugins/testing'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { SessionCard } from '@openagt/sessions'
import { ISSUES_READ_EVERY_MS, listNewThreads as listNewThreadsOf, listSessionsOnIssues, newThreads as newThreadsOf, newThreadsArgs, sessionsOnIssues, writesArgs } from './issues.js'
import { readOwed } from './owed.js'
import { NAMES_A_PERSON, seenArgs } from './replies.js'
import type { RepoReply } from './auto-reply.js'

// The new issues an agent answers (#2588): opened since the automation was switched on, and none that a
// session, an agent or a maintainer has already taken.

const SINCE = '2026-12-08T16:00:00Z'
const LATER = '2026-12-08T16:05:00Z'

/** As in a repo where auto reply is on, since before all of these. */
const listNewThreads: typeof listNewThreadsOf = (repo, settings, deps) => listNewThreadsOf(repo, settings, { autoReply: async () => ({ on: '2026-12-01T00:00:00Z' }), lastDiscussion: async () => undefined, ...deps })
const newThreads = (output: unknown, cards: readonly SessionCard[], since: string, ...rest: Parameters<typeof newThreadsOf> extends [unknown, unknown, unknown, ...infer Rest] ? Rest : never) =>
  newThreadsOf(output, cards, { issues: Date.parse(since), agentIssues: Date.parse(since), discussions: Date.parse(since) }, ...rest)

/** An issue as GitHub answers it: opened after the automation was switched on by a collaborator, who can write to the project, nothing on it, unless said. */
const issue = (number: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({ number, title: `Issue ${number}`, url: `https://github.com/o/r/issues/${number}`, createdAt: LATER, body: 'It breaks.', author: { login: 'dani' }, authorAssociation: 'COLLABORATOR', comments: { nodes: [] }, ...over })
const answer = (issues: Record<string, unknown>[]): unknown => ({ data: { repository: { issues: { nodes: issues } } } })
const comment = (login: string, body: string, authorAssociation = 'NONE') => ({ author: { login }, authorAssociation, body })
const forIssue = (number: number): SessionCard => ({ id: `r${number}`, startedAt: LATER, status: 'running', caller: { for: `https://github.com/o/r/issues/${number}` } })
const numbers = (found: { for: string }[]): number[] => found.map(item => Number(item.for.split('/').at(-1)))

test("a new issue is told as what its session is for, with who opened it; only someone who can write to the project starts a session: an outsider's issue starts nothing", () => {
  assert.deepEqual(newThreads(answer([issue(9), issue(10, { author: { login: 'rom' }, authorAssociation: 'OWNER', title: 'Dark mode' }), issue(11, { author: null }), issue(12, { author: { login: 'eve' }, authorAssociation: 'NONE' }), issue(13, { authorAssociation: 'CONTRIBUTOR' })]), [], SINCE), [
    { for: 'https://github.com/o/r/issues/9', text: 'A new issue: #9, "Issue 9" (https://github.com/o/r/issues/9), opened by @dani, who can write to the project.', by: 'dani', comments: [], box: 'issues' },
    { for: 'https://github.com/o/r/issues/10', text: 'A new issue: #10, "Dark mode" (https://github.com/o/r/issues/10), opened by @rom, who can write to the project.', by: 'rom', comments: [], box: 'issues' },
    { for: 'https://github.com/o/r/issues/11', text: 'A new issue: #11, "Issue 11" (https://github.com/o/r/issues/11), opened by someone, who can write to the project.', comments: [], box: 'issues' },
  ])
})

test("left out: opened before the automation was switched on, one a session is for, one that calls the agent, one an agent answered, one a maintainer commented on, an outsider's; a person's issue with an agent's mark in its body is answered, and so is one an agent's account opened (#3093)", () => {
  const issues = [
    issue(1),
    issue(2, { createdAt: '2026-12-08T15:59:00Z' }),
    issue(3),
    issue(4, { body: '/agent fix it' }),
    issue(5, { authorAssociation: 'MEMBER', body: 'Fix it, @octo-agent' }),
    // A person's issue is theirs, whatever its body holds: 🤖, or an agent's words pasted with their mark.
    issue(6, { body: 'Found by a session.\n\n<!-- openagent -->' }),
    issue(14, { body: 'The 🤖 header overlaps the title.' }),
    issue(7, { author: { login: 'octo-agent' } }),
    // An agent's account that cannot write to the project opens an outsider's issue.
    issue(15, { author: { login: 'octo-agent' }, authorAssociation: 'NONE' }),
    issue(8, { comments: { nodes: [comment('octo-agent', 'Fixing this now.\n\n<!-- openagent -->')] } }),
    issue(11, { comments: { nodes: [comment('rom', 'Known, see #3.', 'OWNER')] } }),
    // An outsider's issue, its /agent too, starts nothing: a maintainer calls the agent there.
    issue(12, { authorAssociation: 'NONE', body: '/agent please' }),
    // Someone else's comment takes nothing.
    issue(13, { comments: { nodes: [comment('eve', 'Same here.')] } }),
  ]
  const found = newThreads(answer(issues), [forIssue(3)], SINCE, ['octo-agent'])
  assert.deepEqual(numbers(found), [1, 6, 14, 7, 13])
  assert.deepEqual(found.find(one => one.for.endsWith('/7'))?.text, 'A new issue: #7, "Issue 7" (https://github.com/o/r/issues/7), opened by @octo-agent, one of OpenAgent\'s accounts, which can write to the project.')
})

test("whoever opened an issue adding to it in a comment takes nothing: it is answered, as #2848 was not (#2877); their comment that calls the agent, or another maintainer's, leaves it out", () => {
  const rom = (number: number, ...comments: ReturnType<typeof comment>[]) => issue(number, { author: { login: 'Rom' }, authorAssociation: 'MEMBER', comments: { nodes: comments } })
  const issues = [
    rom(1, comment('rom', 'Also improve the text styles.', 'MEMBER'), comment('Rom', 'I think the confirmation popup is superfluous?', 'MEMBER')),
    rom(2, comment('rom', 'Also this.', 'MEMBER'), comment('dani', 'I am on it.', 'COLLABORATOR')),
    rom(3, comment('rom', '/agent fix it', 'MEMBER')),
    rom(4, comment('rom', 'Over to you, @octo-agent.', 'MEMBER')),
    rom(5, comment('rom', 'More details.', 'MEMBER'), comment('eve', 'Same here.')),
  ]
  assert.deepEqual(numbers(newThreads(answer(issues), [], SINCE, ['octo-agent'])), [1, 5])
})

test("a maintainer's @ of a person's own account calls nobody, even when OpenAgent is signed in to GitHub as them: the issue is answered; one with an agent account's 👀 was taken by an agent elsewhere (#2665), one with anyone else's was not (#3323)", () => {
  const eyes = (...logins: string[]) => ({ reactions: { nodes: logins.map(login => ({ user: { login } })) } })
  const issues = [
    issue(1, { author: { login: 'brillout' }, authorAssociation: 'MEMBER', body: '@suleimansh Optional, as you wish.' }),
    issue(2, { author: { login: 'brillout' }, authorAssociation: 'MEMBER', body: '@suleimansh-agent Optional, as you wish.' }),
    issue(3, eyes('suleimansh-agent')),
    // Whoever opened it watching their own issue takes nothing.
    issue(4, eyes('dani')),
    // #3322: an OpenAgent working as a person's own account put its 👀 and never answered; nor does a person's by hand say an agent took it.
    issue(5, eyes('suleimansh')),
    issue(6, eyes('eve', 'nitedani-agent')),
  ]
  assert.deepEqual(numbers(newThreads(answer(issues), [], SINCE, ['suleimansh', 'suleimansh-agent'], ['SuleimanSh'])), [1, 4, 5])
})

test("a report posted from the dashboard as an agent's account for a person is that person's issue (#2973): their comments are more of it, their 👀 takes nothing; one with no reporter, or naming an agent, is the agent's own (#3093)", () => {
  const reported = (number: number, line: string, over: Record<string, unknown> = {}) =>
    issue(number, { author: { login: 'suleimansh-agent' }, authorAssociation: 'COLLABORATOR', body: `${line}\n\nThe warning only says to run a command.\n\n<sub>Page \`/settings/safe\`</sub>`, ...over })
  const by = "_Reported by Suleiman Shahbari (@suleimansh), from OpenAgent's dashboard._"
  const issues = [
    reported(1, by),
    // An outsider's report, as GitHub says of the account it was posted as: whether they can write is asked after.
    reported(2, "_Reported by @eve, from OpenAgent's dashboard._", { authorAssociation: 'NONE' }),
    reported(3, "_Reported by Suleiman, from OpenAgent's dashboard._"),
    reported(4, "_Reported by @octo-agent, from OpenAgent's dashboard._"),
    reported(5, 'Found by a session.'),
    reported(6, by, { comments: { nodes: [comment('suleimansh', 'It is on the Safe page.', 'OWNER')] }, reactions: { nodes: [{ user: { login: 'suleimansh' } }] } }),
    reported(7, by, { comments: { nodes: [comment('rom', 'Known, see #3.', 'MEMBER')] } }),
  ]
  const found = newThreads(answer(issues), [], SINCE, ['suleimansh-agent', 'octo-agent'])
  // #4 names an agent with its @: a call, which the calls' look answers.
  assert.deepEqual(numbers(found), [1, 2, 3, 5, 6])
  assert.deepEqual([3, 5].map(n => found.find(one => one.for.endsWith(`/${n}`))?.by), ['suleimansh-agent', 'suleimansh-agent'])
  assert.deepEqual(found[0], {
    for: 'https://github.com/o/r/issues/1',
    text: `A new issue: #1, "Issue 1" (https://github.com/o/r/issues/1), reported from OpenAgent's dashboard by @suleimansh, who can write to the project, and posted as @suleimansh-agent.`,
    by: 'suleimansh',
    comments: [],
    box: 'issues',
    reported: true,
  })
  assert.deepEqual(found.find(one => one.for.endsWith('/2'))?.by, 'eve')
  // A person who writes the line in their own issue opens it as themselves: it is theirs.
  assert.deepEqual(newThreads(answer([issue(8, { body: by })]), [], SINCE, ['suleimansh-agent']).map(one => one.by), ['dani'])
})

test("a report posted for a person starts a session, theirs, only when GitHub says they can write to the project; asked once a look for each (#2973)", async () => {
  const report = (number: number, login: string) => issue(number, { author: { login: 'suleimansh-agent' }, body: `_Reported by @${login}, from OpenAgent's dashboard._\n\nIt breaks.` })
  const asked: string[][] = []
  const found = await listNewThreads('/repo', memorySettings(), {
    since: SINCE,
    gh: async args => {
      asked.push(args)
      if (args[1] === 'graphql') return JSON.stringify(answer([report(1, 'suleimansh'), report(2, 'eve'), report(3, 'suleimansh'), report(4, 'mallory'), issue(5)]))
      if (args[1]!.endsWith('/permission')) return args[1]!.includes('/suleimansh/') ? 'true\n' : args[1]!.includes('/eve/') ? 'false\n' : Promise.reject(new Error('HTTP 404'))
      return 'HTTP/2.0 200 OK\n\n[]'
    },
    sessions: async () => [],
    agents: () => ['suleimansh-agent'],
    people: async () => ['suleimansh'],
    calledAs: async opener => (opener === 'suleimansh' ? 'suleimansh-agent' : undefined),
  })
  assert.deepEqual(
    found.map(({ text: _text, ...item }) => ({ ...item, for: Number(item.for.split('/').at(-1)) })),
    [{ for: 1, by: 'suleimansh', gitAccount: 'suleimansh-agent' }, { for: 3, by: 'suleimansh', gitAccount: 'suleimansh-agent' }, { for: 5, by: 'dani', guest: true }],
  )
  assert.deepEqual(asked.filter(args => args[1]!.endsWith('/permission')), [writesArgs('suleimansh'), writesArgs('eve'), writesArgs('mallory')])
  assert.deepEqual(writesArgs('suleimansh'), ['api', 'repos/{owner}/{repo}/collaborators/suleimansh/permission', '--jq', '.user.permissions.push'])
})

test('new issues that wait for a session are told oldest first, though GitHub lists the newest first: the next free session takes the one that waited longest (#3090)', () => {
  const listed = [issue(3, { createdAt: '2026-12-08T16:20:00Z' }), issue(2, { createdAt: '2026-12-08T16:10:00Z' }), issue(1)]
  assert.deepEqual(numbers(newThreads(answer(listed), [forIssue(1)], SINCE)), [2, 3])
})

test('listNewThreads asks whether an issue changed, then reads the issues opened last, newest first, in one gh call from the project, and the sessions of its records', async () => {
  const asked: { args: string[]; cwd: string }[] = []
  const found = await listNewThreads('/repo', memorySettings(), {
    since: SINCE,
    gh: async (args, cwd) => (asked.push({ args, cwd }), args[1] === 'graphql' ? JSON.stringify(answer([issue(2), issue(1)])) : 'HTTP/2.0 200 OK\n\n[]'),
    sessions: async () => [forIssue(1)],
    agents: () => [],
    people: async () => [],
    calledAs: async () => undefined,
  })
  assert.deepEqual(numbers(found), [2])
  assert.deepEqual(asked.map(one => one.cwd), ['/repo', '/repo'])
  assert.deepEqual(asked[0]!.args, ['api', '--include', 'repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1'])
  assert.deepEqual(asked[1]!.args, newThreadsArgs())
  assert.match(newThreadsArgs().at(-1)!, /issues\(states: OPEN, first: 20, orderBy: \{ field: CREATED_AT, direction: DESC \}\)/)
})

test('when no issue changed since a read that found no new issue, a look reads nothing, but every five minutes, for a 👀 an agent elsewhere put; one that found one reads again at the next look, until none is left', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'issues-cache-'))
  try {
    let changed = true
    let open = [issue(1)]
    const reads: string[] = []
    const gh = async (args: string[]) => {
      if (args[1] === 'graphql') return (reads.push('read'), JSON.stringify(answer(open)))
      if (!changed && args.includes('If-None-Match: W/"e1"')) throw new Error('gh: HTTP 304')
      return 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
    }
    let now = 1_000_000
    const look = () => listNewThreads(dir, memorySettings(), { since: SINCE, gh, sessions: async () => [], agents: () => [], people: async () => [], calledAs: async () => undefined, now: () => now, cache: join(dir, 'issues.json') })
    assert.deepEqual(numbers(await look()), [1])
    // Its session not started yet (the automation's cap is held): read again, though nothing changed, as an agent elsewhere may take it.
    changed = false
    now += 30_000
    assert.deepEqual(numbers(await look()), [1])
    assert.equal(reads.length, 2)
    // Answered elsewhere, someone's 👀 on it, which changes no issue: the read finds none, and the next looks read nothing.
    open = [issue(1, { reactions: { nodes: [{ user: { login: 'octo-agent' } }] } })]
    now += 30_000
    assert.deepEqual(await look(), [])
    now += 30_000
    assert.deepEqual(await look(), [])
    assert.equal(reads.length, 3, 'nothing changed: nothing read')
    now += ISSUES_READ_EVERY_MS
    await look()
    assert.equal(reads.length, 4, 'five minutes on: read')
    assert.equal(ISSUES_READ_EVERY_MS, 5 * 60_000)
    // A new issue changes the answer to the question: read at once.
    changed = true
    open = [issue(2)]
    now += 30_000
    assert.deepEqual(numbers(await look()), [2])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a new issue gets 👀 as it is first told, as its session's account, and is told again with no second 👀 until a session takes it: the check's own 👀 is no other agent's (#2829)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'issues-seen-'))
  try {
    const eyes = (login: string) => ({ reactions: { nodes: [{ user: { login } }] } })
    let open = [issue(2, { author: { login: 'brillout' }, authorAssociation: 'MEMBER' }), issue(1)]
    let cards: SessionCard[] = []
    let refused = false
    let runsAs = 'octo-agent'
    const put: string[] = []
    const actAs = async (login: string | undefined) => async (args: string[]) => {
      put.push(`${login ?? 'sessions'} ${args.slice(5).join(' ')}`)
      if (refused) throw new Error('HTTP 403')
      return '{}'
    }
    const gh = async (args: string[]) => (args[1] === 'graphql' ? JSON.stringify(answer(open)) : 'HTTP/2.0 200 OK\n\n[]')
    const look = () =>
      listNewThreads(dir, memorySettings(), { since: SINCE, gh, actAs, sessions: async () => cards, agents: () => ['brillout-agent'], people: async () => ['brillout'], runsAs: () => runsAs, calledAs: async opener => (opener === 'brillout' ? 'brillout-agent' : undefined), cache: join(dir, 'issues.json') })
    assert.deepEqual(numbers(await look()), [2, 1])
    assert.deepEqual(put, ['brillout-agent repos/o/r/issues/2/reactions -f content=eyes', 'sessions repos/o/r/issues/1/reactions -f content=eyes'])
    // Both wait for a session (the automation's cap is held), the check's 👀 on them, whatever account sessions use by then; a third, with an
    // agent elsewhere's 👀, is that agent's.
    put.length = 0
    runsAs = 'other-agent'
    open = [issue(3, eyes('octo-agent')), { ...open[0], ...eyes('Brillout-Agent') }, { ...open[1], ...eyes('octo-agent') }]
    assert.deepEqual(numbers(await look()), [2, 1])
    assert.deepEqual(numbers(await look()), [2, 1])
    assert.deepEqual(put, [], 'no second 👀')
    // One got its session; GitHub saying no to a 👀 still tells the issue.
    cards = [forIssue(2)]
    open = [issue(4), ...open]
    refused = true
    assert.deepEqual(numbers(await look()), [4, 1])
    assert.deepEqual(put, ['sessions repos/o/r/issues/4/reactions -f content=eyes'])
    // An agent elsewhere took one while it waited here: its 👀 is not the check's.
    open = [issue(4), issue(1, eyes('suleimansh-agent'))]
    assert.deepEqual(numbers(await look()), [4])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("whoever opened an issue adding to it in comments gets 👀 on each, with the issue's or at the first look after, once: the session reads them with it (#2886)", async () => {
  // #2886: the check put 👀 on Rom's issue at 15:17:08; his two comments came at 15:17:15 and 15:17:46, and its session started
  // at 15:22, reading them with the issue: they got neither 👀 nor 🚀.
  const dir = await mkdtemp(join(tmpdir(), 'issues-heard-'))
  try {
    const rom = (...comments: Record<string, unknown>[]) => issue(1, { author: { login: 'brillout' }, authorAssociation: 'MEMBER', comments: { nodes: comments } })
    const said = (id: string, login = 'brillout', authorAssociation = 'MEMBER') => ({ id, ...comment(login, `Words ${id}.`, authorAssociation) })
    let open = [rom()]
    const put: string[] = []
    const actAs = async (login: string | undefined) => async (args: string[]) => (put.push(`${login ?? 'sessions'} ${args[1] === 'graphql' ? [...args.at(-1)!.matchAll(/subjectId: "(\w+)", content: (\w+)/g)].map(m => `${m[1]} ${m[2]}`).join(', ') : args.slice(5).join(' ')}`), '{}')
    const gh = async (args: string[]) => (args[1] === 'graphql' ? JSON.stringify(answer(open)) : 'HTTP/2.0 200 OK\n\n[]')
    const look = () =>
      listNewThreads(dir, memorySettings(), { since: SINCE, gh, actAs, sessions: async () => [], agents: () => ['brillout-agent'], people: async () => ['brillout'], runsAs: () => 'octo-agent', calledAs: async () => 'brillout-agent', cache: join(dir, 'issues.json') })
    assert.deepEqual(numbers(await look()), [1])
    assert.deepEqual(put, ['brillout-agent repos/o/r/issues/1/reactions -f content=eyes'])
    // Its session waits for a free one; meanwhile he adds two comments, and an outsider one.
    put.length = 0
    open = [rom(said('c1'), said('c2'), said('c3', 'eve', 'NONE'))]
    const told = await look()
    assert.deepEqual(told, [{ for: 'https://github.com/o/r/issues/1', text: told[0]!.text, by: 'brillout', gitAccount: 'brillout-agent' }])
    assert.deepEqual(put, ['brillout-agent c1 EYES, c2 EYES'], "only the opener's, in one call, as the issue's account; the issue has its 👀")
    put.length = 0
    await look()
    assert.deepEqual(put, [], 'no second 👀')
    // One that names a person is no exception.
    open = [rom(said('c1'), said('c2'), said('c4'), { ...said('c5'), body: '@suleimansh What do you think?' })]
    await look()
    assert.deepEqual(put, ['brillout-agent c4 EYES, c5 EYES'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a new issue's session owes it, as a call, and the comments its opener wrote in it, each as it gets its 👀, also one that names a person: its agent puts its 🚀 or ❤️ on each and clears it (#3024)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'issues-owed-'))
  try {
    const url = 'https://github.com/o/r/issues/1'
    const said = (id: string, body = `Words ${id}.`) => ({ id, url: `${url}#${id}`, ...comment('brillout', body, 'MEMBER') })
    let open = [issue(1, { id: 'I_1', title: 'Dark mode', author: { login: 'brillout' }, authorAssociation: 'MEMBER', comments: { nodes: [said('c1', 'It is\non Linux.')] } })]
    const gh = async (args: string[]) => (args[1] === 'graphql' ? JSON.stringify(answer(open)) : 'HTTP/2.0 200 OK\n\n[]')
    const owedFor = (thread: string, account?: string) => join(dir, `${thread.split('/').at(-1)}-${account ?? 'sessions'}.json`)
    const look = () => listNewThreads(dir, memorySettings(), { since: SINCE, gh, actAs: async () => async () => '{}', sessions: async () => [], agents: () => ['brillout-agent'], people: async () => ['brillout', 'suleimansh'], runsAs: () => 'octo-agent', calledAs: async () => 'brillout-agent', cache: join(dir, 'issues.json'), owedFor, now: () => Date.parse(LATER) })
    const owed = async () => (await readOwed(owedFor(url, 'brillout-agent'))).map(({ url, said, id }) => ({ url, said, id }))
    // Its session is told each it owes by its address, as a call's is: #3080's, told the issue alone, put no 🚀 on its two comments (#3084).
    const head = `A new issue: #1, "Dark mode" (${url}), opened by @brillout, who can write to the project.`
    assert.equal((await look())[0]!.text, `${head}\n- @brillout commented (${url}#c1):\nIt is\non Linux.`)
    assert.deepEqual(await owed(), [
      { url, said: '@brillout opened #1: Dark mode', id: 'I_1' },
      { url: `${url}#c1`, said: '@brillout on #1: It is on Linux.', id: 'c1' },
    ], "where the session started for it as the opener's account takes it as it starts")
    // Once each: a comment written since is owed at the first look after it.
    open = [{ ...open[0]!, comments: { nodes: [said('c1'), said('c2'), said('c3', '@suleimansh What do you think?')] } }]
    await look()
    assert.equal((await look())[0]!.text, `${head}\n- @brillout commented (${url}#c1):\nWords c1.\n- @brillout commented (${url}#c2):\nWords c2.\n- @brillout commented (${url}#c3):\n@suleimansh What do you think?\n\n${NAMES_A_PERSON}`, 'as it is told again: every one it owes')
    assert.deepEqual((await owed()).map(line => line.id), ['I_1', 'c1', 'c2', 'c3'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("where the check could not tell its own 👀 at the next look, with nowhere to keep it or by an account not known, it puts none: it would take it for another agent's", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'issues-unseen-'))
  const asked: string[][] = []
  const gh = async (args: string[]) => (asked.push(args), args[1] === 'graphql' ? JSON.stringify(answer([issue(1)])) : 'HTTP/2.0 200 OK\n\n[]')
  const look = (over: { runsAs: () => string | undefined; cache?: string }) => listNewThreads('/repo', memorySettings(), { since: SINCE, gh, sessions: async () => [], agents: () => [], people: async () => [], calledAs: async () => undefined, ...over })
  try {
    assert.deepEqual(numbers(await look({ runsAs: () => 'octo-agent' })), [1])
    assert.deepEqual(numbers(await look({ runsAs: () => undefined, cache: join(dir, 'issues.json') })), [1])
    assert.equal(asked.filter(args => args.includes('content=eyes')).length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("whoever opened an issue is its session's caller, and the session theirs: a teammate with an agent account here gets their own agent, anyone else the project's; someone who is none of this OpenAgent's people, as its guest", async () => {
  const asked: string[] = []
  // As on a computer shared by a team: brillout's own account is brillout-agent; dani is on no team; eve is a teammate with no agent account here.
  const calledAs = async (opener: string): Promise<string | undefined> => {
    asked.push(opener)
    return opener === 'brillout' ? 'brillout-agent' : undefined
  }
  const issues = [
    issue(1, { author: { login: 'brillout' }, authorAssociation: 'MEMBER' }),
    issue(2),
    issue(3, { author: { login: 'eve' }, authorAssociation: 'MEMBER' }),
    issue(4, { author: { login: 'brillout' }, authorAssociation: 'MEMBER' }),
    issue(5, { author: null }),
  ]
  const look = (as: (opener: string) => Promise<string | undefined>, people: string[]) =>
    listNewThreads('/repo', memorySettings(), { since: SINCE, gh: async () => JSON.stringify(answer(issues)), sessions: async () => [], agents: () => [], people: async () => people, calledAs: as })
  const found = await look(calledAs, ['suleimansh', 'brillout', 'eve'])
  assert.deepEqual(
    found.map(({ text: _text, ...item }) => ({ ...item, for: Number(item.for.split('/').at(-1)) })),
    [{ for: 1, by: 'brillout', gitAccount: 'brillout-agent' }, { for: 2, by: 'dani', guest: true }, { for: 3, by: 'eve' }, { for: 4, by: 'brillout', gitAccount: 'brillout-agent' }, { for: 5 }],
  )
  // Asked once per opener, whoever opened none is not asked.
  assert.deepEqual(asked, ['brillout', 'dani', 'eve'])
  // Off a team, every issue is the project's own agent's; whoever opened it is the session's guest unless they are this computer's person.
  assert.deepEqual((await look(async () => undefined, ['brillout'])).map(item => [item.by, item.guest]), [['brillout', undefined], ['dani', true], ['eve', true], ['brillout', undefined], [undefined, undefined]])
})

test('a session started for an issue is assigned to it while it works, a new issue it answers before any ticket names it (#2610): none for a session that ended, nor one started for a pull request, a discussion or nothing', async () => {
  const cards: SessionCard[] = [
    forIssue(9),
    { ...forIssue(9), id: 'r9b', status: 'waiting' },
    { ...forIssue(10), status: 'done' },
    { ...forIssue(11), status: 'stopped' },
    { ...forIssue(12), status: 'failed' },
    { ...forIssue(13), status: 'paused' },
    { id: 'pr', startedAt: LATER, status: 'running', caller: { for: 'https://github.com/o/r/pull/14' } },
    { id: 'discussion', startedAt: LATER, status: 'running', caller: { for: 'https://github.com/o/r/discussions/15' } },
    { id: 'nothing', startedAt: LATER, status: 'running' },
  ]
  const assigned = [
    { issue: 'https://github.com/o/r/issues/9', agents: ['r9', 'r9b'] },
    { issue: 'https://github.com/o/r/issues/13', agents: ['r13'] },
  ]
  assert.deepEqual(sessionsOnIssues(cards), assigned)
  assert.deepEqual(await listSessionsOnIssues('/p', async () => cards), assigned, 'the sessions of the project, as read')
})

test("an issue an agent's account opened starts a session as that account, whoever's added it (#3093, #3199); nobody's when nobody is known; one of an account among the people is that person's", async () => {
  const look = async (adder: { person?: string } | undefined, people = ['brillout']) => {
    const found = await listNewThreads('/repo', memorySettings(), {
      since: SINCE,
      gh: async args => (args[1] === 'graphql' ? JSON.stringify(answer([issue(1, { author: { login: 'Brillout-Agent' } })])) : 'HTTP/2.0 200 OK\n\n[]'),
      sessions: async () => [],
      agents: () => ['brillout-agent'],
      people: async () => people,
      calledAs: async () => 'someone-else',
      adder: async () => adder,
    })
    return found.map(({ for: _, text: __, ...rest }) => rest)
  }
  assert.deepEqual(await look({ person: 'brillout' }), [{ by: 'Brillout-Agent', agent: true, person: 'brillout', gitAccount: 'brillout-agent' }])
  assert.deepEqual(await look({}), [{ by: 'Brillout-Agent', agent: true, gitAccount: 'brillout-agent' }], "this computer's own person's")
  assert.deepEqual(await look(undefined), [{ gitAccount: 'brillout-agent' }], "the scheduler's own")
  assert.deepEqual(await look(undefined, ['brillout-agent']), [{ by: 'Brillout-Agent', gitAccount: 'brillout-agent' }])
})

test("auto reply starts a session for the issues people open, the ones agents open and the discussions, each only where it is on and its box ticked, and only for what was opened since (#3467)", async () => {
  const T = { before: '2026-12-08T16:05:00Z', on: '2026-12-08T17:00:00Z', after: '2026-12-08T18:00:00Z', ticked: '2026-12-08T19:00:00Z', last: '2026-12-08T20:00:00Z' }
  const discussion = (number: number, createdAt: string) => issue(number, { id: `D_${number}`, url: `https://github.com/o/r/discussions/${number}`, createdAt })
  const output = {
    data: {
      repository: {
        issues: { nodes: [issue(1, { createdAt: T.before }), issue(2, { createdAt: T.after }), issue(3, { createdAt: T.after, author: { login: 'octo-agent' } }), issue(4, { createdAt: T.last, author: { login: 'octo-agent' } }), issue(5, { createdAt: T.after, author: { login: 'Suleimansh' } })] },
        discussions: { nodes: [discussion(6, T.before), discussion(7, T.after)] },
      },
    },
  }
  const asked: string[] = []
  const started = async (autoReply: RepoReply) => {
    const found = await listNewThreads('/repo', memorySettings(), { since: SINCE, gh: async args => (asked.push(args[1]!), JSON.stringify(output)), sessions: async () => [], agents: () => ['octo-agent', 'suleimansh'], people: async () => ['suleimansh'], calledAs: async () => undefined, adder: async () => undefined, runsAs: () => 'octo-agent', autoReply: async () => autoReply })
    return numbers(found).sort()
  }
  assert.deepEqual(await started({}), [], 'off until a person switches it on')
  const on = T.on
  assert.deepEqual(asked, [], 'and GitHub is asked nothing')
  assert.deepEqual(await started({ on }), [2, 3, 4, 5, 7], 'every box ticked at first, and what was opened before it was on starts nothing')
  assert.deepEqual(await started({ on, boxes: { agentIssues: false } }), [2, 5, 7], "the issues agents open; one of an account that is a person's own is theirs")
  assert.deepEqual(await started({ on, boxes: { issues: false, discussions: false } }), [3, 4])
  assert.deepEqual(await started({ on, boxes: { agentIssues: T.ticked } }), [2, 4, 5, 7], 'ticked again, it counts from then on')
  asked.length = 0
  assert.deepEqual(await started({ on, boxes: { issues: false, agentIssues: false, discussions: false } }), [])
  assert.deepEqual(asked, [])
})

test("a new discussion is told as a new issue is, and gets its 👀 by GitHub's id; it is found at once, as the reply look says which changed last (#3467)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'new-discussions-'))
  try {
    const url = 'https://github.com/o/r/discussions/7'
    let last: string | undefined
    let discussions: Record<string, unknown>[] = []
    let reads = 0
    const put: string[][] = []
    const gh = async (args: string[]): Promise<string> => {
      // No issue changed: GitHub says so to the ETag it gave.
      if (args.includes('--include')) {
        if (args.includes('If-None-Match: W/"e1"')) throw new Error('gh: HTTP 304')
        return 'HTTP/2.0 200 OK\nEtag: W/"e1"\n\n[]'
      }
      reads++
      return JSON.stringify({ data: { repository: { issues: { nodes: [] }, discussions: { nodes: discussions } } } })
    }
    const look = () =>
      listNewThreads(dir, memorySettings(), { since: SINCE, gh, actAs: async () => async args => (put.push(args), '{}'), sessions: async () => [], agents: () => [], people: async () => [], calledAs: async () => undefined, runsAs: () => 'octo-agent', cache: join(dir, 'issues.json'), owedFor: () => join(dir, 'owed.json'), now: () => Date.parse(LATER), lastDiscussion: async () => last })
    assert.deepEqual(await look(), [])
    assert.deepEqual([await look(), reads], [[], 1], 'nothing changed: nothing is read')
    last = '7 2026-12-08T16:05:00Z'
    discussions = [issue(7, { id: 'D_7', url, title: 'Which database?' })]
    assert.deepEqual(await look(), [{ for: url, text: `A new discussion: #7, "Which database?" (${url}), opened by @dani, who can write to the project.`, by: 'dani', guest: true }])
    assert.deepEqual(put, [seenArgs(['D_7'])])
    assert.deepEqual((await readOwed(join(dir, 'owed.json'))).map(line => [line.url, line.id]), [[url, 'D_7']])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/** A look each time at a repository whose one issue, or discussion, was opened by brillout: what was posted there, and the reactions put. */
async function waitingIssue(kind: 'issue' | 'discussion' = 'issue') {
  const dir = await mkdtemp(join(tmpdir(), 'issues-waiting-'))
  const url = `https://github.com/o/r/${kind}s/1`
  const said = (id: string, login: string, body: string) => ({ id, url: `${url}#${id}`, ...comment(login, body, 'MEMBER') })
  const world: { comments: Record<string, unknown>[]; state: string; cards: SessionCard[]; refuses: boolean; autoReply: RepoReply } = { comments: [said('c1', 'brillout', 'On Linux.')], state: 'OPEN', cards: [], refuses: false, autoReply: { on: '2026-12-01T00:00:00Z' } }
  const posted: string[] = []
  const reacted: string[] = []
  let now = Date.parse(LATER)
  const whole = () => issue(1, { id: 'I_1', url, author: { login: 'brillout' }, authorAssociation: 'MEMBER', closed: world.state !== 'OPEN', comments: { nodes: world.comments } })
  const gh = async (args: string[]): Promise<string> => {
    const query = args.at(-1)!
    if (args[1] !== 'graphql') return 'HTTP/2.0 200 OK\n\n[]'
    return JSON.stringify({ data: { repository: query.includes(`issue: ${kind}(number: 1)`) ? { issue: whole() } : { [`${kind}s`]: { nodes: world.state === 'OPEN' ? [whole()] : [] } } } })
  }
  const actAs = async (login: string | undefined) => async (args: string[]): Promise<string> => {
    if (args[1]!.includes('/discussions/')) throw new Error('gh: HTTP 404')
    const body = args.find(arg => arg.startsWith('body='))?.slice('body='.length)
    if (body !== undefined) {
      if (world.refuses) throw new Error('gh: HTTP 403')
      posted.push(`${login}: ${body.split('\n')[2]!}`)
      world.comments.push(said(`n${posted.length}`, login!, body))
      return JSON.stringify({ id: 1, url: `${url}#n` })
    }
    reacted.push(...[...args.at(-1)!.matchAll(/(add|remove)Reaction\(input: \{ subjectId: "(\w+)", content: (\w+)/g)].map(m => `${m[1]} ${m[3]} ${m[2]}`))
    return '{}'
  }
  const owedFor = () => join(dir, 'for.json')
  const look = (minutes: number) => {
    now = Date.parse(LATER) + minutes * 60_000
    return listNewThreads(dir, memorySettings(), { since: SINCE, gh, actAs, sessions: async () => world.cards, agents: () => ['brillout-agent'], people: async () => ['brillout'], runsAs: () => 'brillout-agent', calledAs: async () => 'brillout-agent', cache: join(dir, 'issues.json'), owedFor, now: () => now, autoReply: async () => world.autoReply, heldBack: async () => 'automation-limit', dashboard: async () => 'https://box.example' })
  }
  return { world, posted, reacted, look, said, url, owed: () => readOwed(owedFor()), done: () => rm(dir, { recursive: true, force: true }) }
}

test('a new issue no agent could start on for 10 minutes is told so, once, which answers nothing: it is told the scheduler until its session starts (#3469)', async () => {
  const f = await waitingIssue()
  try {
    for (const minutes of [0, 5, 9.9]) assert.deepEqual(numbers(await f.look(minutes)), [1])
    assert.equal(f.posted.length, 0)
    f.world.refuses = true
    for (const minutes of [10, 11, 14]) await f.look(minutes)
    f.world.refuses = false
    for (const minutes of [15, 16, 60]) assert.deepEqual(numbers(await f.look(minutes)), [1])
    assert.deepEqual(f.posted, ['brillout-agent: **No agent has started on this issue yet:** automations have reached their usage limit. One starts by itself once there is usage again. To start it now, press "Run now" on the `reply` automation in [Automations](https://box.example/automations).'])
    f.world.cards = [forIssue(1)]
    f.reacted.length = 0
    assert.deepEqual(await f.look(61), [])
    assert.deepEqual([f.reacted, f.posted.length, (await f.owed()).length], [[], 1, 2], 'its session has it, and reacts')
  } finally {
    await f.done()
  }
})

test('a new discussion that waits for its session is followed up as an issue is (#3467)', async () => {
  const [waits, closed] = [await waitingIssue('discussion'), await waitingIssue('discussion')]
  try {
    for (const minutes of [0, 10]) assert.deepEqual(numbers(await waits.look(minutes)), [1])
    assert.match(waits.posted.join('\n'), /^brillout-agent: \*\*No agent has started on this discussion yet:\*\*/)
    await closed.look(0)
    closed.reacted.length = 0
    closed.world.state = 'CLOSED'
    await closed.look(1)
    assert.deepEqual([closed.reacted, closed.posted, await closed.owed()], [['remove EYES I_1', 'remove EYES c1'], [], []])
  } finally {
    await waits.done()
    await closed.done()
  }
})

test('an issue that waits for its session as a person switches auto reply off for it gives its 👀 back, and is told nothing; also once it is on again (#3467)', async () => {
  const on = '2026-12-01T00:00:00Z'
  for (const autoReply of [{}, { on, boxes: { issues: false as const } }, { on: new Date(Date.parse(LATER) + 30_000).toISOString() }]) {
    const f = await waitingIssue()
    try {
      await f.look(0)
      f.reacted.length = 0
      f.world.autoReply = autoReply
      for (const minutes of [1, 20]) assert.deepEqual(await f.look(minutes), [])
      assert.deepEqual([f.reacted, f.posted, await f.owed()], [['remove EYES I_1', 'remove EYES c1'], [], []])
    } finally {
      await f.done()
    }
  }
})

test("a new issue's 👀 that no session of the check's follows: an agent that answered it, started by hand, gets it its 🚀; a maintainer who took it, or its closing, takes the 👀 back; a call in it starts its session (#3469)", async () => {
  const cases: [string, (f: Awaited<ReturnType<typeof waitingIssue>>) => void, string[], number][] = [
    ['answered', f => void f.world.comments.push(f.said('a', 'brillout-agent', 'Fixed in #2.\n\n<!-- openagent -->')), ['add ROCKET I_1', 'add ROCKET c1'], 0],
    ['another maintainer', f => void f.world.comments.push(f.said('m', 'dani', 'I am on it.')), ['remove EYES I_1', 'remove EYES c1'], 0],
    ['closed', f => void (f.world.state = 'CLOSED'), ['remove EYES I_1', 'remove EYES c1'], 0],
    ['called', f => void f.world.comments.push(f.said('c', 'brillout', '/agent fix it')), [], 2],
  ]
  for (const [name, change, reacted, owed] of cases) {
    const f = await waitingIssue()
    try {
      await f.look(0)
      f.reacted.length = 0
      change(f)
      assert.deepEqual(await f.look(1), [], name)
      await f.look(7)
      assert.deepEqual([f.reacted, f.posted.length, (await f.owed()).length], [reacted, 0, owed], name)
    } finally {
      await f.done()
    }
  }
})
