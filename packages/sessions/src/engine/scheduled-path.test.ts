import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DISTRIBUTION_ENV } from '@openagt/plugins'
import type { SessionSummary } from '../session-summary.js'
import { listedSessions } from '../reads/session-reads.js'
import { runCli } from './cli.js'
import { markerCard, writeMarker } from './records.js'
import { runArgs } from './runner.js'
import { removeRepo, testRepo } from './test-repo.js'

// A session the scheduler starts on its own, nobody asking (/update-tickets), followed the whole way: the marker the tick
// writes, the command line it spawns the session's process with, that process taking the record over, and the session list a
// sidebar reads, while the session works and once it ended. The runner writes its record from its own mark: a field only the
// marker has is lost (2026-12-11T04-05-58-347Z showed its person's face, not the scheduler's clock).

const FAKE = import.meta.resolve('@openagt/agent-driver')
const SUPPORT = new URL('./session-test-support.js', import.meta.url).href

/**
 * The session's process finds its modules in the distribution its environment names: the ones every
 * engine test runs with (`testModules`), its agent provider one that answers "Done." at once, after
 * asking `globalThis.duringRun` while its session works.
 */
async function distribution(dir: string): Promise<() => void> {
  const file = join(dir, 'distribution.mjs')
  await writeFile(
    file,
    [
      `import { FakeDriver } from ${JSON.stringify(FAKE)}`,
      `import { testAgent, testModules } from ${JSON.stringify(SUPPORT)}`,
      "const driver = () => ({ id: 'claude-code', start: async opts => { await globalThis.duringRun?.(); return new FakeDriver({ respond: () => 'Done.' }).start(opts) } })",
      "export default testModules([], [testAgent('claude-code', { accounts: 'claude', driver })])",
      '',
    ].join('\n'),
  )
  const before = process.env[DISTRIBUTION_ENV]
  process.env[DISTRIBUTION_ENV] = file
  return () => {
    if (before === undefined) delete process.env[DISTRIBUTION_ENV]
    else process.env[DISTRIBUTION_ENV] = before
  }
}

test("a session the scheduler started on its own keeps its command from the tick's marker to the session list, while it works and once it ended", async () => {
  const repo = await testRepo()
  const dir = await mkdtemp(join(tmpdir(), 'scheduled-path-'))
  const handBack = await distribution(dir)
  const global = globalThis as { duringRun?: () => Promise<void> }
  try {
    const id = '2026-12-11T04-05-58-347Z'
    const startedAt = '2026-12-11T04:05:58.347Z'
    const listed = async (): Promise<SessionSummary | undefined> => (await listedSessions(repo, 'p', { ids: [id] }, { here: 'test', isAlive: () => true, agents: async () => [] }))[0]
    // The tick: its marker, then the session's process, spawned with what the tick hands it.
    await writeMarker(repo, markerCard({ id, startedAt, prompt: '/update-tickets', driver: 'claude-code', mark: { host: 'this-box', publish: 'commit', scheduled: 'update-tickets' } }))
    const argv = runArgs({ id, startedAt, prompt: '/update-tickets', driver: 'claude-code', publish: 'commit', automation: 'update-tickets', scheduled: 'update-tickets' })
    assert.ok(argv.includes('--scheduled'), 'the command line says nobody asked for it')
    let working: SessionSummary | undefined
    global.duringRun = async () => {
      working = await listed()
    }
    const err: string[] = []
    const code = await runCli(argv, { cwd: repo, stdout: () => {}, stderr: line => err.push(line) })
    assert.equal(code, 0, err.join('\n'))
    assert.equal(working?.status, 'working')
    assert.equal(working?.scheduled, 'update-tickets', 'while it works')
    const ended = await listed()
    assert.notEqual(ended?.status, 'working')
    assert.equal(ended?.scheduled, 'update-tickets', 'once it ended, from the record its own process wrote')
  } finally {
    delete global.duringRun
    handBack()
    await rm(dir, { recursive: true, force: true })
    await removeRepo(repo)
  }
})

test("a session an agent's account started keeps that account from the tick's marker to the session list, while it works and once it ended", async () => {
  const repo = await testRepo()
  const dir = await mkdtemp(join(tmpdir(), 'scheduled-path-'))
  const handBack = await distribution(dir)
  const global = globalThis as { duringRun?: () => Promise<void> }
  try {
    const id = '2026-12-11T04-05-59-347Z'
    const startedAt = '2026-12-11T04:05:59.347Z'
    const listed = async (): Promise<SessionSummary | undefined> => (await listedSessions(repo, 'p', { ids: [id] }, { here: 'test', isAlive: () => true, agents: async () => [] }))[0]
    // The tick: its marker, then the session's process, spawned with what the tick hands it.
    await writeMarker(repo, markerCard({ id, startedAt, prompt: '/update-tickets', driver: 'claude-code', mark: { host: 'this-box', publish: 'commit', startedBy: 'octo-agent' } }))
    const argv = runArgs({ id, startedAt, prompt: '/update-tickets', driver: 'claude-code', publish: 'commit', automation: 'update-tickets', calledBy: 'octo-agent', startedBy: 'octo-agent' })
    assert.ok(argv.includes('--by-agent'), 'the command line says no person asked for it')
    let working: SessionSummary | undefined
    global.duringRun = async () => {
      working = await listed()
    }
    const err: string[] = []
    const code = await runCli(argv, { cwd: repo, stdout: () => {}, stderr: line => err.push(line) })
    assert.equal(code, 0, err.join('\n'))
    assert.equal(working?.status, 'working')
    assert.equal(working?.startedBy, 'octo-agent', 'while it works')
    const ended = await listed()
    assert.notEqual(ended?.status, 'working')
    assert.equal(ended?.startedBy, 'octo-agent', 'once it ended, from the record its own process wrote')
  } finally {
    delete global.duringRun
    handBack()
    await rm(dir, { recursive: true, force: true })
    await removeRepo(repo)
  }
})
