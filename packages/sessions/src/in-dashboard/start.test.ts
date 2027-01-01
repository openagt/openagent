import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROFILES } from '../profiles-setting.js'
import type { SessionOptions } from '../session-options.js'
import type { SessionSummary } from '../session-summary.js'
import type { SessionToStart } from '../engine/host.js'
import type { RpcHost } from '@openagt/ui/rpc'
import { memorySettings } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { sessionSummary } from '../testing.js'
import { profileStart, projectRemote, startCheck, startPlace, startSession, type SessionStart } from './start.js'

// A session started from the dashboard: what this computer's sessions are asked with, for the picks made.

/** Starts kept as they were asked, each answered an id of its own. */
function starts(): { sessions: { start(request: SessionToStart): Promise<{ id: string }> }; asked: SessionToStart[] } {
  const asked: SessionToStart[] = []
  return { asked, sessions: { start: async request => ({ id: `session-${asked.push(request)}` }) } }
}

const NO_PROJECT: Partial<RpcHost> = { project: async () => undefined }

/** The options a start with `picks` asks for, in the project of `given`. */
async function optionsOf(picks: Omit<SessionStart, 'prompt'>, given: Partial<RpcHost> = {}): Promise<SessionOptions> {
  const { sessions, asked } = starts()
  assert.deepEqual(await startSession(sessions, rpcHost(given), { prompt: 'Fix it', ...picks }), { ok: true, sessionId: 'session-1' })
  return asked[0]!.options
}

test('a start hands on the trimmed prompt, the picks and the project, and answers the id of the session it began', async () => {
  const { sessions, asked } = starts()
  const agent = { driver: 'codex', model: 'gpt-5', effort: 'high' }
  assert.deepEqual(await startSession(sessions, rpcHost(), { prompt: '  /work-queue now \n', options: { 'agent-driver': agent } }), { ok: true, sessionId: 'session-1' })
  assert.deepEqual(asked, [{ project: { id: 'project', name: 'project', dir: '/work/project' }, prompt: '/work-queue now', options: { 'agent-driver': agent, 'git-branches': { worksIn: 'folder' } } }])
})

test('an image or a file alone is enough to start with (#3224); nothing at all is refused, and so are picks that read as none', async () => {
  const { sessions, asked } = starts()
  const image = `${'a'.repeat(64)}.png`
  assert.deepEqual(await startSession(sessions, rpcHost(), { prompt: ' ', images: [image] }), { ok: true, sessionId: 'session-1' })
  assert.deepEqual([asked[0]?.prompt, asked[0]?.images], ['', [image]])
  const refused = async (start: unknown) => {
    const said = await startSession(sessions, rpcHost(), start as SessionStart)
    return said.ok ? 'started' : said.error
  }
  assert.equal(await refused({ prompt: '   ' }), 'a prompt, an image or a file is required')
  assert.equal(await refused({}), 'a prompt, an image or a file is required')
  assert.equal(await refused({ prompt: 'x', options: ['vike'] }), 'The session options are one object per module.')
  assert.equal(await refused({ prompt: 'x', options: { publish: 2 } }), 'The session options are one object per module.')
  assert.equal(await refused({ prompt: 'x', title: '  ' }), 'A session is named in words.')
  assert.equal(await refused({ prompt: 'x', title: 7 }), 'A session is named in words.')
  assert.equal(asked.length, 1)
})

test('what the sessions refuse is said in their own words', async () => {
  const sessions = { start: async () => Promise.reject(new Error('Codex is not installed.')) }
  assert.deepEqual(await startSession(sessions, rpcHost(), { prompt: 'x' }), { ok: false, error: 'Codex is not installed.' })
})

test("a start that names its session (a ticket's Start work, by the ticket's title) hands that name on; one that names none leaves the naming to the sessions", async () => {
  const { sessions, asked } = starts()
  await startSession(sessions, rpcHost(), { prompt: 'Work on tickets/2026-12-09_session-leftovers-shown.md.', title: ' Sessions leave processes and files behind ' })
  await startSession(sessions, rpcHost(), { prompt: 'fix the login' })
  assert.equal(await (asked[0]?.title || undefined), 'Sessions leave processes and files behind')
  assert.equal(asked[1]?.title, undefined)
})

test("a session on a branch of its own commits with no pick, one in the project's folder is given no level, and so is one with Off picked", async () => {
  const folder = { 'git-branches': { worksIn: 'folder' } }
  assert.deepEqual(await optionsOf({ publish: 'merge' }), { publish: 'merge' }, 'the pick, on a branch of its own: the place a session told nothing gets')
  // No pick, here or in the profile: it works in the project's folder and leaves its changes there; on a branch of its own it starts at the commit, which pushes nothing.
  assert.deepEqual(await optionsOf({}), folder)
  assert.deepEqual(await optionsOf({ options: { 'git-branches': { worksIn: 'branch' } } }), { publish: 'commit' })
  // A level that publishes is never handed to a session in the project's folder: it would push the person's branch.
  assert.deepEqual(await optionsOf({ publish: 'pr', options: { 'git-branches': { worksIn: 'folder' } } }), folder)
  // Commit takes a branch of its own; the project's folder picked is the folder, with no level.
  assert.deepEqual(await optionsOf({ publish: 'commit' }), { publish: 'commit' })
  assert.deepEqual(await optionsOf({ publish: 'folder' }), folder)
  // Off is a pick: no level.
  assert.deepEqual(await optionsOf({ publish: 'nothing', options: { 'git-branches': { worksIn: 'branch' } } }), {})
  assert.deepEqual(await optionsOf({ publish: 'branch' }), { publish: 'branch' })
})

test('with no project the level is for the copies the session has and brings in: it goes as picked, else commit, and its git host account goes with it', async () => {
  const { sessions, asked } = starts()
  await startSession(sessions, rpcHost(NO_PROJECT), { prompt: 'Read the news' })
  assert.deepEqual(asked, [{ prompt: 'Read the news', options: { publish: 'commit' } }])
  assert.deepEqual(await optionsOf({ publish: 'pr' }, NO_PROJECT), { publish: 'pr' })
  assert.deepEqual(await optionsOf({ options: { github: { account: 'octo-agent' } } }, NO_PROJECT), { github: { account: 'octo-agent' }, publish: 'commit' })
})

test("a start that picks no level is at its profile's, Default's where it names none, which is what the launcher shows (#3072)", async () => {
  const settings = memorySettings()
  await settings.set(PROFILES, [
    { id: 'default', name: 'Default', options: { publish: 'pr', github: { account: 'octo' } } },
    { id: 'quiet', name: 'Quiet', options: { publish: 'nothing' } },
    { id: 'plain', name: 'Plain', options: {} },
  ])
  const level = async (picks: Omit<SessionStart, 'prompt'>, given: Partial<RpcHost> = {}) => (await optionsOf(picks, { settings, ...given })).publish
  assert.equal(await level({}), 'pr')
  assert.equal(await level({}, NO_PROJECT), 'pr', 'with no project too')
  assert.equal(await level({ publish: 'branch' }), 'branch', 'picked for the session')
  assert.equal(await level({ options: { profiles: { profile: 'quiet' } } }), undefined, 'Off, said by its profile')
  assert.equal(await level({ options: { profiles: { profile: 'plain' } } }), 'pr', 'a profile that says none is at Default’s')
  assert.deepEqual(await profileStart({ settings }, undefined), { publish: 'pr', github: { account: 'octo' } })
  assert.deepEqual(await profileStart({ settings }, 'quiet'), { publish: 'nothing', github: { account: 'octo' } })
})

test("the modules' picks go on as they are; who the session is for is the call's caller, never the page's word", async () => {
  const picks = { github: { account: 'octo-agent', prBase: 'develop' }, plugins: { without: ['ask', 'tickets'] }, skills: { project: ['deploy', 'lint'] } }
  assert.deepEqual(await optionsOf({ options: picks }), { ...picks, publish: 'commit' })
  const ada = { login: 'ada', owner: true, first: true as const, owners: ['ada'] }
  assert.deepEqual(await optionsOf({ options: { caller: { ...ada, login: 'eve' } } }, { caller: ada }), { publish: 'commit', caller: ada })
  assert.deepEqual(await optionsOf({ options: { caller: ada } }), { 'git-branches': { worksIn: 'folder' } })
})

test("where the project's next session works is read as the start decides it, with how many sessions are at work in the project's folder (#2963)", async () => {
  const inFolder: SessionOptions = { 'git-branches': { worksIn: 'folder' } }
  let listed: SessionSummary[] = []
  const sessions = { list: async () => listed }
  assert.deepEqual(await startPlace(sessions, rpcHost(), {}), { place: 'folder' })
  // One at work on a branch of its own, and one that ended in the folder, are in nobody's way.
  listed = [sessionSummary({ id: 'a', status: 'working' }), sessionSummary({ id: 'b', status: 'done', options: inFolder }), sessionSummary({ id: 'c', status: 'working', options: inFolder })]
  assert.deepEqual(await startPlace(sessions, rpcHost(), {}), { place: 'folder', others: 1 })
  assert.deepEqual(await startPlace(sessions, rpcHost(), { publish: 'pr' }), { place: 'branch', others: 1 })
  assert.deepEqual(await startPlace(sessions, rpcHost(), { publish: 'commit' }), { place: 'branch', others: 1 })
  assert.equal(await startPlace(sessions, rpcHost(NO_PROJECT), {}), null, 'a session with no project has a folder of its own')
})

test("the launcher's check is the sessions', for the agent picked; one that breaks is said, and stops nothing", async () => {
  const asked: unknown[] = []
  const signedOut = { problems: ['Claude Code is not signed in.'], warnings: [], fix: { kind: 'sign-in' as const, command: 'claude login', problem: 'Claude Code is not signed in.' } }
  const sessions = {
    check: async (request: Pick<SessionToStart, 'project' | 'options'>) => {
      asked.push([request.project?.dir, request.options])
      if (request.options['agent-driver']?.driver === 'codex') throw new Error('the check broke')
      return { ...signedOut, ownSignedOut: true as const }
    },
  }
  assert.deepEqual(await startCheck(sessions, rpcHost(), {}), signedOut)
  assert.deepEqual(await startCheck(sessions, rpcHost(), { options: { 'agent-driver': { driver: 'codex' } } }), { problems: [], warnings: ['the check broke'] })
  assert.deepEqual(await startCheck(sessions, rpcHost(NO_PROJECT), {}), signedOut)
  assert.deepEqual(asked, [['/work/project', {}], ['/work/project', { 'agent-driver': { driver: 'codex' } }], [undefined, {}]])
})

test('a project can publish where it has an `origin` remote; one under another name, or a folder that is no repository, has none', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-remote-')))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir })
  try {
    assert.deepEqual(await projectRemote(dir), { remote: false }, 'no repository')
    git('init', '-q', '-b', 'main')
    assert.deepEqual(await projectRemote(dir), { remote: false }, 'a repository nobody shared')
    git('remote', 'add', 'upstream', 'https://example.com/y.git')
    assert.equal((await projectRemote(dir)).remote, false)
    git('remote', 'add', 'origin', 'https://example.com/x.git')
    assert.deepEqual(await projectRemote(dir), { remote: true, address: 'example.com/x' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
