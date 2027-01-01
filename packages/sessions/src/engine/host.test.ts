import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { worktreePath } from '../folder/own-folder.js'
import type { GitPlugin, HostAccounts } from '@openagt/git/plugin'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { logCardFile, appendInbox, takeInbox, type InboxLine, type DriverReadiness, type CodingAgent } from '@openagt/agent-driver'
import { patchSession, readDiary } from '../record-store.js'
import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV } from './names.js'
import { sessionFolder } from '../folder/session-folders.js'
import { sessionsHome } from '@openagt/local-data'
import { PROFILES } from '../profiles-setting.js'
import { AUTOMATIC_ACCOUNT, type SessionOptions } from '../session-options.js'
import type { Plugins, ProjectRef } from '@openagt/plugins'
import type { SessionSummary } from '../session-summary.js'
import { NAME_SESSIONS } from '../name-sessions.js'
import { localHost, handWhileWorking, type LocalHostDeps } from './host.js'
import { inboxPath, liveDir } from './live-card.js'
import { waitingPath } from './session-lock.js'
import { markerCard, recordSession, writeMarker } from './records.js'
import { ACCOUNT_ENV, GIT_ACCOUNT_ENV, runArgs, type SpawnedResume, type SpawnedSession } from './runner.js'
import { NAME_FILE_ENV } from './title.js'
import { git, removeRepo, testRepo } from './test-repo.js'
import { NOW, testAgent } from './session-test-support.js'
import { fakePlugins } from '@openagt/plugins/testing'
import { publishedBase } from '@openagt/git'
import type { SessionPlugin } from '../plugin.js'
import { noFolder } from './session-test-support.js'

// This computer's host, with the sessions' processes stood in for: what each is spawned with, what a
// person says to a session reaching it or resuming it, a Stop's signal, the sessions it lists, and where a
// session's work is.

const NOTHING_WRONG: DriverReadiness = { problems: [], warnings: [] }
const HERE = 'this-box'

/** The modules: an account at `git.example.com`, where the projects are, and the coding agents a test gives. */
const pluginsWith = ({ agents = [], hosts = async () => [{ host: 'git.example.com', logins: ['shop-agent'] }] }: { agents?: readonly CodingAgent[]; hosts?: () => Promise<HostAccounts[]> } = {}): Plugins =>
  fakePlugins<SessionPlugin & GitPlugin>({ sessions: { agents, folder: noFolder }, git: { accounts: { hosts } } })

function host(deps: Partial<LocalHostDeps> = {}): { host: ReturnType<typeof localHost>; sessions: SpawnedSession[]; resumes: SpawnedResume[] } {
  const sessions: SpawnedSession[] = []
  const resumes: SpawnedResume[] = []
  return {
    sessions,
    resumes,
    host: localHost({
      plugins: pluginsWith(),
      spawnSession: async (_repo, session) => void sessions.push(session),
      spawnResume: async (_repo, session) => void resumes.push(session),
      ready: async () => NOTHING_WRONG,
      loginFor: async () => undefined,
      hasOrigin: async () => true,
      host: HERE,
      startingMs: 0,
      naming: { names: () => false, name: async () => undefined, prepare: async () => {} },
      ...deps,
    }),
  }
}

const projectAt = (dir: string): ProjectRef => ({ id: 'shop', name: 'shop', dir, remote: 'git.example.com/me/shop' })

/** A session's live card in its checkout, as its process keeps it while it works. */
async function liveCard(repo: string, id: string, status: string, caller: Record<string, unknown>): Promise<void> {
  const dir = liveDir(worktreePath(repo, id))
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, logCardFile(id)), JSON.stringify({ id, startedAt: NOW.toISOString(), status, intent: 'fix it', caller }))
}

test("a start is this computer's: the session's process is spawned with what it was asked, on its command line and in its environment, and answers its id", async () => {
  const repo = await testRepo()
  try {
    const { host: here, sessions } = host()
    const project = projectAt(repo)
    const { id } = await here.start({
      project,
      prompt: 'fix the login',
      options: {
        'agent-driver': { driver: 'codex', model: 'gpt-5', effort: 'high' },
        profiles: { profile: 'reviewer' },
        publish: 'pr',
        'git-branches': { base: 'origin/develop' },
        github: { prBase: 'develop', account: 'octo-bot' },
        skills: { project: 'none', installed: { style: true, notes: false } },
        plugins: { without: ['ask', 'tickets'] },
      },
      title: false,
    })
    const [session] = sessions
    assert.equal(session?.id, id)
    assert.deepEqual(runArgs(session!).slice(0, 2), ['run', 'fix the login'])
    assert.deepEqual(
      { driver: session?.driver, model: session?.model, effort: session?.effort, publish: session?.publish, base: session?.base, prBase: session?.prBase, mark: session?.mark },
      { driver: 'codex', model: 'gpt-5', effort: 'high', publish: 'pr', base: 'origin/develop', prBase: 'develop', mark: true },
    )
    assert.deepEqual(session?.env, {
      [GIT_ACCOUNT_ENV]: 'octo-bot',
      [PROFILE_ENV]: 'reviewer',
      [PLUGINS_WITHOUT_ENV]: 'ask,tickets',
      [PROJECT_SKILLS_ENV]: 'none',
      [INSTALLED_SKILLS_ENV]: 'style:on,notes:off',
      OPENAGENT_NAME_SESSION: '0',
    })
    // None of them, over a profile that leaves some out: the variable is set, to nothing.
    await here.start({ project, prompt: 'fix the logout', options: { plugins: { without: [] } }, title: false })
    assert.equal(sessions[1]?.env?.[PLUGINS_WITHOUT_ENV], '')
  } finally {
    await removeRepo(repo)
  }
})

test("a start hands the session the name its starter is asking for, in a file the session's process waits on", async () => {
  const repo = await testRepo()
  try {
    const { host: here, sessions } = host()
    let name!: (title: string | undefined) => void
    await here.start({ project: projectAt(repo), prompt: 'fix the login', options: {}, title: new Promise(resolve => (name = resolve)) })
    const file = sessions[0]?.env?.[NAME_FILE_ENV]
    assert.ok(file, 'the session is told where its name comes')
    name('Login fix')
    for (let tries = 0; ; tries++) {
      const raw = await readFile(file, 'utf8').catch(() => undefined)
      if (raw !== undefined) {
        assert.deepEqual(JSON.parse(raw), { title: 'Login fix' })
        break
      }
      assert.ok(tries < 100, 'the name is handed over')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  } finally {
    await removeRepo(repo)
  }
})

test("a session whose Start brings its name goes by it from the start, and no naming session is asked", async () => {
  const repo = await testRepo()
  try {
    const asked: string[] = []
    const naming = { names: () => true, name: async (_dir: string, prompt: string) => (asked.push(prompt), 'Ticket work'), prepare: async () => {} }
    const { host: here } = host({ naming })
    const project = projectAt(repo)
    const { id } = await here.start({ project, prompt: 'Work on tickets/2026-12-09_session-leftovers-shown.md. Do not start any other ticket.', options: {}, title: Promise.resolve('Sessions leave processes and files behind') })
    await liveCard(repo, id, 'running', { pid: process.pid, host: HERE })
    assert.equal((await here.list(project)).find(session => session.id === id)?.title, 'Sessions leave processes and files behind')
    assert.deepEqual(asked, [])
  } finally {
    await removeRepo(repo)
  }
})

test('a session whose options name no coding agent is on its profile\'s, Default\'s where they name no profile, with that agent\'s model, effort, context and account', async () => {
  const repo = await testRepo()
  try {
    const plugins = pluginsWith()
    const { settings } = plugins
    await settings.set(PROFILES, [
      { id: 'default', name: 'Default', options: { 'agent-driver': { driver: 'codex', context: 'full', agents: { codex: { model: 'gpt-5', effort: 'high', account: 'Work' }, 'claude-code': { model: 'sonnet' } } } } },
      { id: 'opus', name: 'Opus', options: { 'agent-driver': { driver: 'claude-code', agents: { 'claude-code': { model: 'opus' } } } } },
    ])
    const checked: (string | undefined)[] = []
    const { host: here, sessions } = host({ plugins, ready: async (_dir, driver) => (checked.push(driver), NOTHING_WRONG) })
    const project = projectAt(repo)
    await here.start({ project, prompt: 'x', options: {}, title: false })
    await here.start({ project, prompt: 'x', options: { 'agent-driver': { driver: 'claude-code' } }, title: false })
    await here.start({ project, prompt: 'x', options: { profiles: { profile: 'opus' } }, title: false })
    await here.start({ project, prompt: 'x', options: { 'agent-driver': { driver: 'codex', account: 'Home', context: 500_000 } }, title: false })
    // `Automatic`: no account, over the one the profile has.
    await here.start({ project, prompt: 'x', options: { 'agent-driver': { driver: 'codex', account: AUTOMATIC_ACCOUNT } }, title: false })
    assert.deepEqual(
      sessions.map(session => [session.driver, session.model, session.effort, session.context, session.env?.[ACCOUNT_ENV]]),
      [
        ['codex', 'gpt-5', 'high', 'full', 'Work'],
        ['claude-code', 'sonnet', undefined, 'full', undefined],
        ['claude-code', 'opus', undefined, 'full', undefined],
        ['codex', 'gpt-5', 'high', 500_000, 'Home'],
        ['codex', 'gpt-5', 'high', 'full', ''],
      ],
    )
    // No profile says which agent: it is the computer's first, on what the profile has that one start on.
    await settings.set(PROFILES, [{ id: 'default', name: 'Default', options: { 'agent-driver': { agents: { codex: { model: 'gpt-5' }, 'claude-code': { model: 'haiku' } } } } }])
    const { host: first, sessions: started } = host({ plugins: { ...pluginsWith({ agents: [testAgent('claude-code'), testAgent('codex')] }), settings } })
    await first.start({ project, prompt: 'x', options: {}, title: false })
    assert.deepEqual([started[0]?.driver, started[0]?.model], ['claude-code', 'haiku'])
    await settings.set(PROFILES, [{ id: 'default', name: 'Default', options: { 'agent-driver': { driver: 'codex' } } }])
    await here.check!({ project, options: {} })
    assert.equal(checked.at(-1), 'codex', 'a check is asked of the agent the picks would run')
  } finally {
    await removeRepo(repo)
  }
})

test('a session with no model picked, or no effort, is started on what its agent runs then, as the launcher shows it; an agent that cannot say gets neither', async () => {
  const repo = await testRepo()
  try {
    const claude = testAgent('claude-code', { models: async () => [{ id: 'opus', name: 'Opus 5.5', efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'high', recommended: true as const }, { id: 'sonnet', name: 'Sonnet 5.5', efforts: [{ id: 'low' }], defaultEffort: 'low' }] })
    const codex = testAgent('codex', { models: async () => Promise.reject(new Error('not logged in')) })
    const { host: here, sessions } = host({ plugins: pluginsWith({ agents: [claude, codex] }) })
    const project = projectAt(repo)
    const start = (agent: Record<string, string>) => here.start({ project, prompt: 'x', options: { 'agent-driver': agent }, title: false })
    await here.start({ project, prompt: 'x', options: {}, title: false })
    await start({ driver: 'claude-code', model: 'sonnet' })
    await start({ driver: 'claude-code', model: 'opus', effort: 'low' })
    await start({ driver: 'codex' })
    assert.deepEqual(
      sessions.map(session => [session.driver, session.model, session.effort]),
      [
        [undefined, 'opus', 'high'],
        ['claude-code', 'sonnet', 'low'],
        ['claude-code', 'opus', 'low'],
        ['codex', undefined, undefined],
      ],
    )
  } finally {
    await removeRepo(repo)
  }
})

test('a session whose Start brings no name is named as it starts, where the person names sessions, and listed by that name until the record has it', async () => {
  const repo = await testRepo()
  try {
    const plugins = pluginsWith()
    const { settings } = plugins
    const asked: string[] = []
    const prepared: string[] = []
    const naming = { names: () => true, name: async (_dir: string, prompt: string, driver: string) => (asked.push(`${driver}: ${prompt}`), 'Login fix'), prepare: async (_dir: string, driver: string) => void prepared.push(driver) }
    await settings.set(PROFILES, [{ id: 'default', name: 'Default', options: { 'agent-driver': { driver: 'codex' } } }])
    const { host: here, sessions } = host({ plugins, naming })
    const project = projectAt(repo)
    const { id } = await here.start({ project, prompt: 'fix the login', options: {} })
    assert.deepEqual(asked, ['codex: fix the login'])
    assert.ok(sessions[0]?.env?.[NAME_FILE_ENV], 'the session is told where its name comes')
    await liveCard(repo, id, 'running', { pid: process.pid, host: HERE })
    assert.equal((await here.list(project)).find(session => session.id === id)?.title, 'Login fix')
    await here.check!({ project, options: {} })
    await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual(prepared, ['codex'], 'a check readies the naming session the next session takes')
    await settings.set(NAME_SESSIONS, false)
    await here.start({ project, prompt: 'fix the logout', options: {} })
    assert.equal(sessions[1]?.env?.['OPENAGENT_NAME_SESSION'], '0', 'named by no one: the session keeps the words it was asked')
    assert.equal(asked.length, 1)
  } finally {
    await removeRepo(repo)
  }
})

test('a start on an agent profile that ticks only accounts this computer does not have is refused, naming them, before anything is spawned (#3453)', async () => {
  const repo = await testRepo()
  try {
    // The accounts' list is this test file's own: nobody added one to it.
    const plugins = pluginsWith({ agents: [testAgent('claude-code', { accounts: 'claude' })] })
    await plugins.settings.set(PROFILES, [{ id: 'reviewer', name: 'Reviewer', options: { 'agent-driver': { claude: ['Dani'] } } }])
    const sessions: SpawnedSession[] = []
    // Asked as OpenAgent asks it: no `ready` of the test's.
    const here = localHost({ plugins, spawnSession: async (_repo, session) => void sessions.push(session), loginFor: async () => undefined, host: HERE, startingMs: 0 })
    const start = (options: SessionOptions) => here.start({ project: projectAt(repo), prompt: 'x', options, title: false })
    await assert.rejects(start({ profiles: { profile: 'reviewer' } }), /^Error: This computer has none of the claude accounts ticked in the agent profile Reviewer: Dani\./)
    assert.equal(sessions.length, 0)
    await start({})
    assert.equal(sessions.length, 1, 'Default ticks none: it starts')
  } finally {
    await removeRepo(repo)
  }
})

test('a start that cannot make a session is refused before anything is spawned: a pick that has no place, a coding agent that cannot start', async () => {
  const repo = await testRepo()
  try {
    const { host: here, sessions } = host({ ready: async (_dir, driver) => (driver === 'codex' ? { problems: ['Codex is not signed in.'], warnings: [] } : NOTHING_WRONG) })
    const project = projectAt(repo)
    await assert.rejects(here.start({ prompt: 'x', options: { 'git-branches': { base: 'main' } } }), /A session with no project has no git/)
    await assert.rejects(here.start({ project, prompt: 'x', options: { profiles: { profile: '../me' } } }), /An agent profile is named by its id/)
    await assert.rejects(here.start({ project, prompt: 'x', options: { skills: { project: ['a skill'] } } }), /Skills are named by their names/)
    await assert.rejects(here.start({ project, prompt: 'x', options: { skills: { installed: { 'a skill': true } } } }), /Installed skills are named by their names, each on or off/)
    await assert.rejects(here.start({ project, prompt: 'x', options: { plugins: { without: ['A Plugin'] } } }), /Plugins are named by their names/)
    await assert.rejects(here.start({ project, prompt: 'x', options: { 'agent-driver': { driver: 'codex' } } }), /^Error: Codex is not signed in\.$/)
    assert.equal(sessions.length, 0)
    assert.deepEqual(await here.check!({ project, options: { 'agent-driver': { driver: 'codex' } } }), { problems: ['Codex is not signed in.'], warnings: [] })
  } finally {
    await removeRepo(repo)
  }
})

test("where no module makes checkouts, a start in a project works in the project's own folder and goes no further than the commit; one that names a branch is refused", async () => {
  const { host: here, sessions } = host({ plugins: fakePlugins<SessionPlugin>({ sessions: { agents: [] } }) })
  const project = { id: 'shop', name: 'shop', dir: '/projects/shop' }
  await here.start({ project, prompt: 'x', options: { publish: 'pr' } })
  assert.deepEqual([sessions[0]?.inFolder, sessions[0]?.publish], [true, 'commit'])
  await assert.rejects(here.start({ project, prompt: 'x', options: { 'git-branches': { branch: 'their-work' } } }), /it starts from no other/)
  assert.equal(sessions.length, 1)
})

test("a session goes no further than its project can reach: with no remote the commit, the branch where no module has an account of OpenAgent's at the remote's host; with no project the pick as made", async () => {
  const repo = await testRepo()
  try {
    let asked = 0
    let origin = false
    const { host: here, sessions } = host({ plugins: pluginsWith({ hosts: async () => (asked++, [{ host: 'git.example.com', logins: ['shop-agent'] }]) }), hasOrigin: async () => origin })
    const level = async (project: ProjectRef | undefined, publish: 'commit' | 'branch' | 'pr' | 'merge'): Promise<string | undefined> => {
      await here.start({ ...(project ? { project } : {}), prompt: 'x', options: { publish, 'git-branches': { repos: [{ name: 'app', from: '/me/app' }] } }, title: false })
      return sessions.at(-1)?.publish
    }
    const { remote: _none, ...local } = projectAt(repo)
    assert.equal(await level(projectAt(repo), 'merge'), 'commit', 'no origin: the commit')
    assert.equal(await level(local, 'commit'), 'commit')
    origin = true
    assert.equal(await level({ ...local, remote: 'elsewhere.dev/me/shop' }, 'pr'), 'branch')
    assert.equal(await level({ ...local, remote: 'elsewhere.dev/me/shop' }, 'branch'), 'branch')
    assert.equal(await level(local, 'merge'), 'branch', 'an origin with no address a host answers for: the branch')
    assert.equal(await level(projectAt(repo), 'merge'), 'merge')
    assert.equal(await level(undefined, 'merge'), 'merge')
    assert.equal(asked, 2, 'a level that is reached anyway asks nothing')
  } finally {
    await removeRepo(repo)
  }
})

test("a session with no project keeps its Auto level as the dashboard starts it: the level alone, the projects it may bring in handed by git-branches' step", async () => {
  // The Home launcher's Start with "Any projects": no repo picked, no projects named; the copies it brings in are made ready by the level.
  const { host: here, sessions } = host()
  await here.start({ prompt: 'x', options: { publish: 'pr' } })
  assert.equal(sessions[0]?.publish, 'pr')
  await here.start({ prompt: 'x', options: { publish: 'pr', 'git-branches': { repos: [{ name: 'app', from: '/me/app' }] } } })
  assert.equal(sessions[1]?.publish, 'pr')
})

test('a line said to a working session goes to its inbox; one to a session that ended waits, in order, for the resume it asks for; one that ended needs a session of the project', async () => {
  const repo = await testRepo()
  try {
    const project = projectAt(repo)
    const { host: here, resumes } = host({ isAlive: pid => pid === 4242 })
    const working = '2026-09-16T14-01-00-000Z'
    const ended = '2026-09-16T14-02-00-000Z'
    await liveCard(repo, working, 'running', { pid: 4242, host: HERE })
    await writeMarker(repo, markerCard({ id: ended, startedAt: NOW.toISOString(), prompt: 'fix it', driver: 'claude-code', mark: { host: HERE } }))
    const line: InboxLine = { kind: 'message', text: 'the docs too', id: 'm1', later: true }
    await here.steer({ id: working, project }, line)
    assert.equal(await readFile(inboxPath(worktreePath(repo, working)), 'utf8'), JSON.stringify(line) + '\n')
    assert.equal(resumes.length, 0)
    await here.steer({ id: ended, project }, { kind: 'message', text: 'ship it', publish: 'pr' })
    await here.steer({ id: ended, project }, { kind: 'answer', question: 'Which way?', answer: 'Left' })
    // A take-back or a Send now acts on a turn that runs: with none, it resumes nothing.
    await here.steer({ id: ended, project }, { kind: 'now' })
    await here.steer({ id: ended, project }, { kind: 'message', text: 'compare with the blog', options: { 'git-branches': { repos: [{ name: 'blog', from: '/w/blog' }] } } })
    // Every line waits, in the order it came, for the one resume that sends them all: each said asks for it, the first
    // that runs takes them, the others find nothing.
    assert.deepEqual(resumes, [{ id: ended, inbox: true }, { id: ended, inbox: true }, { id: ended, inbox: true }])
    assert.deepEqual(await takeInbox(waitingPath(repo, ended)), [
      { kind: 'message', text: 'ship it', publish: 'pr' },
      { kind: 'answer', question: 'Which way?', answer: 'Left' },
      { kind: 'now' },
      { kind: 'message', text: 'compare with the blog', options: { 'git-branches': { repos: [{ name: 'blog', from: '/w/blog' }] } } },
    ])
    await assert.rejects(here.steer({ id: 'no-such-session', project }, { kind: 'message', text: 'go on' }), /no session no-such-session in this project/)
    // One another computer started has its conversation there: nothing said to it here resumes it.
    const elsewhere = '2026-09-16T14-03-00-000Z'
    await writeMarker(repo, markerCard({ id: elsewhere, startedAt: NOW.toISOString(), prompt: 'fix it', driver: 'claude-code', mark: { host: 'laptop' } }))
    await assert.rejects(here.steer({ id: elsewhere, project }, { kind: 'message', text: 'go on' }), /This session is on laptop\. Continue it there\./)
    assert.equal(resumes.length, 3)
    assert.deepEqual(await takeInbox(waitingPath(repo, elsewhere)), [])
  } finally {
    await removeRepo(repo)
  }
})

test('a line that reaches a session as it ends waits with what is left in its inbox, for the resume it asks for', async () => {
  const repo = await testRepo()
  try {
    const project = projectAt(repo)
    const id = '2026-09-16T14-01-00-000Z'
    await liveCard(repo, id, 'running', { pid: 4242, host: HERE })
    await writeMarker(repo, markerCard({ id, startedAt: NOW.toISOString(), prompt: 'fix it', driver: 'claude-code', mark: { host: HERE } }))
    // Alive at the first look, gone at the second: the session ended while the line was written.
    let looks = 0
    const { host: here, resumes } = host({ isAlive: () => looks++ === 0 })
    await here.steer({ id, project }, { kind: 'message', text: 'the docs too' })
    assert.deepEqual(resumes, [{ id, inbox: true }])
    assert.deepEqual(await takeInbox(waitingPath(repo, id)), [{ kind: 'message', text: 'the docs too' }])
    assert.equal(await readFile(inboxPath(worktreePath(repo, id)), 'utf8').catch(() => ''), '', 'the line was taken back')
  } finally {
    await removeRepo(repo)
  }
})

test("a message handed to a session while it works is in its inbox, for its turn under way; to a session no process works, nothing is said: an ended session is its caller's; one that ended as it came never gets it, and what came with it waits as a person's does", async () => {
  const repo = await testRepo()
  try {
    const working = '2026-09-16T14-01-00-000Z'
    const ended = '2026-09-16T14-02-00-000Z'
    await liveCard(repo, working, 'running', { pid: 4242, host: HERE })
    await liveCard(repo, ended, 'done', { pid: 4243, host: HERE })
    const message = { kind: 'message' as const, text: '@rom on #1: Why?', id: 'github-1' }
    const resumes: SpawnedResume[] = []
    const deps = { host: HERE, isAlive: (pid: number) => pid === 4242, spawnResume: async (_repo: string, session: SpawnedResume) => void resumes.push(session) }
    assert.equal(await handWhileWorking(repo, working, message, deps), true)
    assert.deepEqual(await takeInbox(inboxPath(worktreePath(repo, working))), [message])
    assert.equal(await handWhileWorking(repo, working, message, { ...deps, now: true }), true)
    assert.deepEqual(await takeInbox(inboxPath(worktreePath(repo, working))), [message, { kind: 'now' }], 'to be read now: no command the agent waits on holds it')
    assert.equal(await handWhileWorking(repo, ended, message, deps), false)
    assert.equal(await readFile(inboxPath(worktreePath(repo, ended)), 'utf8').catch(() => ''), '', 'nothing in its inbox')
    assert.deepEqual(await takeInbox(waitingPath(repo, ended)), [], 'nor waiting for it')
    assert.equal(await handWhileWorking(repo, working, message, { ...deps, host: 'laptop' }), false, "another computer's process is not this one's to hand to")

    // Alive at the first look, gone at the second: a person's message that came with it waits for the session's next leg.
    await writeMarker(repo, markerCard({ id: working, startedAt: NOW.toISOString(), prompt: 'fix it', driver: 'claude-code', mark: { host: HERE } }))
    await appendInbox(inboxPath(worktreePath(repo, working)), { kind: 'message', text: 'the docs too' })
    let looks = 0
    assert.equal(await handWhileWorking(repo, working, message, { ...deps, now: true, isAlive: () => looks++ === 0 }), false)
    assert.deepEqual(await takeInbox(waitingPath(repo, working)), [{ kind: 'message', text: 'the docs too' }])
    assert.deepEqual(resumes, [{ id: working, inbox: true }])
    assert.equal(await readFile(inboxPath(worktreePath(repo, working)), 'utf8').catch(() => ''), '', 'taken back')
  } finally {
    await removeRepo(repo)
  }
})

test("a Stop signals the process the session's card names, here; a session that ended, or that is elsewhere, is answered why", async () => {
  const repo = await testRepo()
  // A session's process: it says which signals reached it, and ends after the second.
  const child = spawn(process.execPath, ['-e', "let n = 0; const on = s => { process.stdout.write(s + '\\n'); if (++n === 2) process.exit(0) }; process.on('SIGINT', on); process.on('SIGTERM', on); setInterval(() => {}, 1000); process.stdout.write('up\\n')"], { stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    let said = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => (said += chunk))
    while (!said.includes('up')) await new Promise(resolve => setTimeout(resolve, 10))
    const project = projectAt(repo)
    const { host: here } = host()
    const id = '2026-09-16T14-01-00-000Z'
    await liveCard(repo, id, 'running', { pid: child.pid, host: HERE })
    // Listened for first: the Stop writes who sent it after its signals, by when the process may be gone.
    const exited = new Promise(resolve => child.once('exit', resolve))
    await here.stop({ id, project }, { force: true })
    await exited
    // The session's process takes either signal as the next one (`session.ts`): two, of two kinds so that neither is lost to the other, in whatever order they land.
    assert.deepEqual(said.split('\n').filter(Boolean).sort(), ['SIGINT', 'SIGTERM', 'up'], 'asked to end its turn, then ended at once')

    await assert.rejects(here.stop({ id, project }), /The session's process had already ended/)
    await liveCard(repo, id, 'done', { pid: child.pid, host: HERE })
    await assert.rejects(here.stop({ id, project }), /The session had already ended/)
    await liveCard(repo, id, 'running', { pid: 4242, host: 'laptop' })
    await assert.rejects(here.stop({ id, project }), /This session is on laptop/)
    await assert.rejects(here.stop({ id: '2026-09-16T15-00-00-000Z', project }), /The session has not started yet/)
  } finally {
    child.kill('SIGKILL')
    await removeRepo(repo)
  }
})

test('a Stop right after a message to an ended session stops the session that goes on with it, and is not told that it had already ended', async () => {
  const repo = await testRepo()
  const child = spawn(process.execPath, ['-e', "process.on('SIGINT', () => process.exit(7)); setInterval(() => {}, 1000); process.stdout.write('up')"], { stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    await new Promise(resolve => child.stdout.once('data', resolve))
    const project = projectAt(repo)
    const id = '2026-09-16T14-01-00-000Z'
    await writeMarker(repo, { ...markerCard({ id, startedAt: NOW.toISOString(), prompt: 'fix it', driver: 'claude-code', mark: { host: HERE } }), status: 'done', endedAt: NOW.toISOString() })
    await liveCard(repo, id, 'done', { pid: 999_999, host: HERE })
    // The resume the message asks for takes a moment to work, and takes the message as it does.
    const { host: here } = host({
      startingMs: 10_000,
      spawnResume: async () =>
        void setTimeout(() => void takeInbox(waitingPath(repo, id)).then(() => liveCard(repo, id, 'running', { pid: child.pid, host: HERE })), 600),
    })
    await here.steer({ id, project }, { kind: 'message', text: 'go on' })
    const exited = new Promise(resolve => child.once('exit', resolve))
    await here.stop({ id, project })
    assert.equal(await exited, 7)

    // One that waits for its answer goes on with none queued for after it: it had ended.
    await liveCard(repo, id, 'waiting', { pid: 999_999, host: HERE })
    await appendInbox(waitingPath(repo, id), { kind: 'message', text: 'later', id: 'q1', later: true })
    const asked = Date.now()
    await assert.rejects(here.stop({ id, project }), /The session had already ended/)
    assert.ok(Date.now() - asked < 5_000)
  } finally {
    child.kill('SIGKILL')
    await removeRepo(repo)
  }
})

test('a message queued behind a question, taken back while no process works, is queued no more in the log', async () => {
  const repo = await testRepo()
  try {
    const project = projectAt(repo)
    const id = '2026-09-16T14-01-00-000Z'
    await writeMarker(repo, { ...markerCard({ id, startedAt: NOW.toISOString(), prompt: 'fix it', driver: 'claude-code', mark: { host: HERE } }), status: 'waiting', endedAt: NOW.toISOString() })
    const { host: here, resumes } = host()
    await here.steer({ id, project }, { kind: 'cancel', id: 'q1' })
    assert.deepEqual((await readDiary(repo, id))?.map(({ at: _at, ...line }) => line), [{ kind: 'unqueued', id: 'q1' }])
    assert.deepEqual(resumes, [])
  } finally {
    await removeRepo(repo)
  }
})

test("who stopped a session, and what a press did to it, are written in its log: its checkout's diary while it works, its record once it ended", async () => {
  const repo = await testRepo()
  const child = spawn(process.execPath, ['-e', 'process.on("SIGINT", () => process.exit(0)); setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  try {
    const project = projectAt(repo)
    const { host: here } = host()
    const rom = { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom' }
    const id = '2026-09-16T14-01-00-000Z'
    await git(['worktree', 'add', '-q', '-b', 'agent-x', worktreePath(repo, id), 'main'], repo)
    await liveCard(repo, id, 'running', { pid: child.pid, host: HERE })
    await here.stop({ id, project }, { by: rom })
    const live = (await readFile(join(liveDir(worktreePath(repo, id)), `${id}.jsonl`), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
    assert.deepEqual(live.map(({ at: _at, ...line }) => line), [{ kind: 'act', act: 'Stopped', by: rom }], 'the signal says nothing of who sent it: the diary does')

    // Ended, its checkout gone: the record's diary has it.
    const ended = '2026-09-16T14-05-00-000Z'
    await writeMarker(repo, { ...markerCard({ id: ended, startedAt: NOW.toISOString(), prompt: 'tidy', driver: 'claude-code', mark: { host: HERE } }), status: 'done', endedAt: NOW.toISOString() })
    await here.note!({ id: ended, project }, { act: 'Merged into main', by: rom })
    const kept = (await readDiary(repo, ended))?.find(line => line.kind === 'act')
    assert.equal(kept?.['act'], 'Merged into main')
    assert.deepEqual(kept?.['by'], rom)
    const read: unknown[] = []
    const stop = new AbortController()
    for await (const event of here.events!({ id: ended, project }, stop.signal)) {
      if (event.kind === 'stream-sync') break
      if (event.kind === 'act') read.push({ ...event, at: undefined })
    }
    stop.abort()
    assert.deepEqual(read, [{ kind: 'act', act: 'Merged into main', by: rom, at: undefined }], 'and the page reads it as an event of the session')
  } finally {
    child.kill('SIGKILL')
    await removeRepo(repo)
  }
})

test("the sessions it lists are the project's records and its sessions at work, newest first, each as it stands: the working session's live card over its record, fact by fact", async () => {
  const repo = await testRepo()
  try {
    const project = projectAt(repo)
    const agents: CodingAgent[] = [{ id: 'claude-code', label: 'Claude Code', ready: async () => NOTHING_WRONG, driver: () => { throw new Error('no driver here') }, resumeCommand: ({ id }) => `claude --resume ${id}` }]
    const { host: here } = host({ plugins: pluginsWith({ agents }), isAlive: pid => pid === 4242 })
    const first = '2026-09-16T14-01-00-000Z'
    const second = '2026-09-16T14-05-00-000Z'
    await writeMarker(repo, { ...markerCard({ id: first, startedAt: '2026-09-16T14:01:00.000Z', prompt: 'first', driver: 'claude-code', model: 'opus', mark: { host: HERE, publish: 'pr' } }), status: 'done', endedAt: '2026-09-16T14:02:00.000Z', cost: 0.5 })
    await writeMarker(repo, markerCard({ id: second, startedAt: '2026-09-16T14:05:00.000Z', prompt: 'second', driver: 'claude-code', mark: { host: HERE } }))
    const listed = await here.list(project)
    assert.deepEqual(listed.map(session => [session.id, session.status, session.prompt]), [[second, 'working', 'second'], [first, 'done', 'first']])
    const done = listed[1]!
    assert.deepEqual(
      [done.project, done.computer, done.cost, done.agent, done.options?.publish, done.endedAt],
      ['shop', HERE, 0.5, { id: 'claude-code', model: 'opus' }, 'pr', '2026-09-16T14:02:00.000Z'],
    )
    assert.ok(done.person, 'kept under the person its record is filed under')
    // A repo taken in while it went on (an agent's `add`) is on its mark, not in the options it started with: its box says it.
    const third = '2026-09-16T13-00-00-000Z'
    const tookIn = markerCard({ id: third, startedAt: '2026-09-16T13:00:00.000Z', prompt: 'third', driver: 'claude-code', mark: { host: HERE, repos: [{ name: 'blog', from: '/w/blog' }] } })
    await writeMarker(repo, { ...tookIn, status: 'done', caller: { ...tookIn.caller, options: {} } })
    assert.deepEqual((await here.list(project, { ids: [third] }))[0]?.options?.['git-branches'], { repos: [{ name: 'blog', from: '/w/blog' }] })
    // Asked no model, the box says the one it ran on; a model asked is said as asked.
    assert.deepEqual(listed[0]!.options?.['agent-driver'], { driver: 'claude-code' })
    assert.deepEqual(done.options?.['agent-driver'], { driver: 'claude-code', model: 'opus' })

    // A copy's pull request a press wrote is kept beside the session's own, and listed with the copy's name.
    await patchSession(repo, third, { copyPrs: [{ repo: 'blog', number: 3, url: 'https://github.com/o/blog/pull/3' }] })
    assert.deepEqual((await here.list(project, { ids: [third] }))[0]?.copyPrs, [{ repo: 'blog', number: 3, url: 'https://github.com/o/blog/pull/3' }])
    // Work the person discarded, by its last commit, a press wrote through the host: listed with it; anything that is no commit id is not.
    const tip = 'a'.repeat(40)
    await here.record({ id: third, project }, { 'git-branches': { setAside: [tip, 'not a commit'] } })
    assert.deepEqual((await here.list(project, { ids: [third] }))[0]?.facts?.['git-branches']?.setAside, [tip])
    assert.deepEqual((await here.list(project, { ids: [third] }))[0]?.copyPrs?.length, 1, 'beside what the record had')

    // Resumed in its checkout: its live card says it works, on the branch the checkout has out, its session's command said by its coding agent; the pull request a press wrote on the record stays.
    await patchSession(repo, first, { pr: { number: 7, url: 'https://github.com/o/r/pull/7' } })
    await git(['worktree', 'add', '-q', '-b', 'agent-first', worktreePath(repo, first), 'main'], repo)
    await liveCard(repo, first, 'running', { pid: 4242, host: HERE, codingAgentSessionId: 's-1', workspace: '/w' })
    const [, again] = await here.list(project)
    assert.deepEqual([again!.status, again!.branch, again!.pr?.number, again!.codingAgentSession], ['working', 'agent-first', 7, { id: 's-1', resume: 'claude --resume s-1' }])

    // Asked for some of them: by id, or since a time.
    assert.deepEqual((await here.list(project, { ids: [first] })).map(session => session.id), [first])
    assert.deepEqual((await here.list(project, { since: '2026-09-16T14:03:00.000Z' })).map(session => session.id), [second])

    // A read never writes: a session whose process died still says it works, until its sweep ends it.
    await liveCard(repo, first, 'running', { pid: 9999, host: HERE })
    assert.deepEqual([(await here.list(project, { ids: [first] }))[0]?.status, (await here.list(project, { ids: [first] }))[0]?.gone], ['working', true])
    // Ended clean, its process still alive here: saving its record.
    await liveCard(repo, first, 'done', { pid: 4242, host: HERE })
    assert.equal((await here.list(project, { ids: [first] }))[0]?.saving, true)

    // A session another host ran is that host's to list.
    const elsewhere = '2026-09-16T14-09-00-000Z'
    await writeMarker(repo, { ...markerCard({ id: elsewhere, startedAt: '2026-09-16T14:09:00.000Z', prompt: 'on the web', driver: 'claude-code', mark: { host: HERE } }), caller: { target: 'web', host: HERE } })
    assert.ok(!(await here.list(project)).some(session => session.id === elsewhere))
  } finally {
    await removeRepo(repo)
  }
})

test("a session's events are its diary's, read as events, from its checkout while it has one, then its record's, with the marker after what is already there", async () => {
  const repo = await testRepo()
  try {
    const project = projectAt(repo)
    const { host: here } = host()
    const id = '2026-09-16T14-01-00-000Z'
    await git(['worktree', 'add', '-q', '-b', 'agent-x', worktreePath(repo, id), 'main'], repo)
    await liveCard(repo, id, 'running', { host: HERE })
    await writeFile(join(liveDir(worktreePath(repo, id)), `${id}.jsonl`), JSON.stringify({ kind: 'said', text: 'hello', at: 't1' }) + '\n')
    const stop = new AbortController()
    const seen: unknown[] = []
    for await (const event of here.events!({ id, project }, stop.signal)) {
      seen.push(event)
      if (event.kind === 'stream-sync') break
    }
    assert.deepEqual(seen, [{ kind: 'driver', event: { type: 'text', text: 'hello' }, at: 't1' }, { kind: 'stream-sync' }])

    // Recorded, its checkout gone: the record's lines.
    const ended = '2026-09-16T14-05-00-000Z'
    await writeMarker(repo, { ...markerCard({ id: ended, startedAt: NOW.toISOString(), prompt: 'tidy', driver: 'claude-code', mark: { host: HERE } }), status: 'done', endedAt: NOW.toISOString() })
    const lines: unknown[] = []
    for await (const event of here.events!({ id: ended, project }, stop.signal)) {
      lines.push(event.kind)
      if (event.kind === 'stream-sync') break
    }
    assert.equal(lines.at(-1), 'stream-sync')

    // No such session, long after its start: nothing comes.
    const none: unknown[] = []
    for await (const event of here.events!({ id: '2020-01-01T00-00-00-000Z', project }, stop.signal)) none.push(event)
    assert.deepEqual(none, [])
    stop.abort()
  } finally {
    await removeRepo(repo)
  }
})

test("a session's open questions, and where its live screen answers, are read off its log; a session with no checkout left has no screen", async () => {
  const repo = await testRepo()
  try {
    const project = projectAt(repo)
    const { host: here } = host()
    const id = '2026-09-16T14-01-00-000Z'
    const checkout = worktreePath(repo, id)
    const screen = { kind: 'screen', url: 'http://127.0.0.1:5123/?t=a', label: 'browser · http://localhost:3000/' }
    const question = { kind: 'question', title: 'Which way?', options: [{ id: 'a', label: 'Left' }] }
    const log = (...lines: object[]) => writeFile(join(liveDir(checkout), `${id}.jsonl`), lines.map(line => JSON.stringify(line) + '\n').join(''))
    await git(['worktree', 'add', '-q', '-b', 'agent-x', checkout, 'main'], repo)
    await liveCard(repo, id, 'running', { host: HERE })
    await log()
    assert.deepEqual([await here.screen({ id, project }), await here.questions({ id, project })], [undefined, []], 'an empty log')
    // It ended waiting on an answer: it keeps its screen, which its question may be about.
    await log(screen, question, { kind: 'ended', status: 'waiting' })
    assert.equal(await here.screen({ id, project }), screen.url)
    assert.deepEqual((await here.questions({ id, project })).map(({ title, options }) => [title, options]), [['Which way?', [{ id: 'a', label: 'Left' }]]])
    await log(screen, { kind: 'ended', status: 'done' })
    assert.deepEqual([await here.screen({ id, project }), await here.questions({ id, project })], [undefined, []])

    const over = '2026-09-16T14-05-00-000Z'
    await recordSession(repo, { ...markerCard({ id: over, startedAt: NOW.toISOString(), prompt: 'tidy', driver: 'claude-code', mark: { host: HERE } }), status: 'waiting' }, [screen, question])
    assert.equal(await here.screen({ id: over, project }), undefined, 'no checkout, no screen')
    assert.equal((await here.questions({ id: over, project })).length, 1)
  } finally {
    await removeRepo(repo)
  }
})

test("a session asked for by its id says where its work is: its checkout while it has one, at the branch it has out, with its live card's facts over its record's; else its record alone", async () => {
  const repo = await testRepo()
  try {
    const project = projectAt(repo)
    const { host: here } = host()
    const start = (await git(['rev-parse', 'HEAD'], repo)).trim()
    const one = async (id: string): Promise<SessionSummary | undefined> => {
      const listed = await here.list(project, { ids: [id] })
      assert.ok(listed.length <= 1, 'that session alone')
      return listed[0]
    }

    // Working, in its checkout: the agent renamed its branch, which its card learns at the end; a dashboard wrote its pull request on the record.
    const working = '2026-09-16T14-01-00-000Z'
    const checkout = worktreePath(repo, working)
    await git(['worktree', 'add', '-q', '-b', 'agent-login-fix', checkout, 'main'], repo)
    await writeMarker(repo, { ...markerCard({ id: working, startedAt: NOW.toISOString(), prompt: 'fix it', driver: 'claude-code', mark: { host: HERE, base: publishedBase('develop'), baseCommit: start, for: 'https://github.com/o/r/issues/3' } }), status: 'waiting', branch: 'agent-old-name' })
    await patchSession(repo, working, { pr: { number: 7, url: 'https://github.com/o/r/pull/7' } })
    // With no live card yet, where it works and its branch are its folder's all the same.
    const starting = await one(working)
    assert.deepEqual([starting?.checkout, starting?.branch], [checkout, 'agent-login-fix'])
    await liveCard(repo, working, 'running', { pid: 4242, host: HERE, baseCommit: start })
    const found = await one(working)
    assert.deepEqual([found?.status, found?.checkout, found?.branch, found?.computer, found?.pr], ['working', checkout, 'agent-login-fix', HERE, { number: 7, url: 'https://github.com/o/r/pull/7' }])
    assert.deepEqual([found?.base, found?.facts?.['git-branches']], ['origin/develop', { baseCommit: start }], "origin's branch, by its short name")
    assert.equal(found?.options?.github?.calledOn, 'https://github.com/o/r/issues/3')

    // Ended here, its checkout gone: its record says the rest, and what was landed once it was.
    const ended = '2026-09-16T14-05-00-000Z'
    await writeMarker(repo, { ...markerCard({ id: ended, startedAt: NOW.toISOString(), prompt: 'tidy', driver: 'claude-code', mark: { host: HERE } }), status: 'done', endedAt: NOW.toISOString(), branch: 'agent-tidy' })
    const over = await one(ended)
    assert.deepEqual([over?.status, over?.checkout, over?.branch, over?.prompt, over?.facts], ['done', undefined, 'agent-tidy', 'tidy', undefined])
    await patchSession(repo, ended, { landed: { commit: start, from: start } })
    assert.deepEqual((await one(ended))?.facts?.['git-branches'], { baseCommit: start, landed: start })

    // Every session lists the same, whether asked for alone or with the others.
    const all = await here.list(project)
    assert.deepEqual(all.map(session => session.id), [ended, working])
    assert.deepEqual(await here.list(project, { ids: [working, ended] }), all)

    // A checkout with no card yet is no session known; a folder that is no checkout of its own is no session's work, and a name that is no session's is no session.
    const unknown = '2026-09-16T14-07-00-000Z'
    await git(['worktree', 'add', '-q', '-b', 'agent-starting', worktreePath(repo, unknown), 'main'], repo)
    assert.equal(await one(unknown), undefined)
    const stray = '2026-09-16T14-08-00-000Z'
    await mkdir(worktreePath(repo, stray), { recursive: true })
    await writeMarker(repo, markerCard({ id: stray, startedAt: NOW.toISOString(), prompt: 'tidy', driver: 'claude-code', mark: { host: HERE } }))
    assert.deepEqual([(await one(stray))?.checkout, (await one(stray))?.branch], [undefined, undefined], "git there would read the project's own checkout")
    assert.equal(await one('../escape'), undefined)
    assert.deepEqual(await here.list(project, { ids: [] }), [])
  } finally {
    await removeRepo(repo)
  }
})

test("a session with no project works in a folder of its own, with no git of its own: that folder is where its work is", async () => {
  const config = await realpath(await mkdtemp(join(tmpdir(), 'agent-runner-sessions-')))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = config
  try {
    const { host: here } = host()
    const id = '2026-09-16T14-01-00-000Z'
    assert.deepEqual(await here.list(undefined, { ids: [id] }), [], 'no folder yet, and no record')
    // A start makes the sessions' home, as a project's folder is there before its sessions.
    await here.start({ prompt: 'Read the news', options: {} })
    assert.equal((await stat(join(sessionsHome(), '.openagent'))).isDirectory(), true)
    const folder = sessionFolder(sessionsHome(), id)
    await mkdir(liveDir(folder), { recursive: true })
    await writeFile(join(liveDir(folder), logCardFile(id)), JSON.stringify({ id, startedAt: NOW.toISOString(), status: 'running', intent: 'fix it', caller: { host: HERE } }))
    assert.equal((await here.list(undefined, { ids: [id] }))[0]?.checkout, folder)
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    await rm(config, { recursive: true, force: true })
  }
})
