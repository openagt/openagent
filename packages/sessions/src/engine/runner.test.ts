import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { copyPath } from '../folder/own-folder.js'
import { fakePlugins } from '@openagt/plugins/testing'
import { test } from 'node:test'
import { access, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeDriver, type FakeAgentProviderSession, isPidAlive, type AgentProvider, type AccountRotation, type Driver, type DriverTurn } from '@openagt/agent-driver'
import { accountsPath, addAccount } from '../accounts/accounts.js'
import { findSession } from '../record-store.js'
import { CALLER_ENV, callerFromEnv, teamPath, type TeamCaller } from '@openagt/team'
import { defineModule, settingsIn } from '@openagt/plugins'
import { PROFILES } from '../profiles-setting.js'
import type { SessionOptions } from '../session-options.js'
import { localStore } from '@openagt/local-data'
import { markerCard, runnerMark, writeMarker } from './records.js'
import { runSession } from './session.js'
import { ACCOUNT_ENV, GIT_ACCOUNT_ENV, detachResume, detachSession, driverFor, readyToRun, resumeArgs, resumeProject, runArgs, runProject, startResume, startSession } from './runner.js'
import { lockHolder, sessionStderrPath } from './session-lock.js'
import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV } from './names.js'
import { removeRepo, testRepo } from './test-repo.js'
import type { AccountAccess, GitPlugin } from '@openagt/git/plugin'
import { fakeAccounts, testAgent, testSession } from './session-test-support.js'
import { NAME_FILE_ENV, TITLE_SYSTEM } from './title.js'
import type { SessionContext, SessionPlugin } from '../plugin.js'

// The detached start, with the spawn faked: the process asked for, the id answered. The marker is
// the session's process's to write: pushing it takes seconds, and the page waits on the id.

const NOW = new Date('2026-09-17T20:00:00.000Z')

test('run --detach spawns the session with its id, to write its own marker, and answers the id at once', async () => {
  const repo = await testRepo()
  try {
    const spawned: unknown[] = []
    const started = await detachSession(repo, { prompt: '/work-queue now', now: () => NOW }, { spawn: async (_repo, session) => { spawned.push(session) } })
    assert.deepEqual(started, { id: '2026-09-17T20-00-00-000Z' })
    assert.deepEqual(spawned, [{ id: started.id, prompt: '/work-queue now', mark: true }], 'no agent provider and no model named: the session is on the first of its distribution, on its own default model')
    assert.equal(await findSession(repo, started.id), undefined, 'nothing written before the id is answered')
    const modelled: unknown[] = []
    await detachSession(repo, { prompt: 'Read the docs', model: 'opus', now: () => new Date(NOW.getTime() + 1000) }, { spawn: async (_repo, session) => { modelled.push(session) } })
    assert.deepEqual(modelled, [{ id: '2026-09-17T20-00-01-000Z', prompt: 'Read the docs', model: 'opus', mark: true }])
    // Started from another branch: it reaches the spawned session.
    const based: unknown[] = []
    const onBranch = await detachSession(repo, { prompt: 'Do task one', base: 'agent-plan', now: () => new Date(NOW.getTime() + 2000) }, { spawn: async (_repo, session) => { based.push(session) } })
    assert.deepEqual(based, [{ id: onBranch.id, prompt: 'Do task one', mark: true, base: 'agent-plan' }])
  } finally {
    await removeRepo(repo)
  }
})

test('sessions started within one millisecond are each a session of their own', async () => {
  const at = new Date('2026-09-18T20:00:00.000Z')
  const spawned: Array<{ id?: string; prompt: string }> = []
  const start = (prompt: string) => detachSession('/repo', { prompt, now: () => at }, { spawn: async (_repo, session) => void spawned.push(session) })
  await Promise.all(['one', 'two', 'three'].map(start))
  assert.deepEqual(spawned.map(session => [session.id, session.prompt]), [['2026-09-18T20-00-00-000Z', 'one'], ['2026-09-18T20-00-00-001Z', 'two'], ['2026-09-18T20-00-00-002Z', 'three']])
})

test('run --detach --resume spawns the resume of a recorded session and answers its id at once; an unknown session is refused', async () => {
  const repo = await testRepo()
  try {
    const id = '2026-09-17T20-00-00-000Z'
    await writeMarker(repo, markerCard({ id, startedAt: NOW.toISOString(), prompt: '/work-queue', driver: 'claude-code', mark: { host: 'this-box' } }))
    const spawned: unknown[] = []
    const spawn = async (_repo: string, session: unknown): Promise<void> => { spawned.push(session) }
    assert.deepEqual(await detachResume(repo, { id, answer: 'Yes' }, { spawn }), { id })
    assert.deepEqual(spawned, [{ id, answer: 'Yes' }])
    await assert.rejects(detachResume(repo, { id: 'no-such-session', text: 'go on' }, { spawn }), /no session no-such-session in this project/)
    assert.equal(spawned.length, 1)
    assert.deepEqual(resumeArgs({ id: 'r1', text: 'go on' }), ['run', '--resume', 'r1', 'go on'])
    assert.deepEqual(resumeArgs({ id: 'r1', answer: 'Yes', model: 'opus' }), ['run', '--resume', 'r1', '--answer', 'Yes', '--model', 'opus'])
    assert.deepEqual(resumeArgs({ id: 'r1', text: 'ship it', publish: 'pr' }), ['run', '--resume', 'r1', 'ship it', '--publish', 'pr'])
    assert.deepEqual(resumeArgs({ id: 'r1', text: 'keep it', publish: 'nothing' }), ['run', '--resume', 'r1', 'keep it', '--publish', 'nothing'])
    assert.deepEqual(resumeArgs({ id: 'r1', text: 'keep less', context: 200_000 }), ['run', '--resume', 'r1', 'keep less', '--context', '200000'])
    assert.deepEqual(resumeArgs({ id: 'r1', text: 'read it all', context: 'full' }), ['run', '--resume', 'r1', 'read it all', '--context', 'full'])
    assert.deepEqual(resumeArgs({ id: 'r1', text: '/reply', automation: 'reply' }), ['run', '--resume', 'r1', '/reply', '--automation', 'reply'])
    assert.deepEqual(resumeArgs({ id: 'r1', text: '/reply', automation: 'reply', calledBy: 'rom' }), ['run', '--resume', 'r1', '/reply', '--automation', 'reply', '--called-by', 'rom'])
    assert.deepEqual(resumeArgs({ id: 'r1', text: '/reply', automation: 'reply', plugin: 'github-auto-reply' }), ['run', '--resume', 'r1', '/reply', '--automation', 'reply', '--plugin', 'github-auto-reply'])
    // The images a text goes with, each by its name in the image store: one flag apiece.
    const images = [`${'a'.repeat(64)}.png`, `${'b'.repeat(64)}.jpg`]
    assert.deepEqual(resumeArgs({ id: 'r1', text: 'and these?', images }), ['run', '--resume', 'r1', 'and these?', '--image', images[0], '--image', images[1]])
    assert.deepEqual(runArgs({ id: 'r1', prompt: 'what does it say?', images }), ['run', 'what does it say?', '--id', 'r1', '--image', images[0], '--image', images[1]])
    // And the files, each by its name in the file store.
    const files = [`${'c'.repeat(64)}/spec.pdf`]
    assert.deepEqual(resumeArgs({ id: 'r1', text: 'and this?', images, files }), ['run', '--resume', 'r1', 'and this?', '--image', images[0], '--image', images[1], '--file', files[0]])
    assert.deepEqual(runArgs({ id: 'r1', prompt: 'read it', files }), ['run', 'read it', '--id', 'r1', '--file', files[0]])
  } finally {
    await removeRepo(repo)
  }
})

test('run --detach on Codex: the spawned session names Codex, no model unless one is given, and its follow-up', async () => {
  const repo = await testRepo()
  try {
    const spawned: unknown[] = []
    const started = await detachSession(repo, { prompt: '/work-queue', driver: 'codex', now: () => NOW }, { spawn: async (_repo, session) => { spawned.push(session) } })
    assert.deepEqual(started, { id: '2026-09-17T20-00-00-000Z' })
    assert.deepEqual(spawned, [{ id: started.id, prompt: '/work-queue', mark: true, driver: 'codex' }])
    const modelled: unknown[] = []
    await detachSession(repo, { prompt: '/work-queue', driver: 'codex', model: 'gpt-5', now: () => new Date(NOW.getTime() + 1000) }, { spawn: async (_repo, session) => { modelled.push(session) } })
    assert.deepEqual(modelled, [{ id: '2026-09-17T20-00-01-000Z', prompt: '/work-queue', driver: 'codex', model: 'gpt-5', mark: true }], 'a model given by hand is passed on')
    const levelled: unknown[] = []
    const withLevel = await detachSession(repo, { prompt: 'Fix the typo', publish: 'merge', now: () => new Date(NOW.getTime() + 3000) }, { spawn: async (_repo, session) => { levelled.push(session) } })
    assert.deepEqual(levelled, [{ id: withLevel.id, prompt: 'Fix the typo', mark: true, publish: 'merge' }], 'the publish level a person picked reaches the session')
    const handed: unknown[] = []
    const withText = await detachSession(repo, { prompt: '/answer-comments', attached: 'Found:\n[1]', now: () => new Date(NOW.getTime() + 4000) }, { spawn: async (_repo, session) => { handed.push(session) } })
    assert.deepEqual(handed, [{ id: withText.id, prompt: '/answer-comments', mark: true, attached: 'Found:\n[1]' }], 'a text attached to the prompt reaches the session')
  } finally {
    await removeRepo(repo)
  }
})

test("a session's driver is its agent provider's own, built with the session's id in its environment and this computer's setup parts as they are", () => {
  const personal = { memory: true, connectors: false, skills: false }
  const codex = testAgent('codex', { accounts: 'codex' })
  driverFor(codex, 'session-1', personal)
  assert.equal(codex.built[0]?.env['OPENAGENT_SESSION_ID'], 'session-1')
  assert.deepEqual(codex.built[0]?.personal, personal)
  assert.ok(codex.built[0]?.accounts, 'its turns go on its list of accounts')
  // A session that only names a session is for no session's agent.
  driverFor(codex, undefined, personal)
  assert.equal(codex.built[1]?.env['OPENAGENT_SESSION_ID'], undefined)
  // An agent with no list of accounts runs on its own login.
  const own = testAgent('own')
  driverFor(own, 'session-1', personal)
  assert.equal(own.built[0]?.accounts, undefined)
})

test("a session's agent gets none of the picks its process was started with: a dashboard it starts in its copy runs on its own, and continues its sessions", () => {
  const picks = { [ACCOUNT_ENV]: 'Dani', [GIT_ACCOUNT_ENV]: 'octo-agent', [PROFILE_ENV]: 'p1', [PLUGINS_WITHOUT_ENV]: 'discord', [PROJECT_SKILLS_ENV]: 'all', [INSTALLED_SKILLS_ENV]: 'style:on', [NAME_FILE_ENV]: '/tmp/name.json' }
  const before = Object.fromEntries(Object.keys(picks).map(name => [name, process.env[name]]))
  Object.assign(process.env, picks)
  try {
    const codex = testAgent('codex', { accounts: 'codex' })
    driverFor(codex, 'session-1', { memory: true, connectors: true, skills: true })
    const env = codex.built[0]!.env
    assert.deepEqual(Object.keys(picks).filter(name => env[name] !== undefined), [])
    assert.equal(env['OPENAGENT_SESSION_ID'], 'session-1', 'the session its claims name')
    assert.equal(env['PATH'], process.env['PATH'], 'the rest of the environment as it is')
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('a session goes on its accounts, starting on the one whoever started it named, on Claude and on Codex alike', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'runner-accounts-'))
  // The person's own login is there, in the environment: without one, a session takes the added accounts.
  const env = { XDG_CONFIG_HOME: dir, CLAUDE_CODE_OAUTH_TOKEN: 'own', CODEX_API_KEY: 'own' }
  for (const agent of ['claude', 'codex'] as const) {
    addAccount('Dani', 'x', accountsPath(agent, env))
    addAccount('Rom', 'y', accountsPath(agent, env))
  }
  /** The account a turn of the driver the agent was built last is run on, in this test's lists. */
  const takes = async (agent: ReturnType<typeof testAgent>): Promise<string> => {
    let on = ''
    const rotation: AccountRotation | undefined = agent.built.at(-1)?.accounts
    assert.ok(rotation)
    await rotation.turn(env, {
      current: {},
      text: 'go',
      opts: {},
      emit: () => {},
      stopped: () => false,
      continueFrom: () => {},
      run: async account => {
        on = account.name
        return { turn: { text: '', agentProviderSessionId: 's' } as DriverTurn, limited: false }
      },
    })
    return on
  }
  const personal = { memory: true, connectors: true, skills: true }
  const codex = testAgent('codex', { accounts: 'codex' })
  const claude = testAgent('claude-code', { accounts: 'claude' })
  const on = async (agent: ReturnType<typeof testAgent>, profiled?: string): Promise<string> => {
    driverFor(agent, 'session-1', personal, undefined, undefined, profiled)
    return takes(agent)
  }
  const before = process.env[ACCOUNT_ENV]
  try {
    delete process.env[ACCOUNT_ENV]
    assert.equal(await on(codex), 'This computer')
    assert.equal(await on(claude), 'This computer')
    process.env[ACCOUNT_ENV] = ' Dani '
    assert.equal(await on(codex), 'Dani')
    assert.equal(await on(claude), 'Dani')
    // Set to nothing, `Automatic`: its profile's is not taken either.
    process.env[ACCOUNT_ENV] = ''
    assert.equal(await on(codex, 'Dani'), 'This computer')
    delete process.env[ACCOUNT_ENV]
    assert.equal(await on(codex, 'Dani'), 'Dani')
  } finally {
    if (before === undefined) delete process.env[ACCOUNT_ENV]
    else process.env[ACCOUNT_ENV] = before
    await rm(dir, { recursive: true, force: true })
  }
})

test('a resumed session continues on the tool its record names, and a Codex run with no model resumes with none', async () => {
  const repo = await testRepo()
  try {
    const started: Array<{ session: FakeAgentProviderSession; token?: string }> = []
    const codex = (turn: string): Driver => ({
      id: 'codex',
      namingModel: 'gpt-5.6-luna',
      start: async opts => {
        const session = await new FakeDriver({ turns: [{ text: turn }], agentProviderSessionId: 's-codex' }).start(opts)
        // The session that names the session is its own, on the small model (`title.ts`): not one of
        // the session's own, so it is not counted here.
        if (opts.system !== TITLE_SYSTEM) started.push({ session, ...(opts.env?.['GH_TOKEN'] !== undefined ? { token: opts.env['GH_TOKEN'] } : {}) })
        return session
      },
    })
    // The session is on a profile, kept with the person through the store: the record keeps its id, and the resume goes on with its accounts as this computer has them.
    const home = await mkdtemp(join(tmpdir(), 'runner-profile-'))
    const homeBefore = process.env.XDG_CONFIG_HOME
    process.env.XDG_CONFIG_HOME = home
    try {
      await settingsIn(localStore()).set(PROFILES, [{ id: 'reviewer', name: 'Reviewer', options: { github: { account: 'octo-one' }, 'agent-driver': { claude: ['Dani', 'Nobody'] } } }])
      addAccount('Dani', 'x', accountsPath('claude'))
      // The computer's own account at GitHub is another one by the time the session resumes.
      const accounts = fakeAccounts({ 'octo-computer': { GH_TOKEN: 'tok-computer' }, 'octo-one': { GH_TOKEN: 'tok-one' } })
      const through = testSession({ accounts })
      const first = await runSession(repo, { prompt: 'Read the docs', driver: codex('Read.'), host: 'this-box', pid: 4242, now: () => NOW, ...through, gitAccount: 'octo-one', profile: 'reviewer', pluginsWithout: ['ask'], projectSkills: 'none' })
      assert.equal(first.status, 'done')
      assert.equal((await findSession(repo, first.id))?.caller?.['profile'], 'reviewer')
      assert.deepEqual((await findSession(repo, first.id))?.caller?.['pluginsWithout'], ['ask'], "the session's picks are on the record")
      assert.equal((await findSession(repo, first.id))?.caller?.['projectSkills'], 'none')
      const asked: string[] = []
      const second = await resumeProject(repo, { id: first.id, text: 'And the tests?' }, { driverFor: (agent, _id, setup, only) => { asked.push(`${agent.id} ${JSON.stringify(setup)} ${JSON.stringify(only)}`); return codex('Read too.') }, ...through })
      assert.equal(second.status, 'done')
      assert.deepEqual(asked, ['codex {"memory":true,"connectors":true,"skills":true} undefined'], "no config on this computer: the session loads the person's setup, on every Codex account this computer has: the profile names only Claude accounts")
      assert.deepEqual(accounts.workedAs, ['octo-one', 'octo-one'], 'the resume goes on as the account the record names, not whatever the computer\'s pick is by then')
      assert.equal((await findSession(repo, first.id))?.caller?.['gitAccount'], 'octo-one')
      assert.equal((await findSession(repo, first.id))?.caller?.['profile'], 'reviewer', 'the profile stays on the record')
      assert.deepEqual((await findSession(repo, first.id))?.caller?.['pluginsWithout'], ['ask'], 'and so do the picks')
      assert.equal((await findSession(repo, first.id))?.caller?.['projectSkills'], 'none')
    } finally {
      if (homeBefore === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = homeBefore
      await rm(home, { recursive: true, force: true })
    }
    const startedWith = started.map(({ session, token }) => ({ ...(session.sent[0]?.model !== undefined ? { model: session.sent[0].model } : {}), ...(token !== undefined ? { token } : {}) }))
    assert.deepEqual(startedWith, [{ token: 'tok-one' }, { token: 'tok-one' }], 'no model named at the start nor at the resume: Codex runs on its own default')
  } finally {
    await removeRepo(repo)
  }
})

test("on a computer shared by a team, a continued session has its person's role as the team list has it now: its steps, its accounts, its commands and its record", async () => {
  const repo = await testRepo()
  const home = await mkdtemp(join(tmpdir(), 'runner-team-'))
  const before = { home: process.env.XDG_CONFIG_HOME, caller: process.env[CALLER_ENV] }
  process.env.XDG_CONFIG_HOME = home
  try {
    const seen: (TeamCaller | undefined)[] = []
    const looking = { name: 'looking', sessions: { beforeAgent: (ctx: SessionContext) => void seen.push(ctx.options.caller) } }
    const through = testSession({ also: [looking] })
    const codex = (): Driver => ({ id: 'codex', start: opts => new FakeDriver({ turns: [{ text: 'Read.' }], agentProviderSessionId: 's-codex' }).start(opts) })
    const rom = { login: 'brillout', id: 1, name: 'Rom' }
    const teamIs = (owner: boolean) => writeFile(teamPath(process.env), JSON.stringify({ on: true, owner: { login: 'suleimansh', id: 2 }, members: [{ login: 'brillout', added: NOW.toISOString(), person: rom, ...(owner ? { owner: true } : {}) }], sessions: [] }))
    const member: TeamCaller = { ...rom, owner: false, owners: ['suleimansh'] }
    const owner: TeamCaller = { ...rom, owner: true, owners: ['suleimansh', 'brillout'] }
    const first = await runSession(repo, { prompt: 'Read the docs', driver: codex(), host: 'this-box', pid: 4242, now: () => NOW, ...through, startedFor: member })
    for (const now of [owner, member]) {
      await teamIs(now.owner)
      let driven: TeamCaller | undefined
      await resumeProject(repo, { id: first.id, text: 'Go on.' }, { driverFor: (_agent, _id, _setup, _only, caller) => ((driven = caller), codex()), ...through })
      assert.deepEqual([driven, callerFromEnv(), seen.at(-1), runnerMark((await findSession(repo, first.id))!)?.startedFor], [now, now, now, now])
    }
  } finally {
    for (const [name, value] of [['XDG_CONFIG_HOME', before.home], [CALLER_ENV, before.caller]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await rm(home, { recursive: true, force: true })
    await removeRepo(repo)
  }
})

test("a session goes without the plugins its profile leaves out, where the session picked none; the session's pick goes over them, none of them too; another module's slice of the profile reaches the session", async () => {
  const repo = await testRepo()
  const settings = settingsIn(localStore())
  try {
    // `looking` stands for any module whose control put a slice in the profile.
    const quiet = { plugins: { without: ['logs'] }, looking: { note: 'quiet' } } as SessionOptions
    await settings.set(PROFILES, [{ id: 'quiet', name: 'Quiet', options: quiet }])
    const seen: { without: readonly string[] | undefined; skills: string[]; note: string | undefined }[] = []
    const noteOf = (ctx: SessionContext): string | undefined => (ctx.options as Record<string, { note?: string } | undefined>)['looking']?.note
    const looking = { name: 'looking', sessions: { beforeAgent: async (ctx: SessionContext) => void seen.push({ without: ctx.options.plugins?.without, skills: await readdir(join(copyPath(repo, ctx.id), '.claude', 'skills')), note: noteOf(ctx) }) } }
    const through = testSession({ also: [looking] })
    const codex = (): Driver => ({ id: 'codex', namingModel: 'gpt-5.6-luna', start: opts => new FakeDriver({ turns: [{ text: 'Read.' }], agentProviderSessionId: 's-codex' }).start(opts) })
    // Started as `runProject` starts it, on the profile's options as the store keeps them.
    const run = (at: number, picks: { pluginsWithout?: string[] }) =>
      runSession(repo, { prompt: 'Read the docs', driver: codex(), host: 'this-box', pid: 4242, now: () => new Date(NOW.getTime() + at), ...through, profile: 'quiet', profileOptions: quiet, ...picks })
    const onProfile = await run(0, {})
    const none = await run(1000, { pluginsWithout: [] })
    const ask = await run(2000, { pluginsWithout: ['ask'] })
    // A resume reads the profile its record names through the store.
    await resumeProject(repo, { id: onProfile.id, text: 'And the tests?' }, { driverFor: codex, ...through })
    assert.deepEqual(
      seen.map(({ without, skills, note }) => ({ without, logs: skills.includes('logs'), ask: skills.includes('ask'), note })),
      [
        { without: ['logs'], logs: false, ask: true, note: 'quiet' },
        { without: [], logs: true, ask: true, note: 'quiet' },
        { without: ['ask'], logs: true, ask: false, note: 'quiet' },
        { without: ['logs'], logs: false, ask: true, note: 'quiet' },
      ],
    )
    assert.equal((await findSession(repo, onProfile.id))?.caller?.['pluginsWithout'], undefined, "the profile's, not the session's: its record names no pick")
    assert.deepEqual((await findSession(repo, none.id))?.caller?.['pluginsWithout'], [], 'the pick of none is on the record')
    assert.deepEqual((await findSession(repo, ask.id))?.caller?.['pluginsWithout'], ['ask'])
  } finally {
    await settings.set(PROFILES, [])
    await removeRepo(repo)
  }
})

test("a session starts with its profile's context and repos, Default's for what its profile leaves out, and they stay on its record; what the session picked goes over them, no repo at all too (#3072)", async () => {
  const [repo, notes, blog] = [await testRepo(), await testRepo(), await testRepo()]
  const settings = settingsIn(localStore())
  try {
    const from = (folder: string, name: string) => ({ name, from: folder })
    await settings.set(PROFILES, [
      // A repo this computer has not is no reason not to start: it goes without; the project's own is its copy.
      { id: 'default', name: 'Default', options: { 'agent-driver': { driver: 'scripted', context: 'full' }, 'git-branches': { repos: [from(notes, 'notes'), from('/nowhere/gone', 'gone'), from(repo, 'own')] } } },
      { id: 'blog', name: 'Blog', options: { 'git-branches': { repos: [from(blog, 'blog')] } } },
    ])
    const scripted: AgentProvider = { ...testAgent('scripted'), driver: () => new FakeDriver({ turns: [{ text: 'Read.' }], agentProviderSessionId: 's-1' }) }
    const through = testSession({ also: [defineModule<SessionPlugin>({ name: 'scripted', sessions: { agents: [scripted] } })] })
    const run = async (picks: Partial<Parameters<typeof runProject>[1]>) => {
      const { id } = await runProject(repo, { prompt: 'Read the docs', driver: 'scripted', ...picks }, through)
      const { context, repos } = runnerMark((await findSession(repo, id))!) ?? {}
      return [context, repos?.map(one => one.name) ?? []]
    }
    assert.deepEqual(await run({}), ['full', ['notes']])
    assert.deepEqual(await run({ profile: 'blog' }), ['full', ['blog']])
    assert.deepEqual(await run({ context: 200_000, repos: [] }), [200_000, []])
    assert.deepEqual(await run({ repos: [from(blog, 'blog')] }), ['full', ['blog']])
    // An agent that takes no cap holds the full window, whatever was picked: its record says what the session got.
    const uncapped: AgentProvider = { ...testAgent('uncapped'), driver: () => Object.assign(new FakeDriver({ turns: [{ text: 'Read.' }], agentProviderSessionId: 's-2' }), { fullWindowOnly: true }) }
    const { id } = await runProject(repo, { prompt: 'Read the docs', driver: 'uncapped', context: 200_000 }, testSession({ also: [defineModule<SessionPlugin>({ name: 'uncapped', sessions: { agents: [uncapped] } })] }))
    assert.equal(runnerMark((await findSession(repo, id))!)?.context, 'full')
  } finally {
    await settings.set(PROFILES, [])
    await Promise.all([repo, notes, blog].map(removeRepo))
  }
})

test('a spawned session is told its tool, and its model only when it has one', () => {
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', model: 'opus' }), ['run', '/work-queue', '--id', 'r1', '--model', 'opus'])
  // No repo at all is said: the ones of its profile are left out.
  assert.deepEqual(runArgs({ id: 'r1', prompt: 'x', repos: [] }), ['run', 'x', '--id', 'r1', '--repos='])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', driver: 'codex' }), ['run', '/work-queue', '--id', 'r1', '--driver', 'codex'])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/reply', for: 'https://x/issues/5', automation: 'reply', calledBy: 'rom' }), ['run', '/reply', '--id', 'r1', '--for', 'https://x/issues/5', '--automation', 'reply', '--called-by', 'rom'])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', prBase: 'login-page' }), ['run', '/work-queue', '--id', 'r1', '--pr-base', 'login-page'])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', publish: 'merge' }), ['run', '/work-queue', '--id', 'r1', '--publish', 'merge'])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', mark: true }), ['run', '/work-queue', '--id', 'r1', '--mark'])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', startedAt: '2026-10-09T10:00:00.000Z' }), ['run', '/work-queue', '--id', 'r1', '--started', '2026-10-09T10:00:00.000Z'])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', publish: 'commit', attached: 'Found:\n["one entry"]' }), ['run', '/work-queue', '--id', 'r1', '--publish', 'commit', '--attach=Found:\n["one entry"]'])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', attached: '- one entry' }), ['run', '/work-queue', '--id', 'r1', '--attach=- one entry'], 'a text that opens with a dash stays the flag\'s own text')
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/work-queue', task: '- one entry' }), ['run', '/work-queue', '--id', 'r1', '--task=- one entry'], 'so does the task it is started for')
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/plan-tickets', items: ['tickets/a.md', '- b'] }), ['run', '/plan-tickets', '--id', 'r1', '--item=tickets/a.md', '--item=- b'], 'and each item its command works on')
  assert.deepEqual(runArgs({ id: 'r1', prompt: 'Do task one', base: 'agent-p1' }), ['run', 'Do task one', '--id', 'r1', '--base', 'agent-p1'])
  assert.deepEqual(runArgs({ id: 'r1', prompt: '/reply', branch: 'dark-mode', for: 'https://github.com/o/r/pull/6' }), ['run', '/reply', '--id', 'r1', '--branch', 'dark-mode', '--for', 'https://github.com/o/r/pull/6'])
})

test("ready to run: what the session's agent provider says, asked with this computer's setup parts and whether an account was added to its own list", async () => {
  const repo = await testRepo()
  const config = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = join(repo, 'config')
  try {
    const signedOut = { problems: ['`claude` is signed out: run `claude auth login`'], warnings: [] }
    const claude = testAgent('claude-code', { accounts: 'claude', ready: asked => (asked.addedAccount ? { problems: [], warnings: [], ownSignedOut: true } : signedOut) })
    const codex = testAgent('codex', { accounts: 'codex' })
    const plugins = fakePlugins<SessionPlugin>({ sessions: { agents: [claude, codex] } })
    assert.deepEqual(await readyToRun(plugins, repo, 'claude-code'), signedOut)
    addAccount('Dani', 'sk-ant-oat01-dani', accountsPath('claude'))
    assert.deepEqual(await readyToRun(plugins, repo, 'claude-code'), { problems: [], warnings: [], ownSignedOut: true })
    await readyToRun(plugins, repo, 'codex')
    assert.deepEqual(claude.asked.map(asked => asked.addedAccount), [false, true])
    assert.deepEqual(codex.asked.map(asked => asked.addedAccount), [false], "each agent's own list: a Claude account is none of Codex's")
    assert.deepEqual(claude.asked[0]?.personal, { memory: true, connectors: true, skills: true }, "no config on this computer: the person's own setup")
    await mkdir(join(repo, '.agent-runner'), { recursive: true })
    await writeFile(join(repo, '.agent-runner', 'config.yml'), 'personal:\n  skills: off\n')
    await readyToRun(plugins, repo, 'codex')
    assert.equal(codex.asked[1]?.personal.skills, false, "this computer's config turns a part off")
  } finally {
    if (config === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = config
    await removeRepo(repo)
  }
})

test("ready to run: an agent profile that ticks only accounts this computer does not have is refused, naming them and the profile; one it has, another agent's, and none ticked go", async () => {
  const repo = await testRepo()
  const config = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = join(repo, 'config')
  try {
    addAccount('Ada', 'sk-ant-oat01-ada', accountsPath('claude'))
    const plugins = fakePlugins<SessionPlugin>({ sessions: { agents: [testAgent('claude-code', { accounts: 'claude' }), testAgent('codex', { accounts: 'codex' })] } })
    const settings = settingsIn(localStore())
    await settings.set(PROFILES, [
      { id: 'reviewer', name: 'Reviewer', options: { 'agent-driver': { claude: ['Dani', 'Rom'] } } },
      { id: 'writer', name: 'Writer', options: { 'agent-driver': { claude: ['Dani', 'Ada'] } } },
    ])
    const problems = async (driver: string, profile?: string) => (await readyToRun(plugins, repo, driver, { on: { profile, settings } })).problems
    assert.deepEqual(await problems('claude-code', 'reviewer'), ['This computer has none of the claude accounts ticked in the agent profile Reviewer: Dani, Rom. Tick one it has in Settings › Agent profiles.'])
    assert.deepEqual([await problems('codex', 'reviewer'), await problems('claude-code', 'writer'), await problems('claude-code')], [[], [], []])
    assert.deepEqual((await readyToRun(plugins, repo, 'claude-code')).problems, [], 'no session named: its profile is not asked about')
  } finally {
    if (config === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = config
    await removeRepo(repo)
  }
})

test('ready to run on an agent provider the distribution does not have is refused, naming the ones it has', async () => {
  const repo = await testRepo()
  try {
    const plugins = fakePlugins<SessionPlugin>({ sessions: { agents: [testAgent('claude-code'), testAgent('codex')] } })
    await assert.rejects(readyToRun(plugins, repo, 'cursor'), /No agent provider is named cursor: the agent providers are claude-code and codex\./)
  } finally {
    await removeRepo(repo)
  }
})

test('ready to run: the computer\u2019s account at the git host, or the one picked for the session; no account, or one the git host cannot give, stops the session before it starts', async () => {
  const repo = await testRepo()
  try {
    const agent = testAgent('claude-code', { accounts: 'claude' })
    const asked: (string | undefined)[] = []
    const on = (runAs: NonNullable<AccountAccess['runAs']>) => fakePlugins<SessionPlugin & GitPlugin>({ sessions: { agents: [agent] }, git: { accounts: { runAs } } })
    const plugins = on(async (_dir, user) => {
      asked.push(user)
      return user === 'stranger' ? { ok: false, error: 'gh knows no account stranger' } : { ok: true, env: { GH_TOKEN: `tok-${user ?? 'computer'}` }, login: user ?? 'computer-login' }
    })
    assert.deepEqual(await readyToRun(plugins, repo, 'claude-code'), { problems: [], warnings: [] })
    assert.deepEqual(asked, [undefined], 'no account named: the computer\u2019s is asked for')
    // OpenAgent has no account there: refused, in the git host's words, never the person's own login.
    const none = on(async () => ({ ok: false, error: "OpenAgent has no GitHub account: add one in OpenAgent's Settings › Accounts" }))
    assert.deepEqual((await readyToRun(none, repo, 'claude-code')).problems, ["OpenAgent has no GitHub account: add one in OpenAgent's Settings › Accounts"])

    // The account picked for this session: asked for by its login.
    assert.deepEqual(await readyToRun(plugins, repo, 'claude-code', { login: 'octo-agent' }), { problems: [], warnings: [] })
    assert.deepEqual(asked, [undefined, 'octo-agent'])

    // One this computer cannot use stops the session, naming it.
    const out = await readyToRun(plugins, repo, 'claude-code', { login: 'stranger' })
    assert.match(out.problems[0]!, /works as @stranger at the git host.*gh knows no account stranger/)
  } finally {
    await removeRepo(repo)
  }
})

// #2758: a watcher spawned every session with --called-by and no --automation; each process refused it at
// once, on its stderr alone, and the watcher counted the call as answered.

test("a start whose command line the session refuses is refused at once, in the starter, and nothing is spawned", async () => {
  const repo = await testRepo()
  try {
    await assert.rejects(startSession(repo, { id: 'r1', prompt: '/reply', for: 'https://github.com/o/r/issues/58', calledBy: 'rom', mark: true }), /--called-by names, with --automation, the username on the git host whose words called for the session/)
    await assert.rejects(startResume(repo, { id: 'r1', text: 'and the docs', calledBy: 'rom' }), /--called-by names, with --automation/)
    assert.equal(await lockHolder(repo, 'r1', isPidAlive), undefined, 'no lock is left behind')
    await assert.rejects(access(sessionStderrPath(repo, 'r1')), 'no process was spawned')
  } finally {
    await removeRepo(repo)
  }
})

test("a start whose session's process ended before it took the session is refused with what the process said; it is no session", async () => {
  const repo = await testRepo()
  try {
    // A line every session takes, in a process handed no distribution: the real agent-runner refuses it as it reads it.
    await assert.rejects(startSession(repo, { id: 'r1', prompt: '/reply', for: 'https://github.com/o/r/issues/58', automation: 'reply', calledBy: 'rom', mark: true }, { pollMs: 20 }), /the session's process ended before the session started: no distribution was handed down to this process/)
    assert.equal(await findSession(repo, 'r1'), undefined)
    assert.equal(await lockHolder(repo, 'r1', isPidAlive), undefined)
  } finally {
    await removeRepo(repo)
  }
})
