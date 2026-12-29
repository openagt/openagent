import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rpcKind } from '@openagt/ui/rpc'
import { computerRpcHost } from '@openagt/ui/testing'
import * as server from './server.js'

test('the server part reads with reads and changes with acts', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(server).map(([name, fn]) => [name, rpcKind(fn)])), {
    agents: 'read',
    defaults: 'read',
    naming: 'read',
    setNaming: 'act',
    list: 'read',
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
    docs: 'read',
    files: 'read',
    limitStop: 'read',
    goOn: 'act',
    leftRunning: 'read',
    stopLeftRunning: 'act',
    lowDisk: 'read',
    start: 'act',
    startCheck: 'read',
    worksIn: 'read',
    profileDefaults: 'read',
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
