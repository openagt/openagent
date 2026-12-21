import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listProjects } from '../distribution-hooks.js'
import { listTestProject } from '../test-projects.js'
import type { RunHost, RunSummary } from '@openagt/hooks'
import { fakeHost } from '@openagt/hooks/testing'
import type { ProjectState } from '../project-state.js'
import { provideTestContext } from './test-context.js'
import { onCommands, onProjects, onRunHosts, onStartCheck, onWorksIn, sendWorksIn } from './projects.js'
import { SESSIONS_ID } from '../project-address.js'

// Against the real registry, pointed at a temp $XDG_CONFIG_HOME so the user's own is never touched.
async function registered(): Promise<{ dir: string; restore: () => Promise<void> }> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-projects-rpc-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  await mkdir(process.env.XDG_CONFIG_HOME, { recursive: true })
  const project = join(dir, 'app')
  await mkdir(project)
  await listTestProject(project)
  return {
    dir: project,
    restore: async () => {
      if (previous === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = previous
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test('onProjects carries what each project’s state says: its errors, and nothing when there are none; what the modules note of it, if they do (#1500)', async () => {
  const { dir, restore } = await registered()
  try {
    let state: ProjectState = { errors: [], notes: [] }
    const asked: string[] = []
    provideTestContext({ projectState: async project => (asked.push(project.path), state) })

    const clean = await onProjects()
    assert.equal(clean.length, 1)
    assert.equal('errors' in clean[0]!, false, 'a healthy project has no errors field at all')
    assert.deepEqual(asked, [dir], "each project's state is asked by its folder")

    const stranded = { id: 'github:unreachable', title: 'The remote is unreachable', message: 'origin could not be reached: permission denied', since: '2026-08-20T10:00:00.000Z' }
    state = { errors: [stranded], notes: [] }
    const [listed] = await onProjects()
    assert.deepEqual(listed?.errors, [stranded])
    assert.equal('notes' in listed!, false, 'a project nothing notes carries no notes field')

    const here = { id: 'projects:not-activated', words: 'Folder not on this disk' }
    state = { errors: [], notes: [here] }
    assert.deepEqual((await onProjects())[0]?.notes, [here])
  } finally {
    await restore()
  }
})

test('onCommands says whether the project has a remote, and its address only with a remote', async () => {
  const { dir, restore } = await registered()
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
  try {
    provideTestContext()
    const id = (await listProjects())[0]!.id
    git('init', '-q', '-b', 'main')
    assert.deepEqual(await onCommands(id), { remote: false }, 'no remote: no address')
    git('remote', 'add', 'origin', 'https://example.com/x.git')
    assert.deepEqual(await onCommands(id), { remote: true, address: 'example.com/x' })
    assert.equal(await onCommands('no-such-project'), null)
  } finally {
    await restore()
  }
})


test("the launcher's check is this computer's host's, for the agent picked, and a Start drawing near: the run's naming session is started for its project and agent", async () => {
  const { dir, restore } = await registered()
  try {
    const asked: unknown[] = []
    const host: RunHost = {
      ...fakeHost(),
      check: async request => {
        asked.push([request.project?.dir, request.options])
        if (request.options['agent-driver']?.driver === 'codex') throw new Error('the check broke')
        return { problems: ['Claude Code is not logged in.'], warnings: [], fix: { kind: 'log-in', command: 'claude login', problem: 'Claude Code is not logged in.' }, ownLoggedOut: true }
      },
    }
    provideTestContext({ host })
    const id = (await listProjects())[0]!.id
    assert.deepEqual(await onStartCheck(id), { problems: ['Claude Code is not logged in.'], warnings: [], fix: { kind: 'log-in', command: 'claude login', problem: 'Claude Code is not logged in.' } })
    assert.deepEqual(await onStartCheck(id, { 'agent-driver': { driver: 'codex' } }), { problems: [], warnings: ['the check broke'] }, 'a check that breaks is said, and stops nothing')
    assert.deepEqual(asked, [[dir, {}], [dir, { 'agent-driver': { driver: 'codex' } }]])
    provideTestContext({ host: fakeHost() })
    assert.equal(await onStartCheck(id), null, 'a host with no check says nothing')
  } finally {
    await restore()
  }
})

test('"Run on" offers the hosts beside this computer of the modules on in a project, and the launcher\'s check is the picked host\'s; a session with no project, or a project unknown here, has none (#2394)', async () => {
  const { dir, restore } = await registered()
  try {
    const asked: unknown[] = []
    const actions: RunHost = {
      ...fakeHost({ id: 'actions', label: 'GitHub Actions' }),
      check: async request => (asked.push([request.project?.dir, request.options]), { problems: ['Its repository has no workflow openagent-agent.yml yet.'], warnings: [] }),
    }
    const inProject: (string | undefined)[] = []
    provideTestContext({ host: fakeHost(), otherHosts: async project => (inProject.push(project?.dir), [actions]) })
    const id = (await listProjects())[0]!.id
    assert.deepEqual(await onRunHosts(id), [{ id: 'actions', label: 'GitHub Actions' }])
    assert.deepEqual(inProject, [dir])
    assert.deepEqual(await onStartCheck(id, { 'agent-driver': { driver: 'claude-code' } }, 'actions'), { problems: ['Its repository has no workflow openagent-agent.yml yet.'], warnings: [] })
    assert.deepEqual(asked, [[dir, { 'agent-driver': { driver: 'claude-code' } }]])
    assert.equal(await onStartCheck(id, { 'agent-driver': { driver: 'claude-code' } }, 'claude-web'), null, 'a host the project has not says nothing: the Start refuses it')
    assert.deepEqual(await onRunHosts(SESSIONS_ID), [])
    assert.deepEqual(await onRunHosts('nowhere-1'), [])
    assert.deepEqual(inProject, [dir, dir, dir], 'a session and an unknown project ask for none')
  } finally {
    await restore()
  }
})

test("where the project's next session works is read as the Start decides it, with how many sessions are at work in the project's folder, and picked for the project's next ones (#2963)", async () => {
  const { restore } = await registered()
  try {
    const at = '2026-12-20T10:00:00.000Z'
    const run = (id: string, status: 'running' | 'done', worksIn?: 'folder'): RunSummary => ({ id, title: id, status, startedAt: at, ...(worksIn ? { options: { 'git-branches': { worksIn } } } : {}) }) as unknown as RunSummary
    let runs: RunSummary[] = []
    provideTestContext({ host: { ...fakeHost(), list: async () => runs } })
    const id = (await listProjects())[0]!.id
    assert.deepEqual(await onWorksIn(id), { place: 'folder' })
    // One at work on a branch of its own, and one that ended in the folder, are in nobody's way.
    runs = [run('2026-12-20T10-00-00-000Z', 'running'), run('2026-12-20T10-01-00-000Z', 'done', 'folder'), run('2026-12-20T10-02-00-000Z', 'running', 'folder')]
    assert.deepEqual(await onWorksIn(id), { place: 'folder', others: 1 })
    assert.deepEqual(await onWorksIn(id, {}, 'pr'), { place: 'branch', others: 1 })
    assert.deepEqual(await sendWorksIn(id, 'branch'), { ok: true })
    assert.equal((await onWorksIn(id))?.place, 'branch')
    assert.deepEqual(await sendWorksIn(id, 'elsewhere' as never), { ok: false })
    assert.deepEqual(await sendWorksIn('nowhere-1', 'branch'), { ok: false })
    assert.equal(await onWorksIn(SESSIONS_ID), null, 'a session with no project has a folder of its own')
  } finally {
    await restore()
  }
})
