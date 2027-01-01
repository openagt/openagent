import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { sessionsWith } from '../engine/module.js'
import { fakeSessions, sessionSummary } from '../testing.js'
import type { SessionPlugin } from '../plugin.js'
import { sessionRow, sessionRows } from './rows.js'

const SHOP = { id: 'shop-1', name: 'shop', dir: '/w/shop' }
const url = 'https://example.com/pull/7'
const IN_SHOP = sessionSummary({ id: 'a', computer: 'another-box', pr: { number: 7, url } })
const ALONE = sessionSummary({ id: 'b', options: { 'git-branches': { repos: [{ name: 'shop', from: '/w/shop' }] } } })

/** The rows of a project's session and of one with no project, with a git host's module that read the first one's pull request. */
function from(projects = async () => [SHOP]) {
  const list = async (project: { id: string } | undefined, wanted?: { ids?: readonly string[] }) => (project ? [IN_SHOP] : [ALONE]).filter(session => !wanted?.ids || wanted.ids.includes(session.id))
  const host: SessionPlugin = { sessions: { requests: { read: () => [{ url, state: 'merged' }], onMoved: () => () => {} } } }
  return { plugins: createPlugins([{ module: sessionsWith({ open: () => fakeSessions({ list }) }) }, { module: { name: 'host', ...host } }], { store: memoryStore() }), projects }
}

test("a row is marked with how its pull request stands and with another computer's; one with no project with the projects it is listed under", async () => {
  const [shop] = await sessionRows(from(), SHOP)
  assert.deepEqual([shop!.prState, shop!.otherHost, shop!.under], ['merged', true, undefined])
  const [alone] = await sessionRows(from(), undefined)
  assert.deepEqual(alone!.under, [{ id: 'shop-1', name: 'shop' }])
  const unread = from(async () => Promise.reject(new Error('no list')))
  assert.equal((await sessionRows(unread, undefined))[0]!.under, undefined, 'a list of projects that cannot be read keeps the sessions')
})

test('one session is the row its list shows; none for one that is not there, or an id no session has', async () => {
  assert.deepEqual(await sessionRow(from(), SHOP, 'a'), (await sessionRows(from(), SHOP))[0])
  assert.deepEqual(await sessionRow(from(), undefined, 'b'), (await sessionRows(from(), undefined))[0])
  assert.equal(await sessionRow(from(), SHOP, 'b'), undefined)
  assert.equal(await sessionRow(from(), SHOP, '../a'), undefined)
})
