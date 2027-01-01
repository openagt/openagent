import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { isPidAlive } from '@openagt/agent-driver'
import { createPlugins, defineModule } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { sessionsHome } from '@openagt/local-data'
import { acquireSessionLock, releaseSessionLock, sessionStderrPath } from '../engine/session-lock.js'
import { removeRepo, testRepo } from '../testing.js'
import type { SessionPlugin } from '../plugin.js'
import type { AppChange } from '@openagt/ui/plugin'
import { fakeApp } from '@openagt/ui/testing'
import { inDashboard } from './in-dashboard.js'

// sessions as a module: what it does as the dashboard's service stops, and as a project was removed from the list.

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

/** A session that came and went: its lock taken and let go, its stderr file left. */
async function ranOnce(repo: string, id: string): Promise<void> {
  await acquireSessionLock(repo, id, { pid: 10, isAlive: () => true })
  await writeFile(sessionStderrPath(repo, id), 'a warning\n')
  await releaseSessionLock(repo, id, 10)
}

test('a project removed from the list with its files: the module removes what the function removes, and is refused in words while a session is alive; without its files nothing goes', async () => {
  const repo = await testRepo()
  const removed = inDashboard().lifecycle!.projectRemoved!
  const project = { id: 'repo-1', dir: repo, name: 'repo' }
  const asked: unknown[] = []
  // A plugin that is off: what it left for the sessions may be there from when it was on.
  const off = defineModule<SessionPlugin>({ name: 'browser', plugin: { scope: 'project' }, sessions: { projectCleaned: async of => void asked.push(of, await exists(join(repo, '.agent-runner'))) } })
  const app = fakeApp({ plugins: createPlugins([{ module: off }], { store: memoryStore() }) })
  try {
    await ranOnce(repo, 'r1')
    assert.equal(await removed(project, app, { files: false }), undefined)
    assert.equal(await exists(join(repo, '.agent-runner')), true)

    await acquireSessionLock(repo, 'r2', { pid: process.pid, isAlive: () => true })
    await assert.rejects(async () => removed(project, app, { files: true }), { message: 'a session is still working in this project (r2): stop it first' })

    await releaseSessionLock(repo, 'r2', process.pid)
    assert.deepEqual(await removed(project, app, { files: true }), { removed: ['.agent-runner/sessions', '.agent-runner'], kept: [] })
    assert.deepEqual(asked, [project, false], "every module cleans up after them, a plugin that is off too, once the sessions' own is gone")
  } finally {
    await removeRepo(repo)
  }
})

test("a project is not removed while a session's process holds its lock there; a lock a dead process left does not count", async () => {
  const dir = await testRepo()
  const project = { id: 'repo-1', name: 'repo', dir }
  const refused = async () => inDashboard().lifecycle!.removalRefused!(project, fakeApp())
  try {
    assert.equal(await refused(), undefined, 'no session ever ran here')
    await acquireSessionLock(dir, 'r2', { pid: process.pid, isAlive: () => true })
    assert.equal(await refused(), 'An agent is working in this project. Stop it, then remove the project.')
    await releaseSessionLock(dir, 'r2', process.pid)
    assert.equal(await refused(), undefined, 'a session that ended holds no lock')
    await writeFile(join(dir, '.agent-runner', 'sessions', 'r3.lock'), `${2 ** 31 - 1}\n`)
    assert.equal(await refused(), undefined)
  } finally {
    await removeRepo(dir)
  }
})

test('an update leaves the sessions at work: only a service that stops pauses them (#3244)', async () => {
  // Stands in for a session's process: one the pause's signal ends.
  const session = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  try {
    await acquireSessionLock(sessionsHome(), '2026-12-28T21-20-00-000Z', { pid: session.pid!, isAlive: () => true })
    const ended = new Promise<NodeJS.Signals | null>(resolve => session.once('exit', (_code, signal) => resolve(signal)))
    const stopping = inDashboard().lifecycle!.stopping!
    await stopping({ pause: false }, fakeApp())
    assert.ok(isPidAlive(session.pid!))
    await stopping({ pause: true }, fakeApp())
    assert.equal(await ended, 'SIGUSR2')
  } finally {
    session.kill()
  }
})

test('a pull request that moved is said to the pages, whether or not one is open, until the app stops (#2619 waited 15 s)', async () => {
  const listeners = new Set<() => void>()
  const requests = { read: () => [], onMoved: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)) }
  const told: AppChange[] = []
  const stop = new AbortController()
  const app = fakeApp({ signal: stop.signal, changed: change => void told.push(change), plugins: createPlugins([{ module: defineModule<SessionPlugin>({ name: 'fake-host', sessions: { requests } }) }], { store: memoryStore() }) })
  await inDashboard().lifecycle!.started!(app)
  listeners.forEach(moved => moved())
  assert.deepEqual(told, [{ kind: 'prs' }])
  stop.abort()
  assert.equal(listeners.size, 0)
})
