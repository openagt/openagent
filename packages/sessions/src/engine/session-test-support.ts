// What the session tests share: a fixed clock, fake git hosts and the fake agents a session is started with.
import { rmSync } from 'node:fs'
import { copyPath } from '../folder/own-folder.js'
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeDriver, promptSent, type FakeAgentProviderSession, type AgentLogins, type DriverModel, type DriverReadiness, type Question, type AgentProvider, type AgentProviderOptions, type AgentProviderReadyOptions, type Driver, type AgentProviderSession, type DriverStartOptions } from '@openagt/agent-driver'
import { createPlugins, defineModule, type DistributionEntry, type ModuleDefinition } from '@openagt/plugins'
import { fakePlugins } from '@openagt/plugins/testing'
import type { PullRequest } from '../pull-request.js'
import { excludeFromGit, type GitRunner } from '@openagt/git'
import type { SessionContext, SessionFolder, SessionPlugin } from '../plugin.js'
import type { SessionDeps } from './leg.js'
import { sessionsWith } from './module.js'
import { git } from './test-repo.js'

export const NOW = new Date('2026-09-16T14:01:00.000Z')

/** What a session asks of its git host, as a test stands in for it: the pull request a branch has. */
export interface GitHost {
  requestOfBranch(dir: string, branch: string): Promise<PullRequest | undefined>
}

/** A git host with no pull request for any branch: what a session whose agent opened none reads. */
export const noGitHost: GitHost = { requestOfBranch: async () => undefined }

/**
 * A git host holding one pull request for one branch, once the agent has opened it (`open()`): read
 * back by the session. Every call is kept.
 */
export function fakeGitHost(branch: string, hook?: () => Promise<void>): GitHost & { open(): void; calls: string[][] } {
  let opened = false
  const calls: string[][] = []
  return {
    calls,
    open: () => (opened = true),
    requestOfBranch: async (_repo, asked) => {
      calls.push(['requests', asked])
      await hook?.()
      return opened && asked === branch ? { number: 12, url: 'https://example.com/x/y/pull/12' } : undefined
    },
  }
}

/** A fake session with something done before each prompt, handed the prompt as the agent is sent it, the attached text and the added sentence after it: the spread of a class instance loses its methods, so the wrapper is explicit. */
export function wrap(fake: FakeAgentProviderSession, before: (text: string) => Promise<void>): AgentProviderSession & { prompts: string[] } {
  return {
    id: fake.id,
    cwd: fake.cwd,
    prompts: fake.prompts,
    ...(fake.log ? { log: fake.log } : {}),
    prompt: async (text, opts) => {
      await before(promptSent(text, opts ?? {}))
      return fake.prompt(text, opts)
    },
    dispose: () => fake.dispose(),
  }
}

/** The question the tests' agents end a turn on, in the block ask's skill teaches. */
export const QUESTION = 'Plan written.\n\n```await-choices\n{ "title": "Ship it?", "options": [{ "label": "Approve" }, { "label": "Decline", "stop": true }], "recommended": "Approve" }\n```\n'

/** {@link QUESTION} as ask reads it. */
const SHIP_IT: Question = { title: 'Ship it?', options: [{ id: 'opt:0', label: 'Approve' }, { id: 'opt:1', label: 'Decline', stop: true }], recommended: 'opt:0' }

/** An agent that commits one file on a branch it names itself, the way a real one does. */
export function committingDriver(): Driver {
  return {
    id: 'fake',
    start: async (opts: DriverStartOptions): Promise<AgentProviderSession> => {
      const fake = await new FakeDriver({
        respond: () => ({ text: 'Fixed it and committed.', usage: { costUsd: 0.5, inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheCreationTokens: 0 } }),
        agentProviderSessionId: 's-1',
        model: 'claude-opus-5-5',
      }).start(opts)
      return wrap(fake, async () => {
        await git(['config', 'user.email', 'agent@example.com'], opts.cwd)
        await git(['config', 'user.name', 'agent'], opts.cwd)
        await git(['branch', '-m', 'agent-fix-it'], opts.cwd)
        await writeFile(join(opts.cwd, 'fixed.txt'), 'fixed\n')
        await git(['add', '-A'], opts.cwd)
        await git(['commit', '-q', '-m', 'Fix it'], opts.cwd)
      })
    },
  }
}

/** A clock a minute on at every reading: two sessions of one process get two ids. */
export function ticking(): () => Date {
  let minutes = 0
  return () => new Date(NOW.getTime() + minutes++ * 60_000)
}

/** An agent that commits a file on the branch it names, pushes it and opens its pull request, the way the skills say; it notes the prompt it was given. */
export function publishingDriver(gitHost: ReturnType<typeof fakeGitHost>, seen: { prompt?: string }): Driver {
  return {
    id: 'fake',
    start: async (opts: DriverStartOptions): Promise<AgentProviderSession> => {
      const fake = await new FakeDriver({ turns: [{ text: 'Fixed it and published.' }], agentProviderSessionId: 's-1' }).start(opts)
      return wrap(fake, async text => {
        seen.prompt = text
        await git(['config', 'user.email', 'agent@example.com'], opts.cwd)
        await git(['config', 'user.name', 'agent'], opts.cwd)
        await git(['branch', '-m', 'agent-fix-it'], opts.cwd)
        await writeFile(join(opts.cwd, 'fixed.txt'), 'fixed\n')
        await git(['add', '-A'], opts.cwd)
        await git(['commit', '-q', '-m', 'Fix it'], opts.cwd)
        await git(['push', '-q', 'origin', 'HEAD'], opts.cwd)
        gitHost.open()
      })
    },
  }
}

const noneMade = async (): Promise<never> => {
  throw new Error('no copy is made in this test')
}

/** What makes copies (`sessions.folder`), there for a test that makes none. */
export const noFolder: SessionFolder = { make: noneMade, nameRepos: noneMade, addRepos: noneMade, foundRepos: noneMade, release: noneMade, remove: noneMade }

/** OpenAgent's accounts at a test's git host, by login, each with the environment a session works as it with; the first is the one sessions use. Each account worked as is kept. */
export interface GitHostAccounts {
  accounts: Record<string, Record<string, string>>
  workedAs: string[]
}

export const fakeAccounts = (accounts: GitHostAccounts['accounts']): GitHostAccounts => ({ accounts, workedAs: [] })

/**
 * A git host's module, as github is one: the session works as one of `accounts`, as none without them, and the pull request
 * of its branch is read back, one it had before kept among the earlier ones.
 */
function gitHostModule(gitHost: GitHost, at?: GitHostAccounts): ModuleDefinition {
  return defineModule<SessionPlugin>({
    name: 'git-host',
    sessions: {
      start(ctx) {
        if (!at) return
        const login = ctx.options.github?.account ?? Object.keys(at.accounts)[0] ?? ''
        const env = at.accounts[login]
        if (env === undefined) throw new Error(`OpenAgent has no account ${login}`.trim())
        at.workedAs.push(login)
        Object.assign(ctx.env, env)
        ctx.facts.github = { ...ctx.facts.github, account: login }
      },
      async afterAgent(ctx) {
        const branch = ctx.facts['git-branches']?.branch
        if (branch === undefined || !ctx.project) return
        const pr = await gitHost.requestOfBranch(ctx.project.dir, branch)
        const { pr: before, earlierPrs = [], ...facts } = ctx.facts.github ?? {}
        const now = pr ?? before
        const earlier = [...earlierPrs, ...(before ? [before] : [])].filter(one => one.url !== now?.url)
        ctx.facts.github = { ...facts, ...(now ? { pr: now } : {}), ...(earlierPrs.length > 0 || earlier.length > 0 ? { earlierPrs: earlier } : {}) }
      },
    },
  })
}

/**
 * Links the skill `name`, in the folder `dir`, in the session's own folder, hidden from git, as `@openagt/skills` does a module's: it builds on this package.
 */
export function linking(name: string, dir: string): (ctx: SessionContext) => Promise<void> {
  return async ({ id, project, workspace }) => {
    const own = project ? copyPath(project.dir, id) : workspace!
    for (const skills of ['.claude/skills', '.agents/skills']) {
      await mkdir(join(own, skills), { recursive: true })
      await symlink(dir, join(own, skills, name)).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'EEXIST') throw err
      })
      if (project) await excludeFromGit(project.dir, `/${skills}/${name}`)
    }
  }
}

/**
 * The plugins every test's session goes through, on as OpenAgent's distribution starts them: logs and
 * ask as a session has them, their skills and ask's step, which reads {@link QUESTION}. Stand-ins of the
 * tests' own, by the same names, since the real ones build on this package.
 */
const PLUGINS: DistributionEntry[] = await (async () => {
  const skills = await mkdtemp(join(tmpdir(), 'agent-driver-plugin-skills-'))
  process.once('exit', () => rmSync(skills, { recursive: true, force: true }))
  const skill = async (name: string): Promise<string> => {
    const dir = join(skills, name)
    await mkdir(dir)
    await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: The ${name} plugin's skill, as a session gets it.\n---\n`)
    return dir
  }
  const [logs, ask] = [await skill('logs'), await skill('ask')]
  return [
    { module: defineModule<SessionPlugin>({ name: 'logs', plugin: { scope: 'project' }, sessions: { afterFolder: linking('logs', logs) } }), on: true },
    {
      module: defineModule<SessionPlugin>({
        name: 'ask',
        plugin: { scope: 'project' },
        sessions: {
          afterFolder: linking('ask', ask),
          beforeAgent: ctx => void (ctx.asking = { questionIn: text => (text.includes(QUESTION.trim()) ? SHIP_IT : undefined) }),
        },
      }),
      on: true,
    },
  ]
})()

/** A list of accounts as a test's agent provider has one (`AgentProvider.accounts`): its own login there, and nothing else of it asked. */
export function testLogins(list: string): AgentLogins {
  const none = (): never => {
    throw new Error("these tests ask nothing of an agent's logins")
  }
  return { list, service: list, envLogins: [], installed: async () => true, ownLoginThere: () => true, whoIs: async () => ({}), signOut: none, signIn: none, isSignInCode: () => false, forget: none, usage: async () => undefined }
}

/**
 * An agent provider of the tests' own: `accounts` its list's name, `ready` its readiness,
 * `driver` the driver of each session (a {@link FakeDriver} saying `Done.` when absent), `models` what each
 * driver lists, and what it was built and asked with kept for a test to read.
 */
export function testAgent(
  id: string,
  opts: { accounts?: string; ready?: (asked: AgentProviderReadyOptions) => DriverReadiness; driver?: (built: AgentProviderOptions) => Driver; models?: () => Promise<DriverModel[]> } = {},
): AgentProvider & { built: AgentProviderOptions[]; asked: AgentProviderReadyOptions[] } {
  const built: AgentProviderOptions[] = []
  const asked: AgentProviderReadyOptions[] = []
  return {
    id,
    label: id,
    ...(opts.accounts !== undefined ? { accounts: testLogins(opts.accounts) } : {}),
    built,
    asked,
    ready: async readyOpts => {
      asked.push(readyOpts)
      return opts.ready?.(readyOpts) ?? { problems: [], warnings: [] }
    },
    driver: driverOpts => {
      built.push(driverOpts)
      const driver: Driver = opts.driver?.(driverOpts) ?? new FakeDriver({ turns: [{ text: 'Done.' }] })
      return opts.models ? Object.assign(driver, { listModels: opts.models }) : driver
    },
  }
}

/** The tests' agent providers: Claude Code's id first, the one a session names none on, then Codex's. */
const TEST_AGENTS: readonly AgentProvider[] = [testAgent('claude-code', { accounts: 'claude' }), testAgent('codex', { accounts: 'codex' })]

/** The modules of a test's session, as OpenAgent's distribution lists them, with a git host's, the plugins logs and ask, and any module of the test's own; the session is on one of `agents`. */
export function testModules(also: readonly ModuleDefinition[] = [], agents: readonly AgentProvider[] = TEST_AGENTS, host: ModuleDefinition = gitHostModule(noGitHost)): DistributionEntry[] {
  return [host, sessionsWith({ agents })].map((module): DistributionEntry => ({ module })).concat(PLUGINS, also.map(module => ({ module })))
}

/** What a test's session goes through (`SessionDeps`): its modules, those of `before` first, and what the test stands in for: its git host's pull requests and accounts, git. */
export function testSession(deps: { gitHost?: GitHost; git?: GitRunner; accounts?: GitHostAccounts; before?: readonly ModuleDefinition[]; also?: readonly ModuleDefinition[] } = {}): Pick<SessionDeps, 'plugins' | 'git'> {
  return {
    plugins: createPlugins((deps.before ?? []).map((module): DistributionEntry => ({ module })).concat(testModules(deps.also, undefined, gitHostModule(deps.gitHost ?? noGitHost, deps.accounts)))),
    ...(deps.git ? { git: deps.git } : {}),
  }
}
