import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { OPENAGENT_DIR } from '@openagt/plugins'
import type { App } from './app.js'
import { createProjectRuntime } from './daemon-runtime.js'
import { noSessions } from './test-sessions.js'
import { listTestProject } from './test-projects.js'
import { projectId } from './project-id.js'
import { SESSIONS_ID } from './project-address.js'
import type { RunRef } from './sessions.js'
import { handDownTestDistribution } from './test-distribution.js'

handDownTestDistribution()

// A folder `openagent` is started in, as the daemon makes it a project.

async function project(): Promise<string> {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), 'openagent-runtime-')))
  await mkdir(join(cwd, OPENAGENT_DIR), { recursive: true })
  return cwd
}

test('starting inside a folder asks the modules to make it a project, and answers it with the address the page writes; a folder no module takes, or one that fails, is said so', async () => {
  const cfg = await realpath(await mkdtemp(join(tmpdir(), 'openagent-started-cfg-')))
  const env = { ...process.env, XDG_CONFIG_HOME: cfg }
  const folder = await project()
  const asked: string[] = []
  let answer: 'project' | 'none' | 'broken' = 'project'
  const folderGiven: App['folderGiven'] = async given => {
    asked.push(given)
    if (answer === 'broken') throw new Error('the folder could not be read')
    if (answer === 'none') return undefined
    const record = await listTestProject(given)
    return { project: { id: record.id, dir: record.path, name: 'app' }, added: true }
  }
  const runtime = createProjectRuntime({ env, sessions: noSessions, folderGiven })
  try {
    const started = await runtime.onStartedIn(join(folder, '.', OPENAGENT_DIR, '..'))
    assert.deepEqual(asked, [folder], 'the folder is handed over resolved')
    assert.ok(started?.ok)
    assert.equal(started.id, projectId(folder))
    assert.equal(started.path, folder)
    assert.equal(started.added, true)
    assert.equal(typeof started.address, 'string')
    answer = 'none'
    assert.equal(await runtime.onStartedIn(folder), undefined, 'outside a repository: no project, the dashboard opens as it is')
    answer = 'broken'
    assert.deepEqual(await runtime.onStartedIn(folder), { ok: false, error: 'the folder could not be read' })
  } finally {
    for (const dir of [folder, cfg]) await rm(dir, { recursive: true, force: true })
  }
})

test("where a session's live screen answers is asked of this computer's sessions, in the session's project, or in none; a project that is not listed has none", async () => {
  const cfg = await realpath(await mkdtemp(join(tmpdir(), 'openagent-screen-cfg-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = cfg
  const folder = await project()
  const asked: RunRef[] = []
  const { screenOf } = createProjectRuntime({ env: process.env, sessions: { screen: async run => (asked.push(run), 'http://127.0.0.1:5123/?t=a') } })
  try {
    const { id } = await listTestProject(folder)
    assert.equal(await screenOf(id, 'r1'), 'http://127.0.0.1:5123/?t=a')
    assert.equal(await screenOf(SESSIONS_ID, 'r2'), 'http://127.0.0.1:5123/?t=a')
    assert.equal(await screenOf('no-such-project', 'r3'), undefined)
    assert.deepEqual(asked, [{ id: 'r1', project: { id, name: basename(folder), dir: folder } }, { id: 'r2' }])
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    for (const dir of [folder, cfg]) await rm(dir, { recursive: true, force: true })
  }
})
