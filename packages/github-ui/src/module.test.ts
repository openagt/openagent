import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_ACCOUNT, prStates, type GitHostRequest, type PullRequestCheck } from '@openagt/github'
import type { ProjectRef } from '@openagt/plugins'
import type { RunSummary } from '@openagt/sessions'
import { memoryStore } from '@openagt/local-data/testing'
import { COMPUTER } from '@openagt/local-data'
import { fakeApp } from '@openagt/ui/testing'
import { ADD_ACCOUNT } from './ids.js'
import { MERGES_WATCHED, copyRequestsWaiting, githubUiModule, requestsWaiting } from './module.js'

// github-ui as a module: the pull requests that wait on the person, and the plugins told of the merged ones.

const SHOP: ProjectRef = { id: 'shop', name: 'shop', dir: '/projects/shop' }

test("the project's open requests that wait on the person to merge them: a run's goes to the run, by the request its record names or its branch (the newest run on it); one of no run that OpenAgent's account opened opens on GitHub, a draft of it is not asking", () => {
  const pr = (number: number, over: Record<string, unknown> = {}) => ({ number, title: `Request ${number}`, url: `https://github.com/o/r/pull/${number}`, isDraft: false, createdAt: '2026-08-21T10:00:00Z', ...over })
  const run = (id: string, startedAt: string, over: Partial<RunSummary> = {}): RunSummary => ({ id, status: 'done', startedAt, prompt: '', ...over })
  const runs = [
    run('r1', '2026-08-20T09:00:00Z', { title: 'Fix the login', pr: { number: 1, url: 'https://github.com/o/r/pull/1' } }),
    run('r0', '2026-08-19T09:00:00Z', { prompt: 'Make a dark mode', branch: 'agent/dark-mode' }),
    run('r2', '2026-08-20T10:00:00Z', { branch: 'agent/dark-mode' }),
  ]
  const items = requestsWaiting([pr(1, { author: 'someone' }), pr(2, { isDraft: true, headRefName: 'agent/dark-mode' }), pr(3, { author: 'Me-Agent' }), pr(4, { isDraft: true, headRefName: 'mine', author: 'me-agent' }), pr(5, { author: 'me' })], runs, ['me-agent'])
  assert.deepEqual(
    items.map(item => [item.id, item.scope, item.run, item.title]),
    [
      ['https://github.com/o/r/pull/1', 'run', 'r1', 'Fix the login'],
      ['https://github.com/o/r/pull/2', 'run', 'r2', 'agent/dark-mode'],
      ['https://github.com/o/r/pull/3', 'project', undefined, 'Request 3'],
    ],
  )
  assert.deepEqual(items[2], { kind: 'waiting', scope: 'project', id: 'https://github.com/o/r/pull/3', words: 'Needs merge', title: 'Request 3', detail: '#3', mark: 'pull-request', since: '2026-08-21T10:00:00Z', fix: { label: 'Open PR #3', href: 'https://github.com/o/r/pull/3' } })
})

test('a request set to merge by itself once its checks pass waits on no one: neither its run nor the project lists it (#2614)', () => {
  const pr = (number: number, over: Record<string, unknown> = {}) => ({ number, title: `Request ${number}`, url: `https://github.com/o/r/pull/${number}`, isDraft: false, author: 'me-agent', ...over })
  const runs: RunSummary[] = [{ id: 'r1', status: 'done', startedAt: '2026-12-09T02:20:00Z', prompt: '', title: 'Each /triage row says only its own part', pr: { number: 2611, url: 'https://github.com/o/r/pull/2611' } }]
  const items = requestsWaiting([pr(2611, { armed: true }), pr(2612, { armed: true }), pr(2613)], runs, ['me-agent'])
  assert.deepEqual(
    items.map(item => item.detail),
    ['#2613'],
  )
})

test('a request set to merge by itself waits on the person again with a red check or a conflict, said so; while its checks go or pass it waits on no one (#2800)', () => {
  const pr = (number: number) => ({ number, title: `Request ${number}`, url: `https://github.com/o/r/pull/${number}`, isDraft: false, author: 'me-agent', armed: true as const })
  const runs: RunSummary[] = [{ id: 'r1', status: 'done', startedAt: '2026-12-14T11:49:56Z', prompt: '', title: 'Browser notifications carry the mark in color', pr: { number: 2800, url: 'https://github.com/o/r/pull/2800' } }]
  const check = (name: string, state: PullRequestCheck['state']): PullRequestCheck => ({ name, state })
  const standing: Record<string, { checks: PullRequestCheck[]; conflictsWith?: string }> = {
    // #2800: "agent packages tests" red, and "build", which needs it.
    'https://github.com/o/r/pull/2800': { checks: [check('typecheck', 'passed'), check('agent packages tests', 'failed'), check('build', 'failed')] },
    'https://github.com/o/r/pull/2801': { checks: [check('typecheck', 'passed'), check('build', 'running')] },
    'https://github.com/o/r/pull/2802': { checks: [check('build', 'passed')], conflictsWith: 'main' },
    'https://github.com/o/r/pull/2803': { checks: [check('build', 'passed'), check('lint', 'skipped')] },
  }
  const items = requestsWaiting([2800, 2801, 2802, 2803, 2804].map(pr), runs, ['me-agent'], new Map(), url => standing[url])
  assert.deepEqual(
    items.map(item => [item.words, item.detail, item.scope, item.run]),
    [
      ['Checks failed', '#2800', 'run', 'r1'],
      ['Has conflicts', '#2802', 'project', undefined],
    ],
  )
})

test("a session sent one task after another waits on the person with each request it opened, under its own name: by the requests its record names, and while it works by the ones its account opened on the branches its checkout left since it started", async () => {
  const pr = (number: number, branch: string, createdAt: string, author = 'me-agent') => ({ number, title: `Request ${number}`, url: `https://github.com/o/r/pull/${number}`, isDraft: false, headRefName: branch, createdAt, author })
  // #2507 is a contributor's, opened while the session worked, which it checked out to review it and left: not its own, nor the person's.
  const open = [pr(2508, 'agent-merged-pr-leaves-queue', '2026-12-05T21:51:44Z'), pr(2509, 'agent-session-copies-like-project', '2026-12-05T22:10:01Z'), pr(2510, 'agent-home-button-opens-home', '2026-12-05T22:13:53Z'), pr(2400, 'agent-old-work', '2026-12-01T10:00:00Z'), pr(2507, 'codex/literal-hash-fragment-links', '2026-12-05T21:45:00Z', 'a-contributor')]
  const named = (items: readonly { detail?: string; scope?: string; run?: string; title?: string }[]) => items.map(item => [item.detail, item.scope, item.run, item.title])
  const queued: RunSummary = { id: 'r1', status: 'working', startedAt: '2026-12-05T21:38:42.875Z', prompt: '', title: 'Merged PRs stuck in queue', branch: 'agent-home-button-opens-home', workspace: '/projects/r/.branches/r1', options: { github: { account: 'Me-Agent' } } }
  const left = new Map([['r1', ['agent-merged-pr-leaves-queue', 'codex/literal-hash-fragment-links', 'agent-session-copies-like-project', 'agent-old-work']]])
  const expected = [
    ['#2508', 'run', 'r1', 'Merged PRs stuck in queue'],
    ['#2509', 'run', 'r1', 'Merged PRs stuck in queue'],
    ['#2510', 'run', 'r1', 'Merged PRs stuck in queue'],
    ['#2400', 'project', undefined, 'Request 2400'],
  ]
  assert.deepEqual(named(requestsWaiting(open, [queued], ['me-agent'], left)), expected, 'a request opened before the run started is not its own')
  const ended: RunSummary = { ...queued, status: 'done', endedAt: '2026-12-05T22:21:22Z', pr: { number: 2510, url: open[2]!.url }, earlierPrs: [{ number: 2508, url: open[0]!.url }, { number: 2509, url: open[1]!.url }] }
  assert.deepEqual(named(requestsWaiting(open, [ended], ['me-agent'])), expected)

  // The module reads the branches only for a working run, and only while a request opened since it started is of no run.
  const asked: string[] = []
  const attention = (runs: RunSummary[]) =>
    githubUiModule({
      onGithub: async () => true,
      openRequests: async () => open,
      requestStates: async () => undefined,
      runRequests: async () => [],
      agentLogins: async () => ['me-agent'],
      branchesWorked: async (dir, since) => (asked.push(`${dir} ${since}`), left.get('r1')!),
    }).ui.attention!({ project: SHOP } as never, { runs: async () => runs } as never)
  assert.deepEqual(named(await attention([queued])), expected)
  assert.deepEqual(asked, ['/projects/r/.branches/r1 2026-12-05T21:38:42.875Z'])
  assert.deepEqual(named(await attention([ended])), expected)
  assert.equal(asked.length, 1, 'an ended run: its record names them')
})

test("an open request of no session of the person's, opened by someone else or another person's agent, does not wait on them: only one of OpenAgent's accounts of theirs does", async () => {
  const pr = (number: number, author?: string) => ({ number, title: `Request ${number}`, url: `https://github.com/vikejs/vike/pull/${number}`, isDraft: false, createdAt: '2026-12-01T10:00:00Z', ...(author !== undefined ? { author } : {}) })
  const open = [pr(3813, 'nitedani-agent'), pr(3727, 'nitedani-agent'), pr(3257, 'a-contributor'), pr(3800), pr(3820, 'suleimansh-agent')]
  const read: { url: string; number?: number }[][] = []
  const attention = githubUiModule({
    onGithub: async () => true,
    openRequests: async () => open,
    requestStates: async () => undefined,
    agentLogins: async () => ['suleimansh-agent'],
  }).ui.attention!
  const items = await attention({ project: SHOP, pullRequestsRead: (prs: readonly { url: string; number?: number }[]) => read.push([...prs]) } as never, { runs: async () => [] } as never)
  assert.deepEqual(items.map(item => item.detail), ['#3820'])
  // Every open request is still read: a run's row is marked by it all the same. With its number: one read as a run's stays its run's by it (vike #3858).
  const said = read.at(-1)?.filter(pr => open.some(one => one.url === pr.url)) ?? []
  assert.deepEqual(said.map(pr => pr.number), open.map(pr => pr.number))
})

test("a pull request with no session that the person opened by hand, with their own GitHub login, is not OpenAgent's: it does not wait on them; one OpenAgent's account on this machine opened does", async () => {
  // #2519, opened from a terminal as suleimansh: "Needs merge" in "Waiting on human", though no session opened it.
  const dir = mkdtempSync(join(tmpdir(), 'github-own-requests-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = dir
  try {
    mkdirSync(join(dir, 'openagent-github', 'suleimansh-agent'), { recursive: true })
    writeFileSync(join(dir, 'openagent-github', 'suleimansh-agent', 'hosts.yml'), '')
    const pr = (number: number, author: string) => ({ number, title: `Request ${number}`, url: `https://github.com/openagt/openagent/pull/${number}`, isDraft: false, createdAt: '2026-12-06T03:00:00Z', author })
    const attention = githubUiModule({ onGithub: async () => true, openRequests: async () => [pr(2519, 'suleimansh'), pr(2521, 'suleimansh-agent')], requestStates: async () => undefined, runRequests: async () => [] }).ui.attention!
    // The person's own login is known here: the one their profile was copied from.
    const app = { runs: async () => [], settings: { get: async () => ({ login: 'suleimansh' }) } }
    assert.deepEqual((await attention({ project: SHOP } as never, app as never)).map(item => item.detail), ['#2521'])
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    rmSync(dir, { recursive: true, force: true })
  }
})

test("an open request of a session's copy of another repository waits on the person as that session's: its row opens the session", () => {
  const run: RunSummary = { id: 'r1', status: 'done', startedAt: '2026-11-26T15:59:49Z', endedAt: '2026-11-26T16:05:00Z', prompt: '', title: 'Add PR-flow test lines', copyPrs: [{ repo: 'oa-newuser', number: 11, url: 'https://github.com/me/oa-newuser/pull/11' }, { repo: 'docs', number: 4, url: 'https://github.com/me/docs/pull/4' }, { repo: 'site', number: 2, url: 'https://github.com/me/site/pull/2' }] }
  const read = [
    { url: 'https://github.com/me/oa-newuser/pull/11', state: 'open', title: 'Add a line' },
    { url: 'https://github.com/me/docs/pull/4', state: 'merged' },
  ]
  // Open, it waits; merged, it does not; never read here, nothing is said of it.
  assert.deepEqual(copyRequestsWaiting([run], read), [
    { kind: 'waiting', scope: 'run', run: 'r1', id: 'https://github.com/me/oa-newuser/pull/11', words: 'Needs merge', title: 'Add PR-flow test lines', detail: 'oa-newuser #11', mark: 'pull-request', since: '2026-11-26T16:05:00Z', fix: { label: 'Open PR #11', href: 'https://github.com/me/oa-newuser/pull/11' } },
  ])
})

test("above the box that would start a run in a project on GitHub, OpenAgent with no GitHub account is a step with its press, \"Connect GitHub\", in place of the check's line to read", async () => {
  // The project's requests are read as one of OpenAgent's accounts: with none, those reads refuse, and the step is said all the same.
  const attention = (accounts: { login: string; ok: boolean }[]) =>
    githubUiModule({
      onGithub: async () => true,
      openRequests: async () => (accounts.length > 0 ? [] : Promise.reject(new Error(NO_ACCOUNT))),
      requestStates: async () => undefined,
      runRequests: async () => [],
      agentLogins: async () => [],
      accounts: async () => ({ installed: true, accounts }) as never,
    }).ui.attention!
  const app = { runs: async () => [] } as never
  const [item, ...rest] = await attention([])({ project: SHOP, options: {} } as never, app)
  assert.deepEqual(rest, [])
  assert.deepEqual(item, {
    kind: 'setup',
    scope: 'run',
    id: 'run-account',
    words: 'Connect GitHub',
    detail: 'OpenAgent pushes and opens pull requests with a GitHub account of its own, never your own login.',
    fix: { label: 'Connect GitHub', action: ADD_ACCOUNT },
    problem: NO_ACCOUNT,
    // The onboarding card's step it says again: the Overview, which shows the card, leaves it out under the box.
    step: 'no-account',
  })
  // With an account, nothing; nor on the project's own pages, which start no run; nor for an account the session names, which the check says by its name.
  assert.deepEqual(await attention([{ login: 'octo-agent', ok: true }])({ project: SHOP, options: {} } as never, app), [])
  // A run in the project's folder publishes nothing: nothing stops it.
  assert.deepEqual(await attention([{ login: 'octo-agent', ok: true }])({ project: SHOP, options: { 'git-branches': { worksIn: 'folder' } } } as never, app), [])
  await assert.rejects(async () => attention([])({ project: SHOP } as never, app), new RegExp(NO_ACCOUNT))
  await assert.rejects(async () => attention([])({ project: SHOP, options: { github: { account: 'octo-agent' } } } as never, app), new RegExp(NO_ACCOUNT))
})

test("a session with no project waits on the request it opened from its copy of a project, as its own", async () => {
  const url = 'https://github.com/me/test-project/pull/53'
  // How the request stands, as the project's own listing read it.
  await prStates('/projects/test-project', async () => ({ requests: async () => ({ ok: true, requests: [{ number: 53, url, state: 'open', title: 'Bring README in line', draft: false, branch: 'agent-x', head: 'abc', createdAt: '2026-12-02T20:10:00Z' }] }) }))
  const run: RunSummary = { id: 's1', status: 'done', startedAt: '2026-12-02T20:04:36Z', endedAt: '2026-12-02T20:12:00Z', prompt: '', title: 'Update README', copyPrs: [{ repo: 'test-project', number: 53, url }] }
  const attention = githubUiModule({ accounts: async () => ({ installed: true, accounts: [{ login: 'me', ok: true }] }) as never }).ui.attention!
  const items = await attention({ waiting: async () => [] } as never, { runs: async () => [run] } as never)
  assert.deepEqual(
    items.map(item => [item.kind === 'waiting' && item.scope, item.kind === 'waiting' && item.scope === 'run' && item.run, item.id]),
    [['run', 's1', url]],
  )
})

test("a request seen merged since the app started is told to the plugins at once, GitHub's auto-merge's too, as Merge PR tells them; one merged before is not, by this listener (#2810)", async () => {
  let listener: ((dir: string, request: GitHostRequest) => void) | undefined
  const closed: [string, number][] = []
  const lifecycle = githubUiModule({
    merges: told => {
      listener = told
      return () => void (listener = undefined)
    },
    tellMerged: async (dir, number) => void closed.push([dir, number]),
    now: () => Date.parse('2026-12-14T17:40:00Z'),
  }).ui.lifecycle!
  const merged = (number: number, mergedAt?: string): GitHostRequest => ({ number, url: `https://github.com/o/r/pull/${number}`, state: 'merged', title: 'T', draft: false, branch: 'agent-x', head: 'abc', createdAt: '2026-12-14T17:00:00Z', ...(mergedAt !== undefined ? { mergedAt } : {}) })
  assert.equal(listener, undefined, 'nothing listens before the app started')
  await lifecycle.started!(fakeApp())
  // #2811 armed to merge on green, merged by GitHub at 17:44:58, seen by the session's page.
  listener!('/projects/openagent/.branches/agent-x', merged(2811, '2026-12-14T17:44:58Z'))
  listener!(SHOP.dir, merged(2700, '2026-12-01T09:00:00Z'))
  listener!(SHOP.dir, merged(2701))
  assert.deepEqual(closed, [['/projects/openagent/.branches/agent-x', 2811]])
  await lifecycle.stopping!({ pause: false }, fakeApp())
  assert.equal(listener, undefined, 'stopped with the app')
})

test('the pull requests merged while the app was off are told as it starts, from the time it kept as it stopped; the first start tells none', async () => {
  const store = memoryStore()
  const closed: [string, number][] = []
  const asked: [string, string][] = []
  let clock = Date.parse('2026-12-24T10:00:00Z')
  const module = (merged: { number: number; mergedAt?: string }[] | Error) =>
    githubUiModule({
      merges: () => () => {},
      onGithub: async dir => dir === SHOP.dir,
      mergedSince: async (dir, since) => {
        asked.push([dir, since])
        if (merged instanceof Error) throw merged
        return merged
      },
      tellMerged: async (dir, number) => void closed.push([dir, number]),
      now: () => clock,
      store,
    }).ui.lifecycle!
  const app = fakeApp({ projects: async () => [SHOP, { id: 'elsewhere', name: 'elsewhere', dir: '/work/elsewhere' }] })
  const until = async () => JSON.parse((await store.read(COMPUTER, MERGES_WATCHED)) ?? '{}').until as string | undefined
  const settled = () => new Promise(resolve => setTimeout(resolve, 10))

  // The first start: nothing was watched before it, so nothing is told, and it watches from now on.
  const first = module([{ number: 1, mergedAt: '2026-12-20T00:00:00Z' }])
  await first.started!(app)
  await settled()
  assert.deepEqual([closed, asked, await until()], [[], [], '2026-12-24T10:00:00.000Z'])
  clock = Date.parse('2026-12-24T11:00:00Z')
  await first.stopping!({ pause: false }, app)
  assert.equal(await until(), '2026-12-24T11:00:00.000Z', 'kept as it stopped')

  // Off for a night: #7 merged meanwhile; #8 merged after it started again, which the listener tells.
  clock = Date.parse('2026-12-25T08:00:00Z')
  const second = module([{ number: 8, mergedAt: '2026-12-25T08:00:05Z' }, { number: 7, mergedAt: '2026-12-25T02:00:00Z' }])
  await second.started!(app)
  await settled()
  assert.deepEqual(asked, [[SHOP.dir, '2026-12-24T11:00:00.000Z']], 'asked of the projects on GitHub, since it stopped')
  assert.deepEqual(closed, [[SHOP.dir, 7]])
  assert.equal(await until(), '2026-12-25T08:00:00.000Z')
  await second.stopping!({ pause: false }, app)

  // GitHub cannot answer: the time stays, even as the app stops, so the next start tells them.
  const kept = await until()
  clock = Date.parse('2026-12-26T08:00:00Z')
  const third = module(new Error('gh: HTTP 502'))
  await third.started!(app)
  await settled()
  await third.stopping!({ pause: false }, app)
  assert.equal(await until(), kept)
})
