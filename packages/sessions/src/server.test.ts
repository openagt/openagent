import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rpcKind } from '@openagt/hooks/rpc'
import { computerRpcHost } from '@openagt/hooks/testing'
import * as server from './server.js'

test('the server part reads with reads and changes with acts; the accounts change through the command', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(server).map(([name, fn]) => [name, rpcKind(fn)])), {
    agents: 'read',
    defaults: 'read',
    naming: 'read',
    setNaming: 'act',
    list: 'read',
    usage: 'read',
    adding: 'read',
    recheck: 'act',
    states: 'read',
    install: 'act',
    updates: 'read',
    update: 'act',
    keepImage: 'act',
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

test('naming is a switch', async () => {
  const host = computerRpcHost()
  assert.equal(await server.naming(host, {}), true)
  await server.setNaming(host, { on: false })
  assert.equal(await server.naming(host, {}), false)
})
