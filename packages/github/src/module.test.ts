import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { COMPUTER, PROFILES, RunOrder, chainStore, settingsIn, type GithubFacts, type ProjectRef, type PullRequest, type PullRequestCheck, type RunContext, type RunFacts, type RunSummary } from '@openagt/hooks'
import { fakeApp, fakeRun, memoryStore } from '@openagt/hooks/testing'
import { homedir, tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { COPY_READY_ENV } from '@openagt/git-branches'
import { MERGES_WATCHED, copyRequestsWaiting, githubModule, requestsWaiting, type GithubDeps } from './module.js'
import { ADD_ACCOUNT } from './ids.js'
import { NO_ACCOUNT } from './working-account.js'
import { prStates, type GitHostRequest } from './pulls.js'

// github as a module: the account a run works as, and the pull request a run's branch has, read
// back into the run's facts.

const SHOP: ProjectRef = { id: 'shop', name: 'shop', dir: '/projects/shop' }
const PR_12: PullRequest = { number: 12, url: 'https://github.com/me/shop/pull/12' }
const PR_13: PullRequest = { number: 13, url: 'https://github.com/me/shop/pull/13' }

/** The step that points pushes at the account's fork. */
const STEP = "push to the account's fork where it cannot write to the project, from its checkout and its copies of repos"

/** The module's step of that name, with `deps`. */
function stepOf(name: string, deps: GithubDeps = {}) {
  const step = (githubModule(deps).hooks['run.step'] ?? []).find(one => one.name === name)
  assert.ok(step, `a step "${name}"`)
  return step
}

/** The module's read-back step, reading whatever request `now` says the branch has. */
function readBack(now: () => PullRequest | undefined, asked: string[] = []) {
  return stepOf('read the pull request back', { requestOfBranch: async (dir, branch) => (asked.push(`${dir} ${branch}`), now()) })
}

/** A run's github facts once the step read them back, from the facts it had; `null` for a run with no project. */
async function after(facts: RunFacts, now: () => PullRequest | undefined, project: ProjectRef | null = SHOP): Promise<GithubFacts | undefined> {
  const ctx: RunContext = fakeRun({ ...(project ? { project } : {}), facts })
  await readBack(now).run(ctx)
  return ctx.facts.github
}

test("it works as the run's account first of all, and reads the pull request back after the branch is, before the record is saved", () => {
  assert.deepEqual(
    (githubModule().hooks['run.step'] ?? []).map(step => [step.order, step.name]),
    [
      [RunOrder.ACCOUNTS, "work as the run's account"],
      [RunOrder.WORKSPACE + 50, "push to the account's fork where it cannot write to the project, from its checkout and its copies of repos"],
      [RunOrder.CONTEXT, 'tell the agent to name the humans in its commits'],
      [RunOrder.CONTEXT, 'tell the agent to open what it posts with its header'],
      [RunOrder.RUN - 1, 'note when the agent starts'],
      [RunOrder.RECORD - 10, 'read the pull request back'],
    ],
  )
})

test("a run in a project on GitHub gets the module's skill, with its command, and so does a session with no project, which works on GitHub in its copies; a project elsewhere does not", async () => {
  const skills = githubModule({ onGithub: async dir => dir === SHOP.dir }).hooks['run.skills']!
  const [skill, ...more] = await skills({ project: SHOP })
  assert.deepEqual([skill?.name, skill?.command, more], ['github', 'github', []])
  assert.match(String(skill?.dir), /\/github\/$/, "the package's own folder, its SKILL.md in it")
  assert.deepEqual(await skills({ project: { ...SHOP, dir: '/projects/on-gitlab' } }), [])
  assert.deepEqual((await skills({})).map(one => one.name), ['github'])
})

test('its skill says an answer to a question asked on GitHub goes there, a line comment\'s in its own thread, not only in the chat', () => {
  const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /When your work answers a question or a request someone wrote on GitHub .* post the answer there, not only in your final message/)
  assert.match(skill, /A line comment's question is answered in its own thread \(`--reply-to`\)/)
  assert.match(skill, /github comment <pull request number> --reply-to /)
})

test("its skill says an agent updates its own pull request's title and body itself when the work changes what it does, with gh pr edit: only comments must go through github comment (#2856)", () => {
  // #2839's agent renamed Secure Mode in review, then said it couldn't edit the pull request's title and body: it read "comment only with github comment, never gh" as covering them.
  const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /When the work changes that, such as a rename or a redesign asked in review, update them yourself, never leaving it to a person nor telling them you cannot: `gh pr edit <number> --title "<…>" --body-file <file>`/)
  assert.match(skill, /its first line, which `github open` wrote, and its `Closes` lines kept\. Only comments must go through `github comment`\./)
})

/** The account step, with the repositories that are on GitHub and the accounts OpenAgent has; what it was asked goes in `asked`. */
function accountStep(onGithub: string[], accounts: Record<string, string>, runs: string | undefined, asked: string[] = []) {
  return stepOf("work as the run's account", {
    onGithub: async dir => onGithub.includes(dir),
    workAs: async (dir, user, commitsIn) => {
      asked.push(`${dir} ${user ?? '(the account runs use)'}, commits in ${commitsIn.project !== undefined ? commitsIn.project : `session ${commitsIn.session}`}`)
      const login = user ?? runs
      if (login === undefined || accounts[login] === undefined) throw new Error(`OpenAgent has no GitHub account${user !== undefined ? ` ${user}` : ''}`)
      return { login, env: { GH_TOKEN: accounts[login] } }
    },
  })
}

test("a run on GitHub works as the account picked for it, else the one runs use: its environment is the run's, and its login is kept", async () => {
  const asked: string[] = []
  const step = accountStep([SHOP.dir], { octo: 'octo-token', 'octo-agent': 'agent-token' }, 'octo', asked)
  const picked = fakeRun({ project: SHOP, options: { github: { account: 'octo-agent' } } })
  await step.run(picked)
  assert.deepEqual(picked.env, { GH_TOKEN: 'agent-token' })
  assert.deepEqual(picked.facts.github, { account: 'octo-agent' })
  const unpicked = fakeRun({ project: SHOP, facts: { github: { pr: PR_12 } } })
  await step.run(unpicked)
  assert.deepEqual(unpicked.env, { GH_TOKEN: 'octo-token' })
  assert.deepEqual(unpicked.facts.github, { pr: PR_12, account: 'octo' }, 'the facts it had are kept')
  assert.deepEqual(asked, ['/projects/shop octo-agent, commits in /projects/shop', '/projects/shop (the account runs use), commits in /projects/shop'])
})

test("with no account picked for it, a run works as the Default profile's; one that cannot be used here gives way to the account runs use, where one picked for it is refused", async () => {
  const step = accountStep([SHOP.dir], { octo: 'octo-token', 'octo-agent': 'agent-token' }, 'octo')
  const store = chainStore([memoryStore()])
  const onDefault = async (account: string) => {
    await settingsIn(store).set(PROFILES, [{ id: 'default', name: 'Default', options: { github: { account } } }])
    const run = fakeRun({ project: SHOP, store })
    await step.run(run)
    return run.facts.github
  }
  assert.deepEqual(await onDefault('octo-agent'), { account: 'octo-agent' })
  assert.deepEqual(await onDefault('gone'), { account: 'octo' })
  await assert.rejects(async () => step.run(fakeRun({ project: SHOP, options: { github: { account: 'gone' } } })), /works as @gone on GitHub, and it cannot be used here/)
})

test('a session with no project works as its account whatever its repos, and with none: the one picked, else the one runs use; a project that is not on GitHub works as no account', async () => {
  const asked: string[] = []
  const step = accountStep(['/repos/site'], { octo: 'octo-token', 'octo-agent': 'agent-token' }, 'octo', asked)
  const repos = [
    { name: 'notes', from: '/repos/notes' },
    { name: 'site', from: '/repos/site' },
  ]
  for (const session of [fakeRun({ options: { 'git-branches': { repos } } }), fakeRun({ options: { 'git-branches': { repos: [repos[0]!] } } }), fakeRun({})]) {
    await step.run(session)
    assert.deepEqual([session.env, session.facts.github], [{ GH_TOKEN: 'octo-token' }, { account: 'octo' }])
  }
  const picked = fakeRun({ options: { github: { account: 'octo-agent' } } })
  await step.run(picked)
  assert.deepEqual([picked.env, picked.facts.github], [{ GH_TOKEN: 'agent-token' }, { account: 'octo-agent' }])
  assert.deepEqual(asked, [...Array(3).fill(`${homedir()} (the account runs use), commits in session run-1`), `${homedir()} octo-agent, commits in session run-1`], 'its commits are in its own folder, where its repos are copied')
  const elsewhere = fakeRun({ project: { ...SHOP, dir: '/projects/elsewhere' } })
  await step.run(elsewhere)
  assert.deepEqual([elsewhere.env, elsewhere.facts.github], [{}, undefined])
  assert.equal(asked.length, 4)
})

test('a session with no project, no account picked, and none OpenAgent has goes on as no account: it may need none', async () => {
  const step = accountStep([], {}, undefined)
  const session = fakeRun({})
  await step.run(session)
  assert.deepEqual([session.env, session.facts.github], [{}, undefined])
})

test("a run in the project's own folder with no account of OpenAgent's goes on as no account, since it publishes nothing; one picked that cannot be used is still refused", async () => {
  const IN_FOLDER = { 'git-branches': { worksIn: 'folder' as const } }
  const run = fakeRun({ project: SHOP, options: IN_FOLDER })
  await accountStep([SHOP.dir], {}, undefined).run(run)
  assert.deepEqual([run.env, run.facts.github], [{}, undefined])
  const known = fakeRun({ project: SHOP, options: IN_FOLDER })
  await accountStep([SHOP.dir], { octo: 'octo-token' }, 'octo').run(known)
  assert.deepEqual(known.facts.github, { account: 'octo' }, 'where there is one, what it opens when asked is opened as it')
  await assert.rejects(async () => accountStep([SHOP.dir], {}, undefined).run(fakeRun({ project: SHOP, options: { ...IN_FOLDER, github: { account: 'someone' } } })), /works as @someone on GitHub/)
})

test('a run that cannot work as its account on GitHub is refused, and says which: in a project, in a session with no project, and a project on no GitHub repository that picked one', async () => {
  const step = accountStep([SHOP.dir], { octo: 'octo-token' }, undefined)
  await assert.rejects(async () => step.run(fakeRun({ project: SHOP })), /^Error: OpenAgent has no GitHub account$/)
  await assert.rejects(async () => step.run(fakeRun({ project: SHOP, options: { github: { account: 'someone' } } })), /^Error: This session works as @someone on GitHub, and it cannot be used here: OpenAgent has no GitHub account someone$/)
  await assert.rejects(async () => step.run(fakeRun({ options: { github: { account: 'someone' } } })), /^Error: This session works as @someone on GitHub, and it cannot be used here: OpenAgent has no GitHub account someone$/)
  await assert.rejects(async () => step.run(fakeRun({ project: { ...SHOP, dir: '/projects/elsewhere' }, options: { github: { account: 'octo' } } })), /This session works as @octo on GitHub, and it works in no repository on GitHub/)
})

test("the request of the branch the run's work is on; none asked for a run with no branch or no project", async () => {
  const asked: string[] = []
  const ctx = fakeRun({ project: SHOP, facts: { 'git-branches': { branch: 'agent-fix-it' } } })
  await readBack(() => PR_12, asked).run(ctx)
  assert.deepEqual(ctx.facts.github, { pr: PR_12 })
  assert.deepEqual(asked, ['/projects/shop agent-fix-it'])
  assert.equal(await after({}, () => PR_12), undefined)
  assert.equal(await after({ 'git-branches': { branch: 'agent-fix-it' } }, () => PR_12, null), undefined)
})

test('a run that opens another request keeps the one before among its earlier ones, once; work moved back takes its request back', async () => {
  const branch = { 'git-branches': { branch: 'agent-fix-it' } }
  assert.deepEqual(await after({ ...branch, github: { pr: PR_12 } }, () => PR_13), { pr: PR_13, earlierPrs: [PR_12] })
  assert.deepEqual(await after({ ...branch, github: { pr: PR_13, earlierPrs: [PR_12] } }, () => PR_13), { pr: PR_13, earlierPrs: [PR_12] }, 'the same request again: nothing new')
  assert.deepEqual(await after({ ...branch, github: { pr: PR_13, earlierPrs: [PR_12] } }, () => PR_12), { pr: PR_12, earlierPrs: [PR_13] })
  assert.deepEqual(await after({ ...branch, github: { pr: PR_12, earlierPrs: [PR_12] } }, () => PR_12), { pr: PR_12, earlierPrs: [] }, 'an emptied list is said too')
  assert.deepEqual(await after({ ...branch, github: { pr: PR_12 } }, () => undefined), { pr: PR_12 }, 'nothing read: the request the run had stays')
  assert.deepEqual(await after({ ...branch, github: { pr: PR_12 } }, () => { throw new Error('gh: not logged in') }), { pr: PR_12 }, 'GitHub could not say: the same')
})

/** A run through one module's steps: its agent started (`started`), then its request read back. */
async function readBackAfterStart(deps: GithubDeps, ctx: RunContext, started = true): Promise<void> {
  const steps = githubModule(deps).hooks['run.step'] ?? []
  if (started) await steps.find(step => step.name === 'note when the agent starts')!.run(ctx)
  await steps.find(step => step.name === 'read the pull request back')!.run(ctx)
}

test('a run sent one task after another keeps the request it opened on each branch it left, oldest first, as its account opened them since its agent started', async () => {
  const PR_14: PullRequest = { number: 14, url: 'https://github.com/me/shop/pull/14' }
  const asked: unknown[] = []
  const deps: GithubDeps = {
    requestOfBranch: async () => PR_14,
    branchesWorked: async (dir, since) => (asked.push(['branches', dir, since]), ['agent-first-task', 'agent-second-task', 'agent-third-task']),
    requestsOpened: async (dir, query) => (asked.push(['requests', dir, query]), [PR_12, PR_13]),
  }
  const ctx = fakeRun({ project: SHOP, workspace: '/projects/shop/.branches/agent-run-1', facts: { 'git-branches': { branch: 'agent-third-task' }, github: { account: 'octo-agent' } } })
  const noted = Date.now()
  await readBackAfterStart(deps, ctx)
  assert.deepEqual(ctx.facts.github, { account: 'octo-agent', pr: PR_14, earlierPrs: [PR_12, PR_13] })
  const [[, at, since], [, dir, query]] = asked as [[string, string, string], [string, string, unknown]]
  assert.ok(Math.abs(Date.parse(since) - noted) < 5_000, 'since its agent started')
  assert.deepEqual([at, dir, query], ['/projects/shop/.branches/agent-run-1', SHOP.dir, { branches: ['agent-first-task', 'agent-second-task'], since, author: 'octo-agent' }])

  // A request already its own, or among its earlier ones, is said once.
  const again = fakeRun({ project: SHOP, workspace: '/w', facts: { 'git-branches': { branch: 'agent-third-task' }, github: { pr: PR_14, earlierPrs: [PR_12] } } })
  const twice: GithubDeps = { ...deps, requestsOpened: async () => [PR_12, PR_13, PR_14] }
  await readBackAfterStart(twice, again)
  assert.deepEqual(again.facts.github, { pr: PR_14, earlierPrs: [PR_12, PR_13] })

  // A run whose agent never started here, or that left no branch, asks for none.
  asked.length = 0
  const unstarted = fakeRun({ project: SHOP, workspace: '/w', facts: { 'git-branches': { branch: 'agent-third-task' } } })
  await readBackAfterStart(deps, unstarted, false)
  assert.deepEqual([unstarted.facts.github, asked], [{ pr: PR_14 }, []])
  const stayed = fakeRun({ project: SHOP, workspace: '/w', facts: { 'git-branches': { branch: 'agent-third-task' } } })
  const one: GithubDeps = { ...deps, branchesWorked: async () => ['agent-third-task'] }
  await readBackAfterStart(one, stayed)
  assert.deepEqual([stayed.facts.github, asked], [{ pr: PR_14 }, []])
})

test('git work outside a run reaches a repository on GitHub as the account runs use, and no repository elsewhere', async () => {
  const access = { env: { GH_TOKEN: 'token' } }
  const git = githubModule({ reach: async () => access }).hooks['account.access']?.git
  assert.ok(git)
  assert.deepEqual(await git('https://github.com/me/shop.git'), access)
  assert.deepEqual(await git('git@github.com:me/shop.git'), access)
  assert.equal(await git('https://gitlab.com/me/shop.git'), undefined)
  assert.equal(await githubModule({ reach: async () => undefined }).hooks['account.access']?.git?.('https://github.com/me/shop.git'), undefined)
})

test("outside a run, whether a run could work as an account is asked in a project on GitHub, and in a session with no project in the person's home folder; a project elsewhere is not github's", async () => {
  const asked: string[] = []
  const runAs = githubModule({
    onGithub: async dir => dir === SHOP.dir,
    runAs: async (dir, login) => (asked.push(`${dir} ${login ?? 'runs'}`), login === 'stranger' ? { ok: false, error: 'OpenAgent has no account stranger' } : { ok: true, login: login ?? 'octo-agent', env: { GH_TOKEN: 'token' } }),
  }).hooks['account.access']?.runAs
  assert.ok(runAs)
  assert.deepEqual(await runAs(SHOP.dir), { ok: true, login: 'octo-agent', env: { GH_TOKEN: 'token' } })
  assert.deepEqual(await runAs(undefined, 'stranger'), { ok: false, error: 'OpenAgent has no account stranger' })
  assert.equal(await runAs('/projects/elsewhere', 'octo-agent'), undefined)
  assert.deepEqual(asked, [`${SHOP.dir} runs`, `${homedir()} stranger`])
})

test("the people behind commit emails are asked of GitHub for a project on GitHub alone, an agent account said with the person it works for", async () => {
  const people = githubModule({
    onGithub: async dir => dir === SHOP.dir,
    people: async (_dir, emails) => emails.map(email => ({ email, login: email.split('@')[0]! })),
    agentsOf: async () => login => (login === 'rom-agent' ? 'rom' : undefined),
  }).hooks['account.access']?.people
  assert.ok(people)
  assert.deepEqual(await people(SHOP.dir, ['rom@y.dev', 'rom-agent@y.dev']), [{ email: 'rom@y.dev', login: 'rom' }, { email: 'rom-agent@y.dev', login: 'rom-agent', agentOf: 'rom' }])
  assert.equal(await people('/projects/elsewhere', ['rom@y.dev']), undefined)
})

test("the project's open requests that wait on the person to merge them: a run's goes to the run, by the request its record names or its branch (the newest run on it); one of no run that OpenAgent's account opened opens on GitHub, a draft of it is not asking", () => {
  const pr = (number: number, over: Record<string, unknown> = {}) => ({ number, title: `Request ${number}`, url: `https://github.com/o/r/pull/${number}`, isDraft: false, createdAt: '2026-08-21T10:00:00Z', ...over })
  const run = (id: string, startedAt: string, over: Partial<RunSummary> = {}): RunSummary => ({ id, host: 'here', status: 'done', startedAt, prompt: '', ...over })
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
  const runs: RunSummary[] = [{ id: 'r1', host: 'here', status: 'done', startedAt: '2026-12-09T02:20:00Z', prompt: '', title: 'Each /triage row says only its own part', pr: { number: 2611, url: 'https://github.com/o/r/pull/2611' } }]
  const items = requestsWaiting([pr(2611, { armed: true }), pr(2612, { armed: true }), pr(2613)], runs, ['me-agent'])
  assert.deepEqual(
    items.map(item => item.detail),
    ['#2613'],
  )
})

test('a request set to merge by itself waits on the person again with a red check or a conflict, said so; while its checks go or pass it waits on no one (#2800)', () => {
  const pr = (number: number) => ({ number, title: `Request ${number}`, url: `https://github.com/o/r/pull/${number}`, isDraft: false, author: 'me-agent', armed: true as const })
  const runs: RunSummary[] = [{ id: 'r1', host: 'here', status: 'done', startedAt: '2026-12-14T11:49:56Z', prompt: '', title: 'Browser notifications carry the mark in color', pr: { number: 2800, url: 'https://github.com/o/r/pull/2800' } }]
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
  const queued: RunSummary = { id: 'r1', host: 'here', status: 'working', startedAt: '2026-12-05T21:38:42.875Z', prompt: '', title: 'Merged PRs stuck in queue', branch: 'agent-home-button-opens-home', workspace: '/projects/r/.branches/r1', options: { github: { account: 'Me-Agent' } } }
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
    githubModule({
      onGithub: async () => true,
      openRequests: async () => open,
      requestStates: async () => undefined,
      runRequests: async () => [],
      agentLogins: async () => ['me-agent'],
      branchesWorked: async (dir, since) => (asked.push(`${dir} ${since}`), left.get('r1')!),
    }).hooks['app.attention']!({ project: SHOP } as never, { runs: async () => runs } as never)
  assert.deepEqual(named(await attention([queued])), expected)
  assert.deepEqual(asked, ['/projects/r/.branches/r1 2026-12-05T21:38:42.875Z'])
  assert.deepEqual(named(await attention([ended])), expected)
  assert.equal(asked.length, 1, 'an ended run: its record names them')
})

test("an open request of no session of the person's, opened by someone else or another person's agent, does not wait on them: only one of OpenAgent's accounts of theirs does", async () => {
  const pr = (number: number, author?: string) => ({ number, title: `Request ${number}`, url: `https://github.com/vikejs/vike/pull/${number}`, isDraft: false, createdAt: '2026-12-01T10:00:00Z', ...(author !== undefined ? { author } : {}) })
  const open = [pr(3813, 'nitedani-agent'), pr(3727, 'nitedani-agent'), pr(3257, 'a-contributor'), pr(3800), pr(3820, 'suleimansh-agent')]
  const read: { url: string; number?: number }[][] = []
  const attention = githubModule({
    onGithub: async () => true,
    openRequests: async () => open,
    requestStates: async () => undefined,
    agentLogins: async () => ['suleimansh-agent'],
  }).hooks['app.attention']!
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
    const attention = githubModule({ onGithub: async () => true, openRequests: async () => [pr(2519, 'suleimansh'), pr(2521, 'suleimansh-agent')], requestStates: async () => undefined, runRequests: async () => [] }).hooks['app.attention']!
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
  const run: RunSummary = { id: 'r1', host: 'here', status: 'done', startedAt: '2026-11-26T15:59:49Z', endedAt: '2026-11-26T16:05:00Z', prompt: '', title: 'Add PR-flow test lines', copyPrs: [{ repo: 'oa-newuser', number: 11, url: 'https://github.com/me/oa-newuser/pull/11' }, { repo: 'docs', number: 4, url: 'https://github.com/me/docs/pull/4' }, { repo: 'site', number: 2, url: 'https://github.com/me/site/pull/2' }] }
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
    githubModule({
      onGithub: async () => true,
      openRequests: async () => (accounts.length > 0 ? [] : Promise.reject(new Error(NO_ACCOUNT))),
      requestStates: async () => undefined,
      runRequests: async () => [],
      agentLogins: async () => [],
      accounts: async () => ({ installed: true, accounts }) as never,
    }).hooks['app.attention']!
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
  const run: RunSummary = { id: 's1', host: 'here', status: 'done', startedAt: '2026-12-02T20:04:36Z', endedAt: '2026-12-02T20:12:00Z', prompt: '', title: 'Update README', copyPrs: [{ repo: 'test-project', number: 53, url }] }
  const attention = githubModule({ accounts: async () => ({ installed: true, accounts: [{ login: 'me', ok: true }] }) as never }).hooks['app.attention']!
  const items = await attention({ waiting: async () => [] } as never, { runs: async () => [run] } as never)
  assert.deepEqual(
    items.map(item => [item.kind === 'waiting' && item.scope, item.kind === 'waiting' && item.scope === 'run' && item.run, item.id]),
    [['run', 's1', url]],
  )
})

test("the requests of the run's copies of other repositories are read back off the branch each is on, and kept beside the project's with the ones recorded before", async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtemp, mkdir, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const folder = await mkdtemp(join(tmpdir(), 'copy-prs-'))
  try {
    for (const name of ['site', 'api']) {
      await mkdir(join(folder, name))
      execFileSync('git', ['init', '-q', '-b', `agent-${name}`], { cwd: join(folder, name) })
    }
    const asked: string[] = []
    const ctx = fakeRun({ project: SHOP, facts: { 'git-branches': { branch: 'agent-fix-it', copies: { folder, branch: 'agent-fix-it', made: [{ name: 'site', from: '/repos/site' }, { name: 'api', from: '/repos/api' }] } }, github: { copyPrs: [{ repo: 'api', number: 3, url: 'u3' }] } } })
    await stepOf('read the pull request back', { requestOfBranch: async (dir, branch) => (asked.push(`${dir.slice(folder.length)} ${branch}`), dir.endsWith('site') ? PR_13 : dir === SHOP.dir ? PR_12 : undefined) }).run(ctx)
    assert.deepEqual(ctx.facts.github, { pr: PR_12, copyPrs: [{ repo: 'api', number: 3, url: 'u3' }, { repo: 'site', ...PR_13, branch: 'agent-site' }] })
    assert.deepEqual(asked.filter(one => one.startsWith('/')).sort(), ['/api agent-api', '/site agent-site'])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("a copy keeps every request its agent opened since it started, from any of its branches: one from a second checkout made in it, and the one from the branch it switched away from (vikejs/vike#3857 and #3858, #2577)", async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtemp, mkdir, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const folder = await mkdtemp(join(tmpdir(), 'copy-prs-worktree-'))
  try {
    const vike = join(folder, 'vike')
    await mkdir(vike)
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: vike })
    git('init', '-q', '-b', 'agent-session')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    git('worktree', 'add', '-q', '-b', 'agent-previous-page-context-hydration', join(vike, '.branches', 'agent-previous-page-context-hydration'))
    const PR_3857 = { number: 3857, url: 'https://github.com/vikejs/vike/pull/3857' }
    const PR_3858 = { number: 3858, url: 'https://github.com/vikejs/vike/pull/3858' }
    const asked: unknown[] = []
    const deps: GithubDeps = {
      requestOfBranch: async (dir, branch) => (dir === vike && branch === 'agent-session' ? PR_3857 : undefined),
      requestsOpened: async (dir, query) => (asked.push([dir, query]), [{ ...PR_3857, branch: 'agent-session' }, { ...PR_3858, branch: 'agent-previous-page-context-hydration' }]),
    }
    const ctx = fakeRun({ facts: { 'git-branches': { copies: { folder, branch: 'agent-session', made: [{ name: 'vike', from: '/repos/vike' }] } }, github: { account: 'brillout-agent' } } })
    await readBackAfterStart(deps, ctx)
    assert.deepEqual(ctx.facts.github?.copyPrs, [
      { repo: 'vike', ...PR_3857, branch: 'agent-session' },
      { repo: 'vike', ...PR_3858, branch: 'agent-previous-page-context-hydration' },
    ])
    const [[dir, query]] = asked as [[string, { branches: string[]; since: string; author: string }]]
    assert.equal(dir, vike)
    assert.deepEqual([query.branches.sort(), query.author], [['agent-previous-page-context-hydration', 'agent-session'], 'brillout-agent'], "every branch of the copy, its worktree's among them, by the run's account")

    // A request recorded before stays, though no branch has it now; the next turn's read adds to it.
    const next = fakeRun({ id: ctx.id, facts: { 'git-branches': { copies: { folder, branch: 'agent-session', made: [{ name: 'vike', from: '/repos/vike' }] } }, github: { copyPrs: [{ repo: 'vike', number: 3850, url: 'https://github.com/vikejs/vike/pull/3850' }] } } })
    await readBackAfterStart({ ...deps, requestsOpened: async () => [{ ...PR_3858, branch: 'agent-previous-page-context-hydration' }] }, next)
    assert.deepEqual(next.facts.github?.copyPrs?.map(pr => pr.number), [3850, 3857, 3858])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("a run called on a contributor's pull request from a fork, which pushed its work there by the fork's address, has that request when its head holds the branch's last commit (#2982)", async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const vike = await mkdtemp(join(tmpdir(), 'called-on-request-'))
  try {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: vike, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('remote', 'add', 'origin', 'https://github.com/vikejs/vike.git')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    const start = git('rev-parse', 'HEAD')
    // The run's branch, put on the request's head (`git fetch origin pull/3893/head && git reset --hard FETCH_HEAD`), and the merge of main it pushed there.
    git('checkout', '-q', '-b', 'agent-pr-3893-merge-main')
    git('commit', '-q', '--allow-empty', '-m', 'theirs')
    const theirs = git('rev-parse', 'HEAD')
    git('commit', '-q', '--allow-empty', '-m', 'merge main')
    const pushed = git('rev-parse', 'HEAD')
    const PR_3893 = { number: 3893, url: 'https://github.com/vikejs/vike/pull/3893' }
    const project: ProjectRef = { id: 'vike', name: 'vike', dir: vike }
    const read = async (head: string, { calledOn = `${PR_3893.url}#issuecomment-1`, branch = 'agent-pr-3893-merge-main' } = {}) => {
      const asked: number[] = []
      const ctx = fakeRun({ project, options: { github: { calledOn } }, facts: { 'git-branches': { branch, baseCommit: start } } })
      await stepOf('read the pull request back', { requestOfBranch: async () => undefined, requestNumbered: async (_dir, number) => (asked.push(number), number === 3893 ? { ...PR_3893, head } : undefined) }).run(ctx)
      return { pr: ctx.facts.github?.pr, asked }
    }
    assert.deepEqual(await read(pushed), { pr: PR_3893, asked: [3893] })
    assert.equal((await read('0'.repeat(40))).pr, undefined, 'nor once its head is a commit this machine does not have')
    assert.equal((await read(theirs)).pr, undefined, 'the commit made on top, never pushed, still waits on the person')
    git('branch', '-q', 'agent-never-moved', start)
    assert.equal((await read(pushed, { branch: 'agent-never-moved' })).pr, undefined, 'a branch with no commit past where it was made holds none of the run\'s work')
    assert.deepEqual(await read(pushed, { calledOn: 'https://github.com/vikejs/vike/issues/3890#issuecomment-1' }), { pr: undefined, asked: [] }, 'called on an issue')
    assert.deepEqual(await read(pushed, { calledOn: 'https://github.com/vikejs/vike-react/pull/3893' }), { pr: undefined, asked: [] }, "called on another repository's request")
  } finally {
    await rm(vike, { recursive: true, force: true })
  }
})

test("a copy on a contributor's pull request checked out with `gh pr checkout` and renamed has that request, by the name GitHub knows it by, when its head is one of the branch's commits (#2807)", async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtemp, mkdir, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const folder = await mkdtemp(join(tmpdir(), 'copy-prs-carried-'))
  try {
    const vike = join(folder, 'vike')
    await mkdir(vike)
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: vike, encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    const start = git('rev-parse', 'HEAD')
    git('config', 'openagent.start', start)
    // What `gh pr checkout 3893` leaves: a branch that pushes to the contributor's at their fork, by its address.
    git('checkout', '-q', '-b', 'fix-hydration')
    git('commit', '-q', '--allow-empty', '-m', 'theirs')
    const theirs = git('rev-parse', 'HEAD')
    git('config', 'branch.fix-hydration.remote', 'https://github.com/someone/vike.git')
    git('config', 'branch.fix-hydration.merge', 'refs/heads/fix-hydration')
    git('commit', '-q', '--allow-empty', '-m', 'merge main')
    git('branch', '-m', 'agent-pr-3893-merge-main')
    const PR_3893 = { number: 3893, url: 'https://github.com/vikejs/vike/pull/3893' }
    const copies = { 'git-branches': { copies: { folder, branch: 'agent-session', made: [{ name: 'vike', from: '/repos/vike' }] } } }
    const read = async (head: string) => {
      const ctx = fakeRun({ facts: { ...copies } })
      await stepOf('read the pull request back', { requestOfBranch: async (dir, branch) => (dir === vike && branch === 'fix-hydration' ? { ...PR_3893, head } : undefined) }).run(ctx)
      return ctx.facts.github?.copyPrs
    }
    assert.deepEqual(await read(theirs), [{ repo: 'vike', ...PR_3893, branch: 'fix-hydration' }])
    assert.equal(await read('0'.repeat(40)), undefined, 'a request of that name whose head the branch does not hold is not its')
    assert.equal(await read(start), undefined, 'nor one whose head is in the commit the copy was made at')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("a copy the agent brought into its session while it went on (Auto's `add`) has its request read too, though the run's facts name no copies", async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtemp, mkdir, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const config = await mkdtemp(join(tmpdir(), 'copy-prs-added-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = config
  try {
    const ctx = fakeRun({ facts: {} })
    const copy = join(config, 'openagent-sessions', ctx.id, 'test-project')
    await mkdir(copy, { recursive: true })
    execFileSync('git', ['init', '-q', '-b', 'agent-readme'], { cwd: copy })
    // What `add` writes on a copy it makes: the folder it was copied from.
    execFileSync('git', ['config', 'openagent.from', '/repos/test-project'], { cwd: copy })
    await stepOf('read the pull request back', { requestOfBranch: async (dir, branch) => (dir === copy && branch === 'agent-readme' ? PR_13 : undefined) }).run(ctx)
    assert.deepEqual(ctx.facts.github?.copyPrs, [{ repo: 'test-project', ...PR_13, branch: 'agent-readme' }])
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    await rm(config, { recursive: true, force: true })
  }
})

test('on a machine shared by a team, a run works as its person’s account or a shared one, never another’s, and its commits are the account’s, not its person’s', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-team-step-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = dir
  try {
    for (const login of ['dani-bot', 'suleiman-bot']) {
      mkdirSync(join(dir, 'openagent-github', login), { recursive: true })
      writeFileSync(join(dir, 'openagent-github', login, 'hosts.yml'), '')
    }
    writeFileSync(join(dir, 'openagent-github.json'), JSON.stringify({ runs: {}, team: { owners: { 'dani-bot': 'nitedani', 'suleiman-bot': 'suleimansh' }, shared: [] } }))
    const step = accountStep([SHOP.dir], { 'dani-bot': 'dani-token', 'suleiman-bot': 'suleiman-token' }, 'dani-bot')
    const caller = { login: 'suleimansh', id: 7, name: 'Suleiman', owner: false, owners: ['nitedani'] }
    const run = fakeRun({ project: SHOP, options: { caller } })
    await step.run(run)
    assert.deepEqual(run.env, { GH_TOKEN: 'suleiman-token' })
    assert.deepEqual(run.facts.github, { account: 'suleiman-bot' })
    await assert.rejects(async () => step.run(fakeRun({ project: SHOP, options: { caller, github: { account: 'dani-bot' } } })), /@dani-bot is not your GitHub account here/)
    const stranger = { login: 'jo-dev', owner: false, owners: ['nitedani'] }
    await assert.rejects(async () => step.run(fakeRun({ project: SHOP, options: { caller: stranger } })), /You have no GitHub account on this computer: add yours in Settings › Accounts, or ask @nitedani to share one/)
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    rmSync(dir, { recursive: true, force: true })
  }
})

test("on a machine shared by a team, a run started for a call on GitHub works as the account the call named, another teammate's too (Rom's `@suleimansh-agent`); a pick in the dashboard stays its person's; a guest's goes on as the machine's", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-team-called-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = dir
  try {
    for (const login of ['brillout-agent', 'suleimansh-agent']) {
      mkdirSync(join(dir, 'openagent-github', login), { recursive: true })
      writeFileSync(join(dir, 'openagent-github', login, 'hosts.yml'), '')
    }
    // As on experiment: nothing shared with the team.
    writeFileSync(join(dir, 'openagent-github.json'), JSON.stringify({ runs: { 'github.com': 'suleimansh-agent' }, team: { owners: { 'brillout-agent': 'brillout', 'suleimansh-agent': 'suleimansh' }, shared: [] } }))
    const step = accountStep([SHOP.dir], { 'brillout-agent': 'brillout-token', 'suleimansh-agent': 'suleimansh-token' }, 'suleimansh-agent')
    const rom = { login: 'brillout', name: 'Rom', owner: false, owners: ['suleimansh'] }
    const called = fakeRun({ project: SHOP, options: { caller: rom, github: { account: 'Suleimansh-Agent', calledOn: 'https://github.com/o/r/issues/2671' } } })
    await step.run(called)
    assert.deepEqual([called.env, called.facts.github], [{ GH_TOKEN: 'suleimansh-token' }, { account: 'suleimansh-agent' }])
    // The same account picked in the dashboard, for no call: not Rom's, and nobody shared it.
    await assert.rejects(async () => step.run(fakeRun({ project: SHOP, options: { caller: rom, github: { account: 'suleimansh-agent' } } })), /@suleimansh-agent is not your GitHub account here/)
    // An account the call named that this computer no longer has: refused, not another one worked as.
    await assert.rejects(async () => step.run(fakeRun({ project: SHOP, options: { caller: rom, github: { account: 'gone-agent', calledOn: 'https://github.com/o/r/issues/2671' } } })), /@gone-agent on GitHub, the account its call named, and this computer no longer has it/)
    // A guest's run that named none: the project's agent, the account runs use, as a run of the machine's.
    const guest = fakeRun({ project: SHOP, options: { caller: { login: 'passer-by', owner: false, owners: ['suleimansh'], guest: true }, github: { calledOn: 'https://github.com/o/r/issues/7' } } })
    await step.run(guest)
    assert.deepEqual(guest.facts.github, { account: 'suleimansh-agent' })
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a run told to publish whose account cannot write to the project has its checkout's pushes go to the account's fork, and its agent is told; one not told to publish makes no fork", async () => {
  const asked: string[] = []
  const step = stepOf("push to the account's fork where it cannot write to the project, from its checkout and its copies of repos", { onGithub: async () => true, pushTarget: async cwd => (asked.push(cwd), { ok: true, fork: 'brillout-agent/vike' }) })
  const quiet = fakeRun({ project: SHOP, workspace: '/projects/shop/.branches/agent-x' })
  await step.run(quiet)
  assert.deepEqual(asked, [], 'no publish level: no fork')
  const publishing = fakeRun({ project: SHOP, workspace: '/projects/shop/.branches/agent-x', options: { publish: 'pr' } })
  await step.run(publishing)
  assert.deepEqual(asked, ['/projects/shop/.branches/agent-x'])
  assert.match(publishing.context.map(part => part.text).join('\n'), /your pushes go to its fork brillout-agent\/vike, and your pull request goes from there into the project/)
})

test("a session's copies of repos on GitHub push to the account's fork too: the ones made as it starts now, and one its agent brings in later as it is copied in, with `github fork` (#2505)", async () => {
  const asked: string[] = []
  const step = stepOf(STEP, { onGithub: async dir => !dir.endsWith('/notes'), pushTarget: async cwd => (asked.push(cwd), { ok: true, fork: 'brillout-agent/vike' }) })
  const facts: RunFacts = { 'git-branches': { copies: { folder: '/home/a/.openagent-sessions/s1', branch: 'agent-s1', made: [{ name: 'vike', from: '/projects/vike' }, { name: 'notes', from: '/projects/notes' }] } } }
  const session = fakeRun({ workspace: '/home/a/.openagent-sessions/s1', options: { publish: 'pr' }, facts })
  await step.run(session)
  assert.deepEqual(asked, ['/home/a/.openagent-sessions/s1/vike'], 'a copy of a repository on GitHub alone; the session folder itself is no checkout')
  assert.match(session.context.map(part => part.text).join('\n'), /Your GitHub account cannot write to vike, your copy of a repo: your pushes from it go to its fork brillout-agent\/vike/)
  const [ready] = JSON.parse(session.env[COPY_READY_ENV] ?? '[]') as string[][]
  assert.deepEqual(ready?.slice(-1), ['fork'])
  assert.match(ready?.[1] ?? '', /\/github\/bin\/github$/, "this package's own command, run as `branches add` copies a project in")
  const quiet = fakeRun({ workspace: '/home/a/.openagent-sessions/s2', facts })
  await step.run(quiet)
  assert.equal(quiet.env[COPY_READY_ENV], undefined, 'not told to publish: no fork, and none made for a copy brought in later')
})

test("a run whose fork GitHub would not bring up to the project for want of the workflow scope has its agent told why its push will be refused, and the two ways out", async () => {
  const behind = 'gh: Upstream commits contain workflow changes, which require the `workflow` scope or `workflows` permission to merge. (HTTP 422)'
  const step = stepOf("push to the account's fork where it cannot write to the project, from its checkout and its copies of repos", { onGithub: async () => true, pushTarget: async () => ({ ok: true, fork: 'brillout-agent/vike', behind }) })
  const run = fakeRun({ project: SHOP, workspace: '/projects/shop/.branches/agent-x', options: { publish: 'pr' } })
  run.env['GH_CONFIG_DIR'] = '/home/a/.openagent-github/brillout-agent'
  await step.run(run)
  const told = run.context.map(part => part.text).join('\n')
  assert.match(told, /Your push to it will be refused: GitHub refused it: the fork brillout-agent\/vike is behind the project, which changed files under \.github\/workflows since/)
  assert.match(told, /GH_CONFIG_DIR=\/home\/a\/\.openagent-github\/brillout-agent gh auth refresh -h github\.com -s workflow --insecure-storage, or press Sync fork on https:\/\/github\.com\/brillout-agent\/vike/)
  const other = fakeRun({ project: SHOP, workspace: '/projects/shop/.branches/agent-x', options: { publish: 'pr' } })
  await stepOf("push to the account's fork where it cannot write to the project, from its checkout and its copies of repos", { onGithub: async () => true, pushTarget: async () => ({ ok: true, fork: 'brillout-agent/vike', behind: 'gh: There are merge conflicts (HTTP 409)' }) }).run(other)
  assert.match(other.context.map(part => part.text).join('\n'), /The fork could not be brought up to the project: gh: There are merge conflicts \(HTTP 409\)\./)
})

test("the requests the agent noted as it opened them from a clone outside its session go on its record when its turn ends, though the clone is gone: another repository's with its copies', by its name, the project's own with its earlier ones (#2664)", async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = await mkdtemp(join(tmpdir(), 'noted-prs-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = join(dir, 'config')
  try {
    const project = join(dir, 'vike')
    await mkdir(project)
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: project })
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/vikejs/vike.git'], { cwd: project })
    const workspace = join(dir, 'checkout')
    await mkdir(join(workspace, '.openagent'), { recursive: true })
    const PR_3872 = { number: 3872, url: 'https://github.com/vikejs/vike/pull/3872' }
    const noted = [
      { repo: 'vike-react', number: 263, url: 'https://github.com/vikejs/vike-react/pull/263', branch: 'assets' },
      { repo: 'vike-vue', number: 250, url: 'https://github.com/vikejs/vike-vue/pull/250', branch: 'assets' },
      { repo: 'vike', number: 3873, url: 'https://github.com/vikejs/vike/pull/3873', branch: 'bump' },
      { repo: 'vike', ...PR_3872, branch: 'agent-assets' },
      { repo: 'vike-react', number: 264, url: 'https://github.com/vikejs/vike-react/pull/264', branch: 'bump' },
    ]
    await writeFile(join(workspace, '.openagent', 'r9.github-opened.jsonl'), noted.map(pr => JSON.stringify(pr) + '\n').join('') + 'not json\n')
    const ctx = fakeRun({ id: 'r9', project: { id: 'vike', name: 'vike', dir: project }, workspace, facts: { 'git-branches': { branch: 'agent-assets' } } })
    await stepOf('read the pull request back', { requestOfBranch: async (at, branch) => (at === project && branch === 'agent-assets' ? PR_3872 : undefined) }).run(ctx)
    assert.deepEqual(ctx.facts.github, {
      pr: PR_3872,
      earlierPrs: [{ number: 3873, url: 'https://github.com/vikejs/vike/pull/3873' }],
      copyPrs: [noted[0], noted[4], noted[1]],
    })

    // The next turn's read keeps them, each once.
    await stepOf('read the pull request back', { requestOfBranch: async (at, branch) => (at === project && branch === 'agent-assets' ? PR_3872 : undefined) }).run(ctx)
    assert.deepEqual(ctx.facts.github?.earlierPrs?.map(pr => pr.number), [3873])
    assert.deepEqual(ctx.facts.github?.copyPrs?.map(pr => pr.number), [263, 264, 250])

    // A session with no project: every one is another repository's.
    const alone = fakeRun({ id: 'r9', workspace, facts: {} })
    await stepOf('read the pull request back').run(alone)
    assert.deepEqual(alone.facts.github?.copyPrs?.map(pr => `${pr.repo}#${pr.number}`), ['vike-react#263', 'vike-react#264', 'vike-vue#250', 'vike#3872', 'vike#3873'])
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    await rm(dir, { recursive: true, force: true })
  }
})

test("a request seen merged since the app started is told to the plugins at once, GitHub's auto-merge's too, as Merge PR tells them; one merged before is not, by this listener (#2810)", async () => {
  let listener: ((dir: string, request: GitHostRequest) => void) | undefined
  const closed: [string, number][] = []
  const lifecycle = githubModule({
    merges: told => {
      listener = told
      return () => void (listener = undefined)
    },
    tellMerged: async (dir, number) => void closed.push([dir, number]),
    now: () => Date.parse('2026-12-14T17:40:00Z'),
  }).hooks['app.lifecycle']!
  const merged = (number: number, mergedAt?: string): GitHostRequest => ({ number, url: `https://github.com/o/r/pull/${number}`, state: 'merged', title: 'T', draft: false, branch: 'agent-x', head: 'abc', createdAt: '2026-12-14T17:00:00Z', ...(mergedAt !== undefined ? { mergedAt } : {}) })
  assert.equal(listener, undefined, 'nothing listens before the app started')
  await lifecycle.started!(fakeApp())
  // #2811 armed to merge on green, merged by GitHub at 17:44:58, seen by the session's page.
  listener!('/projects/openagent/.branches/agent-x', merged(2811, '2026-12-14T17:44:58Z'))
  listener!(SHOP.dir, merged(2700, '2026-12-01T09:00:00Z'))
  listener!(SHOP.dir, merged(2701))
  assert.deepEqual(closed, [['/projects/openagent/.branches/agent-x', 2811]])
  await lifecycle.stopping!()
  assert.equal(listener, undefined, 'stopped with the app')
})

test('the pull requests merged while the app was off are told as it starts, from the time it kept as it stopped; the first start tells none', async () => {
  const store = chainStore([memoryStore()])
  const closed: [string, number][] = []
  const asked: [string, string][] = []
  let clock = Date.parse('2026-12-24T10:00:00Z')
  const module = (merged: { number: number; mergedAt?: string }[] | Error) =>
    githubModule({
      merges: () => () => {},
      onGithub: async dir => dir === SHOP.dir,
      mergedSince: async (dir, since) => {
        asked.push([dir, since])
        if (merged instanceof Error) throw merged
        return merged
      },
      tellMerged: async (dir, number) => void closed.push([dir, number]),
      now: () => clock,
    }).hooks['app.lifecycle']!
  const app = fakeApp({ store, projects: async () => [SHOP, { id: 'elsewhere', name: 'elsewhere', dir: '/work/elsewhere' }] })
  const until = async () => JSON.parse((await store.read(COMPUTER, MERGES_WATCHED)) ?? '{}').until as string | undefined
  const settled = () => new Promise(resolve => setTimeout(resolve, 10))

  // The first start: nothing was watched before it, so nothing is told, and it watches from now on.
  const first = module([{ number: 1, mergedAt: '2026-12-20T00:00:00Z' }])
  await first.started!(app)
  await settled()
  assert.deepEqual([closed, asked, await until()], [[], [], '2026-12-24T10:00:00.000Z'])
  clock = Date.parse('2026-12-24T11:00:00Z')
  await first.stopping!()
  assert.equal(await until(), '2026-12-24T11:00:00.000Z', 'kept as it stopped')

  // Off for a night: #7 merged meanwhile; #8 merged after it started again, which the listener tells.
  clock = Date.parse('2026-12-25T08:00:00Z')
  const second = module([{ number: 8, mergedAt: '2026-12-25T08:00:05Z' }, { number: 7, mergedAt: '2026-12-25T02:00:00Z' }])
  await second.started!(app)
  await settled()
  assert.deepEqual(asked, [[SHOP.dir, '2026-12-24T11:00:00.000Z']], 'asked of the projects on GitHub, since it stopped')
  assert.deepEqual(closed, [[SHOP.dir, 7]])
  assert.equal(await until(), '2026-12-25T08:00:00.000Z')
  await second.stopping!()

  // GitHub cannot answer: the time stays, even as the app stops, so the next start tells them.
  const kept = await until()
  clock = Date.parse('2026-12-26T08:00:00Z')
  const third = module(new Error('gh: HTTP 502'))
  await third.started!(app)
  await settled()
  await third.stopping!()
  assert.equal(await until(), kept)
})
