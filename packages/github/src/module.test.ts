import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PROFILES, type GithubFacts, type ProjectRef, type PullRequest } from '@openagt/hooks'
import { memorySettings } from '@openagt/hooks/testing'
import { homedir, tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { COPY_READY_ENV } from '@openagt/git-branches'
import { githubModule } from './module.js'
import { pushToFork, readRequest, workAsAccount, type GithubRunDeps, type PushesFrom, type RequestsOf, type WorkingAs, type WorksAs } from './in-run.js'

// GitHub's part of a run (`in-run.ts`): the account it works as, and the pull request its branch has, read
// back; and github as a module.

const SHOP: ProjectRef = { id: 'shop', name: 'shop', dir: '/projects/shop' }
const PR_12: PullRequest = { number: 12, url: 'https://github.com/me/shop/pull/12' }
const PR_13: PullRequest = { number: 13, url: 'https://github.com/me/shop/pull/13' }

/** When a run's agent started. */
const STARTED = '2026-11-27T10:00:00.000Z'

/** A run's github facts once its request was read back, whatever `now` says its branch has, from the ones it had; `null` for a run with no project. */
function after(run: Pick<RequestsOf, 'work' | 'known'>, now: () => PullRequest | undefined, project: ProjectRef | null = SHOP, asked: string[] = []): Promise<GithubFacts | undefined> {
  return readRequest({ id: 'run-1', ...(project ? { project } : {}), ...run }, undefined, { requestOfBranch: async (dir, branch) => (asked.push(`${dir} ${branch}`), now()) })
}

test("a run in a project on GitHub gets the module's skill, with its command, and so does a session with no project, which works on GitHub in its copies; a project elsewhere does not", async () => {
  const skills = githubModule({ onGithub: async dir => dir === SHOP.dir }).skills.runSkills!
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

test("its skill has an agent put a pull request's references at the top of its body, the Closes lines first (#3269)", () => {
  // #3227's `Closes #3225` was its last line, and the maintainer reading it missed it.
  const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /Put the body's references at its top, before anything else you write in it, .*: first its `Closes` lines/)
})

/** Work as a run's account, with the repositories that are on GitHub and the accounts OpenAgent has; what it was asked goes in `asked`. */
function accountOf(onGithub: string[], accounts: Record<string, string>, runs: string | undefined, asked: string[] = []) {
  const deps: GithubRunDeps = {
    onGithub: async dir => onGithub.includes(dir),
    workAs: async (dir, user, commitsIn) => {
      asked.push(`${dir} ${user ?? '(the account runs use)'}, commits in ${commitsIn.project !== undefined ? commitsIn.project : `session ${commitsIn.session}`}`)
      const login = user ?? runs
      if (login === undefined || accounts[login] === undefined) throw new Error(`OpenAgent has no GitHub account${user !== undefined ? ` ${user}` : ''}`)
      return { login, env: { GH_TOKEN: accounts[login] } }
    },
  }
  return (run: Partial<WorksAs>): Promise<WorkingAs | undefined> => workAsAccount({ id: 'run-1', settings: memorySettings(), ...run }, deps)
}

test("a run on GitHub works as the account picked for it, else the one runs use", async () => {
  const asked: string[] = []
  const workAs = accountOf([SHOP.dir], { octo: 'octo-token', 'octo-agent': 'agent-token' }, 'octo', asked)
  assert.deepEqual(await workAs({ project: SHOP, options: { account: 'octo-agent' } }), { login: 'octo-agent', env: { GH_TOKEN: 'agent-token' } })
  assert.deepEqual(await workAs({ project: SHOP }), { login: 'octo', env: { GH_TOKEN: 'octo-token' } })
  assert.deepEqual(asked, ['/projects/shop octo-agent, commits in /projects/shop', '/projects/shop (the account runs use), commits in /projects/shop'])
})

test("with no account picked for it, a run works as the Default profile's; one that cannot be used here gives way to the account runs use, where one picked for it is refused", async () => {
  const workAs = accountOf([SHOP.dir], { octo: 'octo-token', 'octo-agent': 'agent-token' }, 'octo')
  const settings = memorySettings()
  const onDefault = async (account: string) => {
    await settings.set(PROFILES, [{ id: 'default', name: 'Default', options: { github: { account } } }])
    return (await workAs({ project: SHOP, settings }))?.login
  }
  assert.equal(await onDefault('octo-agent'), 'octo-agent')
  assert.equal(await onDefault('gone'), 'octo')
  await assert.rejects(workAs({ project: SHOP, options: { account: 'gone' } }), /works as @gone on GitHub, and it cannot be used here/)
})

test('a session with no project works as its account too: the one picked, else the one runs use; a project that is not on GitHub works as no account', async () => {
  const asked: string[] = []
  const workAs = accountOf(['/repos/site'], { octo: 'octo-token', 'octo-agent': 'agent-token' }, 'octo', asked)
  assert.deepEqual(await workAs({}), { login: 'octo', env: { GH_TOKEN: 'octo-token' } })
  assert.deepEqual(await workAs({ options: { account: 'octo-agent' } }), { login: 'octo-agent', env: { GH_TOKEN: 'agent-token' } })
  assert.deepEqual(asked, [`${homedir()} (the account runs use), commits in session run-1`, `${homedir()} octo-agent, commits in session run-1`], 'its commits are in its own folder, where its repos are copied')
  assert.equal(await workAs({ project: { dir: '/projects/elsewhere' } }), undefined)
  assert.equal(asked.length, 2)
})

test('a session with no project, no account picked, and none OpenAgent has goes on as no account: it may need none', async () => {
  const workAs = accountOf([], {}, undefined)
  assert.equal(await workAs({}), undefined)
})

test("a run in the project's own folder with no account of OpenAgent's goes on as no account, since it publishes nothing; one picked that cannot be used is still refused", async () => {
  const run = { project: SHOP, inFolder: true }
  assert.equal(await accountOf([SHOP.dir], {}, undefined)(run), undefined)
  assert.equal((await accountOf([SHOP.dir], { octo: 'octo-token' }, 'octo')(run))?.login, 'octo', 'where there is one, what it opens when asked is opened as it')
  await assert.rejects(accountOf([SHOP.dir], {}, undefined)({ ...run, options: { account: 'someone' } }), /works as @someone on GitHub/)
})

test('a run that cannot work as its account on GitHub is refused, and says which: in a project, in a session with no project, and a project on no GitHub repository that picked one', async () => {
  const workAs = accountOf([SHOP.dir], { octo: 'octo-token' }, undefined)
  await assert.rejects(workAs({ project: SHOP }), /^Error: OpenAgent has no GitHub account$/)
  await assert.rejects(workAs({ project: SHOP, options: { account: 'someone' } }), /^Error: This session works as @someone on GitHub, and it cannot be used here: OpenAgent has no GitHub account someone$/)
  await assert.rejects(workAs({ options: { account: 'someone' } }), /^Error: This session works as @someone on GitHub, and it cannot be used here: OpenAgent has no GitHub account someone$/)
  await assert.rejects(workAs({ project: { dir: '/projects/elsewhere' }, options: { account: 'octo' } }), /This session works as @octo on GitHub, and it works in no repository on GitHub/)
})

test("the request of the branch the run's work is on; none asked for a run with no branch or no project", async () => {
  const asked: string[] = []
  const work = { branch: 'agent-fix-it' }
  assert.deepEqual(await after({ work }, () => PR_12, SHOP, asked), { pr: PR_12 })
  assert.deepEqual(asked, ['/projects/shop agent-fix-it'])
  assert.equal(await after({}, () => PR_12), undefined)
  assert.equal(await after({ work }, () => PR_12, null), undefined)
})

test('a run that opens another request keeps the one before among its earlier ones, once; work moved back takes its request back', async () => {
  const work = { branch: 'agent-fix-it' }
  assert.deepEqual(await after({ work, known: { pr: PR_12 } }, () => PR_13), { pr: PR_13, earlierPrs: [PR_12] })
  assert.deepEqual(await after({ work, known: { pr: PR_13, earlierPrs: [PR_12] } }, () => PR_13), { pr: PR_13, earlierPrs: [PR_12] }, 'the same request again: nothing new')
  assert.deepEqual(await after({ work, known: { pr: PR_13, earlierPrs: [PR_12] } }, () => PR_12), { pr: PR_12, earlierPrs: [PR_13] })
  assert.deepEqual(await after({ work, known: { pr: PR_12, earlierPrs: [PR_12] } }, () => PR_12), { pr: PR_12, earlierPrs: [] }, 'an emptied list is said too')
  assert.deepEqual(await after({ work, known: { pr: PR_12 } }, () => undefined), { pr: PR_12 }, 'nothing read: the request the run had stays')
  assert.deepEqual(await after({ work, known: { pr: PR_12 } }, () => { throw new Error('gh: not logged in') }), { pr: PR_12 }, 'GitHub could not say: the same')
})

test('a run sent one task after another keeps the request it opened on each branch it left, oldest first, as its account opened them since its agent started', async () => {
  const PR_14: PullRequest = { number: 14, url: 'https://github.com/me/shop/pull/14' }
  const asked: unknown[] = []
  const deps: GithubRunDeps = {
    requestOfBranch: async () => PR_14,
    branchesWorked: async (dir, since) => (asked.push(['branches', dir, since]), ['agent-first-task', 'agent-second-task', 'agent-third-task']),
    requestsOpened: async (dir, query) => (asked.push(['requests', dir, query]), [PR_12, PR_13]),
  }
  const run = { id: 'run-1', project: SHOP, workspace: '/projects/shop/.branches/agent-run-1', work: { branch: 'agent-third-task' } }
  assert.deepEqual(await readRequest({ ...run, known: { account: 'octo-agent' } }, STARTED, deps), { account: 'octo-agent', pr: PR_14, earlierPrs: [PR_12, PR_13] })
  assert.deepEqual(asked, [
    ['branches', '/projects/shop/.branches/agent-run-1', STARTED],
    ['requests', SHOP.dir, { branches: ['agent-first-task', 'agent-second-task'], since: STARTED, author: 'octo-agent' }],
  ])

  // A request already its own, or among its earlier ones, is said once.
  const twice: GithubRunDeps = { ...deps, requestsOpened: async () => [PR_12, PR_13, PR_14] }
  assert.deepEqual(await readRequest({ ...run, known: { pr: PR_14, earlierPrs: [PR_12] } }, STARTED, twice), { pr: PR_14, earlierPrs: [PR_12, PR_13] })

  // A run whose agent never started here, or that left no branch, asks for none.
  asked.length = 0
  assert.deepEqual([await readRequest(run, undefined, deps), asked], [{ pr: PR_14 }, []])
  const one: GithubRunDeps = { ...deps, branchesWorked: async () => ['agent-third-task'] }
  assert.deepEqual([await readRequest(run, STARTED, one), asked], [{ pr: PR_14 }, []])
})

test('git work outside a run reaches a repository on GitHub as the account runs use, and no repository elsewhere', async () => {
  const access = { env: { GH_TOKEN: 'token' } }
  const git = githubModule({ reach: async () => access })['git-branches'].accounts?.git
  assert.ok(git)
  assert.deepEqual(await git('https://github.com/me/shop.git'), access)
  assert.deepEqual(await git('git@github.com:me/shop.git'), access)
  assert.equal(await git('https://gitlab.com/me/shop.git'), undefined)
  assert.equal(await githubModule({ reach: async () => undefined })['git-branches'].accounts?.git?.('https://github.com/me/shop.git'), undefined)
})

test("outside a run, whether a run could work as an account is asked in a project on GitHub, and in a session with no project in the person's home folder; a project elsewhere is not github's", async () => {
  const asked: string[] = []
  const runAs = githubModule({
    onGithub: async dir => dir === SHOP.dir,
    runAs: async (dir, login) => (asked.push(`${dir} ${login ?? 'runs'}`), login === 'stranger' ? { ok: false, error: 'OpenAgent has no account stranger' } : { ok: true, login: login ?? 'octo-agent', env: { GH_TOKEN: 'token' } }),
  })['git-branches'].accounts?.runAs
  assert.ok(runAs)
  assert.deepEqual(await runAs(SHOP.dir), { ok: true, login: 'octo-agent', env: { GH_TOKEN: 'token' } })
  assert.deepEqual(await runAs(undefined, 'stranger'), { ok: false, error: 'OpenAgent has no account stranger' })
  assert.equal(await runAs('/projects/elsewhere', 'octo-agent'), undefined)
  assert.deepEqual(asked, [`${SHOP.dir} runs`, `${homedir()} stranger`])
})

test('the people behind commit emails are asked of GitHub for a project on GitHub alone', async () => {
  const people = githubModule({ onGithub: async dir => dir === SHOP.dir, people: async (_dir, emails) => emails.map(email => ({ email, login: 'rom' })) })['git-branches'].accounts?.people
  assert.ok(people)
  assert.deepEqual(await people(SHOP.dir, ['rom@y.dev']), [{ email: 'rom@y.dev', login: 'rom' }])
  assert.equal(await people('/projects/elsewhere', ['rom@y.dev']), undefined)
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
    const work = { branch: 'agent-fix-it', copies: { folder, branch: 'agent-fix-it', made: [{ name: 'site', from: '/repos/site' }, { name: 'api', from: '/repos/api' }] } }
    const read = await readRequest({ id: 'run-1', project: SHOP, work, known: { copyPrs: [{ repo: 'api', number: 3, url: 'u3' }] } }, undefined, { requestOfBranch: async (dir, branch) => (asked.push(`${dir.slice(folder.length)} ${branch}`), dir.endsWith('site') ? PR_13 : dir === SHOP.dir ? PR_12 : undefined) })
    assert.deepEqual(read, { pr: PR_12, copyPrs: [{ repo: 'api', number: 3, url: 'u3' }, { repo: 'site', ...PR_13, branch: 'agent-site' }] })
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
    const deps: GithubRunDeps = {
      requestOfBranch: async (dir, branch) => (dir === vike && branch === 'agent-session' ? PR_3857 : undefined),
      requestsOpened: async (dir, query) => (asked.push([dir, query]), [{ ...PR_3857, branch: 'agent-session' }, { ...PR_3858, branch: 'agent-previous-page-context-hydration' }]),
    }
    const run = { id: 'run-1', work: { copies: { folder, branch: 'agent-session', made: [{ name: 'vike', from: '/repos/vike' }] } } }
    assert.deepEqual((await readRequest({ ...run, known: { account: 'brillout-agent' } }, STARTED, deps))?.copyPrs, [
      { repo: 'vike', ...PR_3857, branch: 'agent-session' },
      { repo: 'vike', ...PR_3858, branch: 'agent-previous-page-context-hydration' },
    ])
    const [[dir, query]] = asked as [[string, { branches: string[]; since: string; author: string }]]
    assert.equal(dir, vike)
    assert.deepEqual([query.branches.sort(), query.author], [['agent-previous-page-context-hydration', 'agent-session'], 'brillout-agent'], "every branch of the copy, its worktree's among them, by the run's account")

    // A request recorded before stays, though no branch has it now; the next turn's read adds to it.
    const known: GithubFacts = { copyPrs: [{ repo: 'vike', number: 3850, url: 'https://github.com/vikejs/vike/pull/3850' }] }
    const next = await readRequest({ ...run, known }, STARTED, { ...deps, requestsOpened: async () => [{ ...PR_3858, branch: 'agent-previous-page-context-hydration' }] })
    assert.deepEqual(next?.copyPrs?.map(pr => pr.number), [3850, 3857, 3858])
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
      const github = await readRequest({ id: 'run-1', project, calledOn, work: { branch, baseCommit: start } }, undefined, { requestOfBranch: async () => undefined, requestNumbered: async (_dir, number) => (asked.push(number), number === 3893 ? { ...PR_3893, head } : undefined) })
      return { pr: github?.pr, asked }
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
    const work = { copies: { folder, branch: 'agent-session', made: [{ name: 'vike', from: '/repos/vike' }] } }
    const read = async (head: string) => {
      const github = await readRequest({ id: 'run-1', work }, undefined, { requestOfBranch: async (dir, branch) => (dir === vike && branch === 'fix-hydration' ? { ...PR_3893, head } : undefined) })
      return github?.copyPrs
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
    const copy = join(config, 'openagent-sessions', 'run-1', 'test-project')
    await mkdir(copy, { recursive: true })
    execFileSync('git', ['init', '-q', '-b', 'agent-readme'], { cwd: copy })
    // What `add` writes on a copy it makes: the folder it was copied from.
    execFileSync('git', ['config', 'openagent.from', '/repos/test-project'], { cwd: copy })
    const read = await readRequest({ id: 'run-1' }, undefined, { requestOfBranch: async (dir, branch) => (dir === copy && branch === 'agent-readme' ? PR_13 : undefined) })
    assert.deepEqual(read?.copyPrs, [{ repo: 'test-project', ...PR_13, branch: 'agent-readme' }])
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
    const workAs = accountOf([SHOP.dir], { 'dani-bot': 'dani-token', 'suleiman-bot': 'suleiman-token' }, 'dani-bot')
    const caller = { login: 'suleimansh', id: 7, name: 'Suleiman', owner: false, owners: ['nitedani'] }
    assert.deepEqual(await workAs({ project: SHOP, caller }), { login: 'suleiman-bot', env: { GH_TOKEN: 'suleiman-token' } })
    await assert.rejects(workAs({ project: SHOP, caller, options: { account: 'dani-bot' } }), /@dani-bot is not your GitHub account here/)
    const stranger = { login: 'jo-dev', owner: false, owners: ['nitedani'] }
    await assert.rejects(workAs({ project: SHOP, caller: stranger }), /You have no GitHub account on this computer: add yours in Settings › Accounts, or ask @nitedani to share one/)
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
    const workAs = accountOf([SHOP.dir], { 'brillout-agent': 'brillout-token', 'suleimansh-agent': 'suleimansh-token' }, 'suleimansh-agent')
    const rom = { login: 'brillout', name: 'Rom', owner: false, owners: ['suleimansh'] }
    const calledOn = 'https://github.com/o/r/issues/2671'
    assert.deepEqual(await workAs({ project: SHOP, caller: rom, options: { account: 'Suleimansh-Agent', calledOn } }), { login: 'suleimansh-agent', env: { GH_TOKEN: 'suleimansh-token' } })
    // The same account picked in the dashboard, for no call: not Rom's, and nobody shared it.
    await assert.rejects(workAs({ project: SHOP, caller: rom, options: { account: 'suleimansh-agent' } }), /@suleimansh-agent is not your GitHub account here/)
    // An account the call named that this computer no longer has: refused, not another one worked as.
    await assert.rejects(workAs({ project: SHOP, caller: rom, options: { account: 'gone-agent', calledOn } }), /@gone-agent on GitHub, the account its call named, and this computer no longer has it/)
    // A guest's run that named none: the project's agent, the account runs use, as a run of the machine's.
    const guest = { login: 'passer-by', owner: false, owners: ['suleimansh'], guest: true as const }
    assert.equal((await workAs({ project: SHOP, caller: guest, options: { calledOn: 'https://github.com/o/r/issues/7' } }))?.login, 'suleimansh-agent')
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a run told to publish whose account cannot write to the project has its checkout's pushes go to the account's fork, and its agent is told; one not told to publish makes no fork", async () => {
  const asked: string[] = []
  const deps: GithubRunDeps = { onGithub: async () => true, pushTarget: async cwd => (asked.push(cwd), { ok: true, fork: 'brillout-agent/vike' }) }
  const run: PushesFrom = { project: SHOP, workspace: '/projects/shop/.branches/agent-x', env: {} }
  assert.deepEqual(await pushToFork(run, deps), { env: {}, tell: [] })
  assert.deepEqual(asked, [], 'no publish level: no fork')
  const { tell } = await pushToFork({ ...run, publish: 'pr' }, deps)
  assert.deepEqual(asked, ['/projects/shop/.branches/agent-x'])
  assert.match(tell.join('\n'), /your pushes go to its fork brillout-agent\/vike, and your pull request goes from there into the project/)
})

test("a session's copies of repos on GitHub push to the account's fork too: the ones made as it starts now, and one its agent brings in later as it is copied in, with `github fork` (#2505)", async () => {
  const asked: string[] = []
  const deps: GithubRunDeps = { onGithub: async dir => !dir.endsWith('/notes'), pushTarget: async cwd => (asked.push(cwd), { ok: true, fork: 'brillout-agent/vike' }) }
  const copies = { folder: '/home/a/.openagent-sessions/s1', branch: 'agent-s1', made: [{ name: 'vike', from: '/projects/vike' }, { name: 'notes', from: '/projects/notes' }] }
  const session: PushesFrom = { workspace: '/home/a/.openagent-sessions/s1', copies, env: {} }
  const { env, tell } = await pushToFork({ ...session, publish: 'pr' }, deps)
  assert.deepEqual(asked, ['/home/a/.openagent-sessions/s1/vike'], 'a copy of a repository on GitHub alone; the session folder itself is no checkout')
  assert.match(tell.join('\n'), /Your GitHub account cannot write to vike, your copy of a repo: your pushes from it go to its fork brillout-agent\/vike/)
  const [ready] = JSON.parse(env[COPY_READY_ENV] ?? '[]') as string[][]
  assert.deepEqual(ready?.slice(-1), ['fork'])
  assert.match(ready?.[1] ?? '', /\/github\/bin\/github$/, "this package's own command, run as `branches add` copies a project in")
  assert.deepEqual(await pushToFork(session, deps), { env: {}, tell: [] }, 'not told to publish: no fork, and none made for a copy brought in later')
})

test("a run whose fork GitHub would not bring up to the project for want of the workflow scope has its agent told why its push will be refused, and the two ways out", async () => {
  const behind = 'gh: Upstream commits contain workflow changes, which require the `workflow` scope or `workflows` permission to merge. (HTTP 422)'
  const deps: GithubRunDeps = { onGithub: async () => true, pushTarget: async () => ({ ok: true, fork: 'brillout-agent/vike', behind }) }
  const run: PushesFrom = { publish: 'pr', project: SHOP, workspace: '/projects/shop/.branches/agent-x', env: { GH_CONFIG_DIR: '/home/a/.openagent-github/brillout-agent' } }
  const told = (await pushToFork(run, deps)).tell.join('\n')
  assert.match(told, /Your push to it will be refused: GitHub refused it: the fork brillout-agent\/vike is behind the project, which changed files under \.github\/workflows since/)
  assert.match(told, /GH_CONFIG_DIR=\/home\/a\/\.openagent-github\/brillout-agent gh auth refresh -h github\.com -s workflow --insecure-storage, or press Sync fork on https:\/\/github\.com\/brillout-agent\/vike/)
  const other = await pushToFork(run, { onGithub: async () => true, pushTarget: async () => ({ ok: true, fork: 'brillout-agent/vike', behind: 'gh: There are merge conflicts (HTTP 409)' }) })
  assert.match(other.tell.join('\n'), /The fork could not be brought up to the project: gh: There are merge conflicts \(HTTP 409\)\./)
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
    const run = { id: 'r9', project: { dir: project }, workspace, work: { branch: 'agent-assets' } }
    const deps: GithubRunDeps = { requestOfBranch: async (at, branch) => (at === project && branch === 'agent-assets' ? PR_3872 : undefined) }
    const known = await readRequest(run, undefined, deps)
    assert.deepEqual(known, {
      pr: PR_3872,
      earlierPrs: [{ number: 3873, url: 'https://github.com/vikejs/vike/pull/3873' }],
      copyPrs: [noted[0], noted[4], noted[1]],
    })

    // The next turn's read keeps them, each once.
    assert.deepEqual(await readRequest({ ...run, known }, undefined, deps), known)

    // A session with no project: every one is another repository's.
    assert.deepEqual((await readRequest({ id: 'r9', workspace }, undefined))?.copyPrs?.map(pr => `${pr.repo}#${pr.number}`), ['vike-react#263', 'vike-react#264', 'vike-vue#250', 'vike#3872', 'vike#3873'])
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    await rm(dir, { recursive: true, force: true })
  }
})
