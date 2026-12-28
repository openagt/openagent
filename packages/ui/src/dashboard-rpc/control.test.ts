import { strict as assert } from 'node:assert'
import { mock, test } from 'node:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectId } from '../project-id.js'
import type { RunHost, RunRef } from '@openagt/hooks'
import { fakeHost, runSummary } from '@openagt/hooks/testing'
import { listTestProject } from '../test-projects.js'
import { provideTestContext } from './test-context.js'
import { sendMessage, sendStart, sendStop } from './control.js'
import { asCaller } from '../team/caller.js'
import type { StartAgentOptions } from '../dashboard/types.js'

test('sendStart hands the trimmed prompt, the picks and the project to the daemon\'s start, and refuses an empty prompt with no image or file (#1774)', async () => {
  const calls: unknown[] = []
  provideTestContext({
    startAgent: (prompt: string, options: StartAgentOptions, projectId?: string) => {
      calls.push([prompt, options, projectId])
      return { ok: true, agentId: 'run-1' }
    },
  })
  assert.deepEqual(await sendStart('p1', '  /work-queue now \n', { options: { 'agent-driver': { driver: 'codex', model: 'gpt-5' } } }), { ok: true, agentId: 'run-1' })
  assert.deepEqual(await sendStart('p1', 'Read the docs'), { ok: true, agentId: 'run-1' })
  assert.deepEqual(calls, [['/work-queue now', { options: { 'agent-driver': { driver: 'codex', model: 'gpt-5' } } }, 'p1'], ['Read the docs', {}, 'p1']])
  assert.deepEqual(await sendStart('p1', '   '), { ok: false, error: 'a prompt, an image or a file is required' })
  assert.equal(calls.length, 2)
  // An image alone is enough (#3224).
  const image = `${'a'.repeat(64)}.png`
  assert.deepEqual(await sendStart('p1', ' ', { images: [image] }), { ok: true, agentId: 'run-1' })
  assert.deepEqual(calls[2], ['', { images: [image] }, 'p1'])
})

test("a Stop and what a person says to a run go to the host the run is on: the first of its project's other hosts that has it, else this computer's (#2394)", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-control-')))
  // A list of projects of its own: the other tests' processes change the one they share.
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  try {
    await listTestProject(dir, '2026-11-19T00:00:00.000Z')
    const id = projectId(dir)
    const ON_ACTIONS = '2026-11-19T10-00-00-000Z'
    const HERE = '2026-11-19T11-00-00-000Z'
    const told: string[] = []
    const hostNamed = (name: string, has: (run: RunRef) => boolean): RunHost => ({
      ...fakeHost({ id: name }),
      list: async (project, wanted) => (wanted?.ids ?? []).filter(id => has({ id, ...(project ? { project } : {}) })).map(id => runSummary({ id })),
      stop: async run => void told.push(`${name} stop ${run.id} in ${run.project?.id}`),
      steer: async (run, line) => void told.push(`${name} ${line.kind === 'message' ? line.text : line.kind} ${run.id}`),
    })
    // A host that cannot say whether it has the run is taken to have none of it.
    const down: RunHost = { ...hostNamed('down', () => true), list: async () => Promise.reject(new Error('GitHub is down')) }
    const asked: (string | undefined)[] = []
    provideTestContext({
      host: hostNamed('here', () => true),
      otherHosts: async project => (asked.push(project?.id), [down, hostNamed('actions', run => run.id === ON_ACTIONS)]),
    })
    // Each Stop sent is said in the server's log: the run's record says only that a signal stopped it.
    const logged = mock.method(console, 'log', () => {})
    assert.deepEqual(await sendStop(id, ON_ACTIONS), { ok: true })
    assert.deepEqual(await sendMessage(id, 'and document it', ON_ACTIONS), { ok: true })
    assert.deepEqual(await sendStop(id, HERE), { ok: true })
    logged.mock.restore()
    assert.deepEqual(logged.mock.calls.map(call => call.arguments[0]), [`[openagent] stop: session ${ON_ACTIONS}, pressed in the dashboard`, `[openagent] stop: session ${HERE}, pressed in the dashboard`])
    assert.deepEqual(await sendMessage(id, 'faster', HERE), { ok: true })
    assert.deepEqual(told, [`actions stop ${ON_ACTIONS} in ${id}`, `actions and document it ${ON_ACTIONS}`, `here stop ${HERE} in ${id}`, `here faster ${HERE}`])
    assert.ok(asked.every(project => project === id), "the hosts asked are the run's project's")
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test("what the session box's controls changed goes with the message to the run's host, as one slice per module beside the run's level and host, each a word; anything else is refused", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-control-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  try {
    await listTestProject(dir, '2026-11-19T00:00:00.000Z')
    const id = projectId(dir)
    const HERE = '2026-11-19T11-00-00-000Z'
    const lines: unknown[] = []
    provideTestContext({ host: { ...fakeHost({ id: 'here' }), steer: async (_run, line) => void lines.push(line) }, otherHosts: async () => [] })
    const options = { 'git-branches': { repos: [{ name: 'vike', from: '/home/me/oss/vike' }] } }
    assert.deepEqual(await sendMessage(id, 'compare with it', HERE, null, { options }), { ok: true })
    assert.deepEqual(lines, [{ kind: 'message', text: 'compare with it', options }])
    // The session's options whole, as its box sends them, of a session started to open a pull request: its level a word,
    // beside the slices, its Context changed for this message (#2598).
    const session = { publish: 'pr' as const, 'agent-driver': { driver: 'claude-code', model: 'opus', context: 200_000 }, 'git-branches': { base: 'main' } }
    assert.deepEqual(await sendMessage(id, 'keep less', HERE, null, { options: session }), { ok: true })
    assert.deepEqual(lines[1], { kind: 'message', text: 'keep less', options: session })
    assert.deepEqual(await sendMessage(id, 'compare', HERE, null, { options: ['vike'] as never }), { ok: false, error: 'Options are one slice per module.' })
    assert.deepEqual(await sendMessage(id, 'compare', HERE, null, { options: { publish: 2 } as never }), { ok: false, error: 'Options are one slice per module.' })
    assert.equal(lines.length, 2)
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test("on a machine shared by a team, who pressed Stop, sent a message or changed its pick goes to the run's host with it", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-control-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  try {
    await listTestProject(dir, '2026-11-19T00:00:00.000Z')
    const id = projectId(dir)
    const HERE = '2026-11-19T11-00-00-000Z'
    const lines: unknown[] = []
    const stopped: unknown[] = []
    const noted: unknown[] = []
    const host: RunHost = {
      ...fakeHost({ id: 'here' }),
      steer: async (_run, line) => void lines.push(line),
      stop: async (run, opts) => void stopped.push([run.id, opts]),
      note: async (run, act) => void noted.push([run.id, act]),
    }
    provideTestContext({ host, otherHosts: async () => [] })
    const rom = { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom', owner: false, owners: ['suleimansh'] }
    const by = { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom' }
    const logged = mock.method(console, 'log', () => {})
    await asCaller(rom, async () => {
      assert.deepEqual(await sendStop(id, HERE), { ok: true })
      assert.deepEqual(await sendMessage(id, 'open the PR', HERE, 'pr'), { ok: true })
    })
    logged.mock.restore()
    assert.deepEqual(stopped, [[HERE, { by }]])
    assert.deepEqual(noted, [[HERE, { act: '“When it finishes” set to Open PR', by }]])
    assert.deepEqual(lines, [{ kind: 'message', text: 'open the PR', publish: 'pr', by }])
    assert.deepEqual(logged.mock.calls.map(call => call.arguments[0]), [`[openagent] stop: session ${HERE}, pressed in the dashboard by @brillout`])
    // On a machine of one person, nobody is named.
    assert.deepEqual(await sendMessage(id, 'thanks', HERE), { ok: true })
    assert.deepEqual(lines.at(-1), { kind: 'message', text: 'thanks' })
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})

test("a session in the project's folder is set to no level, nor moved there: every level, Commit on, is for a branch of its own (#2963)", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-control-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  try {
    await listTestProject(dir, '2026-11-19T00:00:00.000Z')
    const said: unknown[] = []
    const RUN = '2026-12-20T10-00-00-000Z'
    const listed = { id: RUN, title: 'x', status: 'done', startedAt: '2026-12-20T10:00:00.000Z', options: { 'git-branches': { worksIn: 'folder' } } }
    const host = { ...fakeHost(), list: async () => [listed], steer: async (_run: RunRef, line: unknown) => void said.push(line) } as unknown as RunHost
    provideTestContext({ host })
    const refused = { ok: false, error: 'This session works in the project’s folder: “When it finishes” beyond it takes a session on a branch of its own.' }
    assert.deepEqual(await sendMessage(projectId(dir), 'publish it', RUN, 'pr'), refused)
    assert.deepEqual(await sendMessage(projectId(dir), 'commit it', RUN, 'commit'), refused)
    assert.deepEqual(await sendMessage(projectId(dir), 'move', RUN, 'folder'), { ok: false, error: 'unknown publish level' })
    assert.equal(said.length, 0)
    assert.deepEqual(await sendMessage(projectId(dir), 'go on', RUN), { ok: true })
    assert.equal(said.length, 1)
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
