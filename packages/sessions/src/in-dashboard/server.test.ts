import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { rpcKind } from '@openagt/ui/rpc'
import { computerRpcHost, rpcHost } from '@openagt/ui/testing'
import { writeSession } from '../record-store.js'
import { pluginsWithSessions, sessionSummary } from '../testing.js'
import * as server from './server.js'

test('the server part reads with reads and changes with acts', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(server).map(([name, fn]) => [name, rpcKind(fn)])), {
    agents: 'read',
    defaults: 'read',
    naming: 'read',
    setNaming: 'act',
    list: 'read',
    others: 'read',
    usage: 'read',
    adding: 'read',
    changeAccounts: 'act',
    recheck: 'act',
    states: 'read',
    install: 'act',
    updates: 'read',
    update: 'act',
    keepImage: 'act',
    session: 'read',
    listed: 'read',
    activity: 'read',
    atWork: 'read',
    log: 'read',
    logBefore: 'read',
    callDetail: 'read',
    kept: 'read',
    doing: 'read',
    menuFacts: 'read',
    folder: 'read',
    open: 'act',
    docs: 'read',
    files: 'read',
    limitStop: 'read',
    goOn: 'act',
    rename: 'act',
    leftRunning: 'read',
    stopLeftRunning: 'act',
    lowDisk: 'read',
    start: 'act',
    startCheck: 'read',
    worksIn: 'read',
    profileDefaults: 'read',
    providers: 'read',
    remote: 'read',
    message: 'act',
    withdraw: 'act',
    sendNow: 'act',
    stop: 'act',
    stopTask: 'act',
    remove: 'act',
  })
})

test("a change of the accounts is one a press makes: the sign-in's own process is none, nor is a read", async () => {
  for (const args of [['add-worker', 'claude', 'work'], ['list'], []]) await assert.rejects(server.changeAccounts(computerRpcHost(), { args }), /^Error: No such change of the accounts\.$/)
})

test('naming is a switch', async () => {
  const host = computerRpcHost()
  assert.equal(await server.naming(host, {}), true)
  await server.setNaming(host, { on: false })
  assert.equal(await server.naming(host, {}), false)
})

test('a project whose sessions cannot be read is not said read whole: what started there meanwhile is not taken for nothing', async () => {
  const [shop, site] = ['shop', 'site'].map(id => ({ id, name: id, dir: `/${id}` }))
  const host = computerRpcHost({ projects: async () => [shop!, site!], plugins: pluginsWithSessions({ list: async project => (project?.id === 'shop' ? Promise.reject(new Error('disk gone')) : []) }) })
  assert.deepEqual(await server.activity(host, {}), { items: [], whole: ['site'] })
})

test('Continue after a usage limit, pressed again before the session is at work, here or in another tab, tells it once; once it went on, a press left over tells it nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'go-on-'))
  try {
    const id = '2026-12-03T02-38-28-716Z'
    const card = { id, startedAt: '2026-12-03T02:38:28.716Z', driver: 'claude-code' }
    const limited = [{ kind: 'start', prompt: 'fix the bugs' }, { kind: 'rate-limit', limit: { status: 'rejected', window: 'five_hour', resetsAt: 1 } }, { kind: 'ended', status: 'failed' }]
    await writeSession(root, { ...card, status: 'failed' }, limited)
    const said: unknown[] = []
    const host = rpcHost({ root, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ id, status: 'failed', promptedAt: '2026-12-03T02:38:28.716Z' })], steer: async (_run, line) => void said.push(line.kind) }) })
    const press = () => server.goOn(host, { sessionId: id })
    assert.deepEqual(await Promise.all([press(), press()]), [{ ok: true }, { ok: true }])
    assert.deepEqual(await press(), { ok: true })
    assert.deepEqual(said, ['message'])
    await writeSession(root, { ...card, status: 'done' }, [...limited, { kind: 'start', prompt: 'go on' }, { kind: 'ended', status: 'done' }])
    assert.deepEqual(await press(), { ok: true })
    assert.deepEqual(said, ['message'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a session's folder is opened in the editor, and the project's once the session's own is gone", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'open-session-'))
  const before = process.env.OPENAGENT_EDITOR
  try {
    const id = '2026-12-29T09-43-23-232Z'
    const [root, own, editor, opened] = ['project', 'own', 'editor', 'opened'].map(name => join(dir, name)) as [string, string, string, string]
    await mkdir(root)
    await mkdir(own)
    // Stands in for an editor: it writes down the folder it is given.
    await writeFile(editor, `#!/bin/sh\nprintf %s "$1" > "${opened}.part" && mv "${opened}.part" "${opened}"\n`)
    await chmod(editor, 0o755)
    process.env.OPENAGENT_EDITOR = editor
    const host = rpcHost({ root, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ id, folder: own })] }) })
    const openedFolder = async (): Promise<string> => {
      assert.deepEqual(await server.open(host, { sessionId: id, target: 'editor' }), { ok: true })
      for (;;) {
        const folder = await readFile(opened, 'utf8').catch(() => undefined)
        if (folder !== undefined) return rm(opened).then(() => folder)
        await new Promise(resolve => setTimeout(resolve, 10))
      }
    }
    assert.equal(await openedFolder(), own)
    await rm(own, { recursive: true })
    assert.equal(await openedFolder(), root)
  } finally {
    if (before === undefined) delete process.env.OPENAGENT_EDITOR
    else process.env.OPENAGENT_EDITOR = before
    await rm(dir, { recursive: true, force: true })
  }
})
