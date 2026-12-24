import { strict as assert } from 'node:assert'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RunCard } from '@openagt/agent-driver'
import { ISSUES_READ_EVERY_MS, LOOKING_MS, answered, answering, issuesArgs, listAnswered, listAnswering, listNewIssues, newIssues, writesArgs } from './issues.js'
import { lastLook } from './replies.js'
import { readOwed } from './owed.js'

// The new issues an agent answers (#2588): opened since the row was switched on, and none that a
// run, an agent or a maintainer has already taken.

const SINCE = '2026-12-08T16:00:00Z'
const LATER = '2026-12-08T16:05:00Z'

/** An issue as GitHub answers it: opened after the row was switched on by a collaborator, who can write to the project, nothing on it, unless said. */
const issue = (number: number, over: Record<string, unknown> = {}): Record<string, unknown> => ({ number, title: `Issue ${number}`, url: `https://github.com/o/r/issues/${number}`, createdAt: LATER, body: 'It breaks.', author: { login: 'dani' }, authorAssociation: 'COLLABORATOR', comments: { nodes: [] }, ...over })
const answer = (issues: Record<string, unknown>[]): unknown => ({ data: { repository: { issues: { nodes: issues } } } })
const comment = (login: string, body: string, authorAssociation = 'NONE') => ({ author: { login }, authorAssociation, body })
const forIssue = (number: number): RunCard => ({ id: `r${number}`, startedAt: LATER, status: 'running', caller: { for: `https://github.com/o/r/issues/${number}` } })
const numbers = (found: { for: string }[]): number[] => found.map(item => Number(item.for.split('/').at(-1)))

test("a new issue is told as what its run is for, with who opened it; only someone who can write to the project starts a run: an outsider's issue starts nothing", () => {
  assert.deepEqual(newIssues(answer([issue(9), issue(10, { author: { login: 'rom' }, authorAssociation: 'OWNER', title: 'Dark mode' }), issue(11, { author: null }), issue(12, { author: { login: 'eve' }, authorAssociation: 'NONE' }), issue(13, { authorAssociation: 'CONTRIBUTOR' })]), [], SINCE), [
    { for: 'https://github.com/o/r/issues/9', text: 'A new issue: #9, "Issue 9" (https://github.com/o/r/issues/9), opened by @dani, who can write to the project.', by: 'dani', comments: [] },
    { for: 'https://github.com/o/r/issues/10', text: 'A new issue: #10, "Dark mode" (https://github.com/o/r/issues/10), opened by @rom, who can write to the project.', by: 'rom', comments: [] },
    { for: 'https://github.com/o/r/issues/11', text: 'A new issue: #11, "Issue 11" (https://github.com/o/r/issues/11), opened by someone, who can write to the project.', comments: [] },
  ])
})

test("left out: opened before the row was switched on, one a run is for, one that calls the agent, one an agent's account opened or an agent answered, one a maintainer commented on, an outsider's; a person's issue with an agent's mark in its body is answered", () => {
  const issues = [
    issue(1),
    issue(2, { createdAt: '2026-12-08T15:59:00Z' }),
    issue(3),
    issue(4, { body: '/agent fix it' }),
    issue(5, { authorAssociation: 'MEMBER', body: 'Fix it, @octo-agent' }),
    // A person's issue is theirs, whatever its body holds: 🤖, or an agent's words pasted with their mark.
    issue(6, { body: 'Found by a run.\n\n<!-- openagent -->' }),
    issue(14, { body: 'The 🤖 header overlaps the title.' }),
    issue(7, { author: { login: 'octo-agent' } }),
    issue(8, { comments: { nodes: [comment('octo-agent', 'Fixing this now.\n\n<!-- openagent -->')] } }),
    issue(11, { comments: { nodes: [comment('rom', 'Known, see #3.', 'OWNER')] } }),
    // An outsider's issue, its /agent too, starts nothing: a maintainer calls the agent there.
    issue(12, { authorAssociation: 'NONE', body: '/agent please' }),
    // Someone else's comment takes nothing.
    issue(13, { comments: { nodes: [comment('eve', 'Same here.')] } }),
  ]
  assert.deepEqual(numbers(newIssues(answer(issues), [forIssue(3)], SINCE, ['octo-agent'])), [1, 6, 14, 13])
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
  assert.deepEqual(numbers(newIssues(answer(issues), [], SINCE, ['octo-agent'])), [1, 5])
})

test("a maintainer's @ of a person's own account calls nobody, even when OpenAgent is signed in to GitHub as them: the issue is answered; one with someone else's 👀 was taken by an agent elsewhere (#2665)", () => {
  const eyes = (...logins: string[]) => ({ reactions: { nodes: logins.map(login => ({ user: { login } })) } })
  const issues = [
    issue(1, { author: { login: 'brillout' }, authorAssociation: 'MEMBER', body: '@suleimansh Optional, as you wish.' }),
    issue(2, { author: { login: 'brillout' }, authorAssociation: 'MEMBER', body: '@suleimansh-agent Optional, as you wish.' }),
    issue(3, eyes('suleimansh-agent')),
    // Whoever opened it watching their own issue takes nothing.
    issue(4, eyes('dani')),
  ]
  assert.deepEqual(numbers(newIssues(answer(issues), [], SINCE, ['suleimansh', 'suleimansh-agent'], ['SuleimanSh'])), [1, 4])
})

test("a report posted from the dashboard as an agent's account for a person is that person's issue (#2973): their comments are more of it, their 👀 takes nothing; one with no reporter, or naming an agent, is the agent's and left out", () => {
  const reported = (number: number, line: string, over: Record<string, unknown> = {}) =>
    issue(number, { author: { login: 'suleimansh-agent' }, authorAssociation: 'COLLABORATOR', body: `${line}\n\nThe warning only says to run a command.\n\n<sub>Page \`/settings/safe\`</sub>`, ...over })
  const by = "_Reported by Suleiman Shahbari (@suleimansh), from OpenAgent's dashboard._"
  const issues = [
    reported(1, by),
    // An outsider's report, as GitHub says of the account it was posted as: whether they can write is asked after.
    reported(2, "_Reported by @eve, from OpenAgent's dashboard._", { authorAssociation: 'NONE' }),
    reported(3, "_Reported by Suleiman, from OpenAgent's dashboard._"),
    reported(4, "_Reported by @octo-agent, from OpenAgent's dashboard._"),
    reported(5, 'Found by a run.'),
    reported(6, by, { comments: { nodes: [comment('suleimansh', 'It is on the Safe page.', 'OWNER')] }, reactions: { nodes: [{ user: { login: 'suleimansh' } }] } }),
    reported(7, by, { comments: { nodes: [comment('rom', 'Known, see #3.', 'MEMBER')] } }),
  ]
  const found = newIssues(answer(issues), [], SINCE, ['suleimansh-agent', 'octo-agent'])
  assert.deepEqual(numbers(found), [1, 2, 6])
  assert.deepEqual(found[0], {
    for: 'https://github.com/o/r/issues/1',
    text: `A new issue: #1, "Issue 1" (https://github.com/o/r/issues/1), reported from OpenAgent's dashboard by @suleimansh, who can write to the project, and posted as @suleimansh-agent.`,
    by: 'suleimansh',
    comments: [],
    reported: true,
  })
  assert.deepEqual(found[1]!.by, 'eve')
  // A person who writes the line in their own issue opens it as themselves: it is theirs.
  assert.deepEqual(newIssues(answer([issue(8, { body: by })]), [], SINCE, ['suleimansh-agent']).map(one => one.by), ['dani'])
})

test("a report posted for a person starts a run, theirs, only when GitHub says they can write to the project; asked once a look for each (#2973)", async () => {
  const report = (number: number, login: string) => issue(number, { author: { login: 'suleimansh-agent' }, body: `_Reported by @${login}, from OpenAgent's dashboard._\n\nIt breaks.` })
  const asked: string[][] = []
  const found = await listNewIssues('/repo', {
    since: SINCE,
    gh: async args => {
      asked.push(args)
      if (args[1] === 'graphql') return JSON.stringify(answer([report(1, 'suleimansh'), report(2, 'eve'), report(3, 'suleimansh'), report(4, 'mallory'), issue(5)]))
      if (args[1]!.endsWith('/permission')) return args[1]!.includes('/suleimansh/') ? 'true\n' : args[1]!.includes('/eve/') ? 'false\n' : Promise.reject(new Error('HTTP 404'))
      return 'HTTP/2.0 200 OK\n\n[]'
    },
    runs: async () => [],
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

test('new issues that wait for a run are told oldest first, though GitHub lists the newest first: the next free run takes the one that waited longest (#3090)', () => {
  const listed = [issue(3, { createdAt: '2026-12-08T16:20:00Z' }), issue(2, { createdAt: '2026-12-08T16:10:00Z' }), issue(1)]
  assert.deepEqual(numbers(newIssues(answer(listed), [forIssue(1)], SINCE)), [2, 3])
})

test('listNewIssues asks whether an issue changed, then reads the issues opened last, newest first, in one gh call from the project, and the runs of its records', async () => {
  const asked: { args: string[]; cwd: string }[] = []
  const found = await listNewIssues('/repo', {
    since: SINCE,
    gh: async (args, cwd) => (asked.push({ args, cwd }), args[1] === 'graphql' ? JSON.stringify(answer([issue(2), issue(1)])) : 'HTTP/2.0 200 OK\n\n[]'),
    runs: async () => [forIssue(1)],
    agents: () => [],
    people: async () => [],
    calledAs: async () => undefined,
  })
  assert.deepEqual(numbers(found), [2])
  assert.deepEqual(asked.map(one => one.cwd), ['/repo', '/repo'])
  assert.deepEqual(asked[0]!.args, ['api', '--include', 'repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1'])
  assert.deepEqual(asked[1]!.args, issuesArgs())
  assert.match(issuesArgs().at(-1)!, /issues\(states: OPEN, first: 20, orderBy: \{ field: CREATED_AT, direction: DESC \}\)/)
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
    const look = () => listNewIssues(dir, { since: SINCE, gh, runs: async () => [], agents: () => [], people: async () => [], calledAs: async () => undefined, now: () => now, cache: join(dir, 'issues.json') })
    assert.deepEqual(numbers(await look()), [1])
    // Its run not started yet (the row's cap is held): read again, though nothing changed, as an agent elsewhere may take it.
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

test("a new issue gets 👀 as it is first told, as its run's account, and is told again with no second 👀 until a run takes it: the check's own 👀 is no other agent's (#2829)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'issues-seen-'))
  try {
    const eyes = (login: string) => ({ reactions: { nodes: [{ user: { login } }] } })
    let open = [issue(2, { author: { login: 'brillout' }, authorAssociation: 'MEMBER' }), issue(1)]
    let cards: RunCard[] = []
    let refused = false
    let runsAs = 'octo-agent'
    const put: string[] = []
    const actAs = async (login: string | undefined) => async (args: string[]) => {
      put.push(`${login ?? 'runs'} ${args.slice(5).join(' ')}`)
      if (refused) throw new Error('HTTP 403')
      return '{}'
    }
    const gh = async (args: string[]) => (args[1] === 'graphql' ? JSON.stringify(answer(open)) : 'HTTP/2.0 200 OK\n\n[]')
    const look = () =>
      listNewIssues(dir, { since: SINCE, gh, actAs, runs: async () => cards, agents: () => ['brillout-agent'], people: async () => ['brillout'], runsAs: () => runsAs, calledAs: async opener => (opener === 'brillout' ? 'brillout-agent' : undefined), cache: join(dir, 'issues.json') })
    assert.deepEqual(numbers(await look()), [2, 1])
    assert.deepEqual(put, ['brillout-agent repos/o/r/issues/2/reactions -f content=eyes', 'runs repos/o/r/issues/1/reactions -f content=eyes'])
    // Both wait for a run (the row's cap is held), the check's 👀 on them, whatever account runs use by then; a third, with an
    // agent elsewhere's 👀, is that agent's.
    put.length = 0
    runsAs = 'other-agent'
    open = [issue(3, eyes('octo-agent')), { ...open[0], ...eyes('Brillout-Agent') }, { ...open[1], ...eyes('octo-agent') }]
    assert.deepEqual(numbers(await look()), [2, 1])
    assert.deepEqual(numbers(await look()), [2, 1])
    assert.deepEqual(put, [], 'no second 👀')
    // One got its run; GitHub saying no to a 👀 still tells the issue.
    cards = [forIssue(2)]
    open = [issue(4), ...open]
    refused = true
    assert.deepEqual(numbers(await look()), [4, 1])
    assert.deepEqual(put, ['runs repos/o/r/issues/4/reactions -f content=eyes'])
    // An agent elsewhere took one while it waited here: its 👀 is not the check's.
    open = [issue(4), issue(1, eyes('suleimansh-agent'))]
    assert.deepEqual(numbers(await look()), [4])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("whoever opened an issue adding to it in comments gets 👀 on each, with the issue's or at the first look after, once: the run reads them with it (#2886)", async () => {
  // #2886: the check put 👀 on Rom's issue at 15:17:08; his two comments came at 15:17:15 and 15:17:46, and its run started
  // at 15:22, reading them with the issue: they got neither 👀 nor 🚀.
  const dir = await mkdtemp(join(tmpdir(), 'issues-heard-'))
  try {
    const rom = (...comments: Record<string, unknown>[]) => issue(1, { author: { login: 'brillout' }, authorAssociation: 'MEMBER', comments: { nodes: comments } })
    const said = (id: string, login = 'brillout', authorAssociation = 'MEMBER') => ({ id, ...comment(login, `Words ${id}.`, authorAssociation) })
    let open = [rom()]
    const put: string[] = []
    const actAs = async (login: string | undefined) => async (args: string[]) => (put.push(`${login ?? 'runs'} ${args[1] === 'graphql' ? [...args.at(-1)!.matchAll(/subjectId: "(\w+)", content: (\w+)/g)].map(m => `${m[1]} ${m[2]}`).join(', ') : args.slice(5).join(' ')}`), '{}')
    const gh = async (args: string[]) => (args[1] === 'graphql' ? JSON.stringify(answer(open)) : 'HTTP/2.0 200 OK\n\n[]')
    const look = () =>
      listNewIssues(dir, { since: SINCE, gh, actAs, runs: async () => [], agents: () => ['brillout-agent'], people: async () => ['brillout'], runsAs: () => 'octo-agent', calledAs: async () => 'brillout-agent', cache: join(dir, 'issues.json') })
    assert.deepEqual(numbers(await look()), [1])
    assert.deepEqual(put, ['brillout-agent repos/o/r/issues/1/reactions -f content=eyes'])
    // Its run waits for a free one; meanwhile he adds two comments, and an outsider one.
    put.length = 0
    open = [rom(said('c1'), said('c2'), said('c3', 'eve', 'NONE'))]
    const told = await look()
    assert.deepEqual(told, [{ for: 'https://github.com/o/r/issues/1', text: told[0]!.text, by: 'brillout', gitAccount: 'brillout-agent' }])
    assert.deepEqual(put, ['brillout-agent c1 EYES, c2 EYES'], "only the opener's, in one call, as the issue's account; the issue has its 👀")
    put.length = 0
    await look()
    assert.deepEqual(put, [], 'no second 👀')
    // One written to a person is for that person, and gets its 👀 all the same: OpenAgent saw it (#2932).
    open = [rom(said('c1'), said('c2'), said('c4'), { ...said('c5'), body: '@suleimansh What do you think?' })]
    await look()
    assert.deepEqual(put, ['brillout-agent c4 EYES, c5 EYES'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a new issue's run owes it, as a call, and the comments its opener wrote in it, each as it gets its 👀, but one written to a person: its agent puts its 🚀 on each and clears it (#3024)", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'issues-owed-'))
  try {
    const url = 'https://github.com/o/r/issues/1'
    const said = (id: string, body = `Words ${id}.`) => ({ id, url: `${url}#${id}`, ...comment('brillout', body, 'MEMBER') })
    let open = [issue(1, { id: 'I_1', title: 'Dark mode', author: { login: 'brillout' }, authorAssociation: 'MEMBER', comments: { nodes: [said('c1', 'It is\non Linux.')] } })]
    const gh = async (args: string[]) => (args[1] === 'graphql' ? JSON.stringify(answer(open)) : 'HTTP/2.0 200 OK\n\n[]')
    const owedFor = (thread: string, account?: string) => join(dir, `${thread.split('/').at(-1)}-${account ?? 'runs'}.json`)
    const look = () => listNewIssues(dir, { since: SINCE, gh, actAs: async () => async () => '{}', runs: async () => [], agents: () => ['brillout-agent'], people: async () => ['brillout', 'suleimansh'], runsAs: () => 'octo-agent', calledAs: async () => 'brillout-agent', cache: join(dir, 'issues.json'), owedFor, now: () => Date.parse(LATER) })
    const owed = async () => (await readOwed(owedFor(url, 'brillout-agent'))).map(({ url, said, id }) => ({ url, said, id }))
    // Its run is told each it owes by its address, as a call's is: #3080's, told the issue alone, put no 🚀 on its two comments (#3084).
    const head = `A new issue: #1, "Dark mode" (${url}), opened by @brillout, who can write to the project.`
    assert.equal((await look())[0]!.text, `${head}\n- @brillout commented (${url}#c1):\nIt is\non Linux.`)
    assert.deepEqual(await owed(), [
      { url, said: '@brillout opened #1: Dark mode', id: 'I_1' },
      { url: `${url}#c1`, said: '@brillout on #1: It is on Linux.', id: 'c1' },
    ], "where the run started for it as the opener's account takes it as it starts")
    // Once each: a comment written since is owed at the first look after it; one written to a person is not.
    open = [{ ...open[0]!, comments: { nodes: [said('c1'), said('c2'), said('c3', '@suleimansh What do you think?')] } }]
    await look()
    assert.equal((await look())[0]!.text, `${head}\n- @brillout commented (${url}#c1):\nWords c1.\n- @brillout commented (${url}#c2):\nWords c2.`, 'as it is told again: every one it owes, not the one written to a person')
    assert.deepEqual((await owed()).map(line => line.id), ['I_1', 'c1', 'c2'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("where the check could not tell its own 👀 at the next look, with nowhere to keep it or by an account not known, it puts none: it would take it for another agent's", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'issues-unseen-'))
  const asked: string[][] = []
  const gh = async (args: string[]) => (asked.push(args), args[1] === 'graphql' ? JSON.stringify(answer([issue(1)])) : 'HTTP/2.0 200 OK\n\n[]')
  const look = (over: { runsAs: () => string | undefined; cache?: string }) => listNewIssues('/repo', { since: SINCE, gh, runs: async () => [], agents: () => [], people: async () => [], calledAs: async () => undefined, ...over })
  try {
    assert.deepEqual(numbers(await look({ runsAs: () => 'octo-agent' })), [1])
    assert.deepEqual(numbers(await look({ runsAs: () => undefined, cache: join(dir, 'issues.json') })), [1])
    assert.equal(asked.filter(args => args.includes('content=eyes')).length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("whoever opened an issue is its run's caller, and the run theirs: a teammate with an agent account here gets their own agent, anyone else the project's; someone who is none of this OpenAgent's people, as its guest", async () => {
  const asked: string[] = []
  // As on a machine shared by a team: brillout's own account is brillout-agent; dani is on no team; eve is a teammate with no agent account here.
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
    listNewIssues('/repo', { since: SINCE, gh: async () => JSON.stringify(answer(issues)), runs: async () => [], agents: () => [], people: async () => people, calledAs: as })
  const found = await look(calledAs, ['suleimansh', 'brillout', 'eve'])
  assert.deepEqual(
    found.map(({ text: _text, ...item }) => ({ ...item, for: Number(item.for.split('/').at(-1)) })),
    [{ for: 1, by: 'brillout', gitAccount: 'brillout-agent' }, { for: 2, by: 'dani', guest: true }, { for: 3, by: 'eve' }, { for: 4, by: 'brillout', gitAccount: 'brillout-agent' }, { for: 5 }],
  )
  // Asked once per opener, whoever opened none is not asked.
  assert.deepEqual(asked, ['brillout', 'dani', 'eve'])
  // Off a team, every issue is the project's own agent's; whoever opened it is the run's guest unless they are this computer's person.
  assert.deepEqual((await look(async () => undefined, ['brillout'])).map(item => [item.by, item.guest]), [['brillout', undefined], ['dani', true], ['eve', true], ['brillout', undefined], [undefined, undefined]])
})

test('answering: the issues the running runs were started for are, a new issue or a call there, oldest run first; an ended run, or one for a pull request, a discussion or nothing, is not answering one', async () => {
  const run = (id: string, over: Partial<RunCard> = {}, issue = 1): RunCard => ({ id, startedAt: LATER, status: 'running', intent: '/reply', caller: { for: `https://github.com/o/r/issues/${issue}` }, ...over })
  const cards = [
    run('r3', {}, 3),
    run('r1', {}, 1),
    run('r4', { status: 'done' }, 4),
    run('r5', { caller: { for: 'https://github.com/o/r/pull/5' } }),
    run('r6', { caller: {} }, 6),
    run('r7', { caller: { for: 'https://github.com/o/r/discussions/7' } }),
  ]
  assert.deepEqual(answering(cards), [
    { for: 'https://github.com/o/r/issues/1', run: 'r1' },
    { for: 'https://github.com/o/r/issues/3', run: 'r3' },
  ])
  assert.deepEqual(await listAnswering('/repo', { runs: async () => cards, look: async () => ({ handedTo: [] }) }), answering(cards))
})

test('answering: an ended run the reply look handed words to is answering the issue it was started for, as it goes on with them in a moment (#2828)', async () => {
  // Rom's comment on #2828 came as its run had ended: the look handed it, and the run went on 12 seconds later.
  const run = (id: string, over: Partial<RunCard> = {}, issue = 1): RunCard => ({ id, startedAt: LATER, status: 'done', endedAt: LATER, intent: '/reply', caller: { for: `https://github.com/o/r/issues/${issue}` }, ...over })
  const cards = [run('r1', {}, 2828), run('r2', {}, 2), run('r3', { caller: {} }, 3)]
  assert.deepEqual(answering(cards, ['r1', 'r3']), [{ for: 'https://github.com/o/r/issues/2828', run: 'r1' }], 'a run started for nothing is answering no issue')
  assert.deepEqual(await listAnswering('/repo', { runs: async () => cards, look: async () => ({ handedTo: ['r1'] }) }), [{ for: 'https://github.com/o/r/issues/2828', run: 'r1' }])
})

test('answering and answered: an issue a run works on, whatever started it, as the reply look found it, is that run\'s as the one it was started for is (#2861)', async () => {
  const issue = 'https://github.com/o/r/issues/2861'
  const session = (id: string, over: Partial<RunCard> = {}): RunCard => ({ id, startedAt: LATER, status: 'running', intent: 'Work on tickets/2026-12-18_x.md', caller: {}, ...over })
  const working = [{ for: issue, run: 'w' }]
  assert.deepEqual(answering([session('w')], [], working), [{ for: issue, run: 'w' }], 'while it works')
  const ended = session('w', { status: 'done', endedAt: '2026-12-18T17:00:00Z' })
  assert.deepEqual(answering([ended], [], working), [], 'ended, it answers nothing')
  assert.deepEqual(answering([ended], ['w'], working), [{ for: issue, run: 'w' }], 'handed words, it goes on with them in a moment')
  assert.deepEqual(answered([ended], undefined, working), [{ for: issue, run: 'w', endedAt: '2026-12-18T17:00:00Z' }])
  assert.deepEqual(answering([session('v')], [], working), [], 'a run the look found on no issue')
  // A run started for the same issue counts once.
  const answerer = session('w', { intent: '/reply', caller: { for: issue } })
  assert.deepEqual(answering([answerer], [], working), [{ for: issue, run: 'w' }])
  assert.deepEqual(await listAnswering('/repo', { runs: async () => [session('w')], look: async () => ({ handedTo: [], working }) }), [{ for: issue, run: 'w' }])
  assert.deepEqual(await listAnswered('/repo', { runs: async () => [ended], look: async () => ({ handedTo: [], working }) }), [{ for: issue, run: 'w', endedAt: '2026-12-18T17:00:00Z' }])
})

test("lastLook: when the reply look last read every thread, and the runs it handed words to that have not gone on with them", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'last-look-'))
  try {
    const cache = join(dir, 'replies.json')
    assert.deepEqual(await lastLook(dir, [], cache), { handedTo: [], working: [] }, 'no look yet')
    const at = Date.parse('2026-12-17T16:47:50Z')
    const told = { run: 'x', text: 'New' }
    const handed = [
      { run: 'r1', told, seen: [], at },
      // Went on with it since, and is running or ended again.
      { run: 'r2', told, seen: [], at },
      { run: 'r3', told, seen: [], at },
      // A new run for a thread is no run's yet.
      { for: 'https://github.com/o/r/issues/4', told, seen: [], at },
    ]
    const working = [{ for: 'https://github.com/o/r/issues/2861', run: 'r3' }]
    await writeFile(cache, JSON.stringify({ etags: {}, wholeAt: at, handed, working }))
    const cards: RunCard[] = [
      { id: 'r1', startedAt: LATER, status: 'done', endedAt: '2026-12-17T16:29:50Z' },
      { id: 'r2', startedAt: LATER, status: 'running' },
      { id: 'r3', startedAt: LATER, status: 'done', endedAt: '2026-12-17T16:49:47Z' },
    ]
    assert.deepEqual(await lastLook(dir, cards, cache), { at, handedTo: ['r1'], working })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("answered: each issue a run started for it ended on, with the run that ended last and when; a running run, or one for a pull request or nothing, is not (#2810)", async () => {
  const run = (id: string, endedAt: string | undefined, over: Partial<RunCard> = {}, issue = 1): RunCard => ({ id, startedAt: LATER, status: 'done', intent: '/reply', caller: { for: `https://github.com/o/r/issues/${issue}` }, ...(endedAt !== undefined ? { endedAt } : {}), ...over })
  const cards = [
    run('r2', '2026-12-14T17:39:07.287Z', {}, 2810),
    // An earlier run on #2810, and a later one that a person's comment woke, which ended again.
    run('r1', '2026-12-14T16:00:00.000Z', {}, 2810),
    run('r3', '2026-12-14T18:10:00.000Z', { status: 'waiting' }, 2810),
    run('r4', undefined, { status: 'running' }, 4),
    run('r5', '2026-12-14T17:00:00.000Z', { caller: { for: 'https://github.com/o/r/pull/5' } }),
    run('r6', '2026-12-14T17:00:00.000Z', { caller: {} }, 6),
    run('r7', '2026-12-14T17:00:00.000Z', {}, 7),
  ]
  assert.deepEqual(answered(cards), [
    { for: 'https://github.com/o/r/issues/2810', run: 'r3', endedAt: '2026-12-14T18:10:00.000Z' },
    { for: 'https://github.com/o/r/issues/7', run: 'r7', endedAt: '2026-12-14T17:00:00.000Z' },
  ])
  assert.deepEqual(await listAnswered('/repo', { runs: async () => cards, look: async () => ({ handedTo: [] }) }), answered(cards))
})

test('answered: with when the reply look last read every thread, while it looks; a look long gone, or none, says no time (#2828)', async () => {
  const cards: RunCard[] = [{ id: 'r1', startedAt: LATER, status: 'done', endedAt: '2026-12-17T16:29:50.706Z', intent: '/reply', caller: { for: 'https://github.com/o/r/issues/2828' } }]
  const at = Date.parse('2026-12-17T16:47:50.000Z')
  const ended = { for: 'https://github.com/o/r/issues/2828', run: 'r1', endedAt: '2026-12-17T16:29:50.706Z' }
  const list = (now: number, look: { at?: number; handedTo: string[] }) => listAnswered('/repo', { runs: async () => cards, look: async () => look, now: () => now })
  assert.deepEqual(await list(at + 60_000, { at, handedTo: [] }), [{ ...ended, lookedAt: '2026-12-17T16:47:50.000Z' }])
  assert.deepEqual(await list(at + LOOKING_MS - 1, { at, handedTo: [] }), [{ ...ended, lookedAt: '2026-12-17T16:47:50.000Z' }], 'nothing changed: it reads every thread every five minutes')
  // Its row is off, or its reads fail: no change reaches the run by it, and every one after the run ended counts.
  assert.deepEqual(await list(at + LOOKING_MS, { at, handedTo: [] }), [ended])
  assert.deepEqual(await list(at, { handedTo: [] }), [ended])
})
