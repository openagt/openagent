import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionSummary } from '../session-summary.js'
import { pluginsWithSessions, sessionSummary } from '../testing.js'
import { fakeApp } from '@openagt/ui/testing'
import { attentionSessions } from './attention-sessions.js'

const SHOP = { id: 'shop', name: 'shop', dir: '/shop' }
const appOf = (sessions: SessionSummary[]) => fakeApp({ projects: async () => [SHOP, { id: 'site', name: 'site', dir: '/site' }], plugins: pluginsWithSessions({ list: async () => sessions }) })

test('a session at work is said to work, and one that stopped is not', async () => {
  const sessions = await attentionSessions(SHOP, appOf([sessionSummary({ id: 'works', status: 'working' }), sessionSummary({ id: 'asks', status: 'waiting' }), sessionSummary({ id: 'done' })]), undefined)
  assert.deepEqual([...sessions], [['works', { working: true }], ['asks', {}], ['done', {}]])
})

test('a session with no project is under each project it has a copy of', async () => {
  const copies = appOf([sessionSummary({ id: 's1', options: { 'git-branches': { repos: [{ name: 'shop', from: '/shop' }] } } }), sessionSummary({ id: 's2' })])
  assert.deepEqual([...(await attentionSessions(undefined, copies, undefined))], [['s1', { under: ['shop'] }], ['s2', {}]])
})

test('sessions that cannot be read are said by none: it fails', async () => {
  await assert.rejects(attentionSessions(SHOP, fakeApp({ plugins: pluginsWithSessions({ list: async () => Promise.reject(new Error('disk gone')) }) })), /disk gone/)
})

test("on a computer shared by a team, a session someone else started says whose it is; one's own, and every one on a computer of one person, does not", async () => {
  const team = (login: string, name?: string) => ({ login, ...(name !== undefined ? { name } : {}), owner: login === 'suleimansh', owners: ['suleimansh'] })
  const app = appOf([
    sessionSummary({ id: 'r1', options: { caller: team('brillout', 'Rom Brillout') } }),
    sessionSummary({ id: 'r2', options: { caller: team('SuleimanSh', 'Suleiman Shahbari') } }),
    sessionSummary({ id: 'r3' }),
  ])
  const whose = async (viewer?: ReturnType<typeof team>) => [...(await attentionSessions(SHOP, app, viewer)).values()].map(session => session.whose)
  assert.deepEqual(await whose(team('suleimansh', 'Suleiman Shahbari')), ['Rom', undefined, undefined], "a session with no caller is from before Team mode: the team owner's")
  assert.deepEqual(await whose(team('brillout')), [undefined, 'Suleiman', 'suleimansh'], 'no name: the login')
  const owners = ['suleimansh', 'brillout']
  assert.deepEqual(await whose({ ...team('brillout'), owner: true, owners }), [undefined, 'Suleiman', undefined], 'every owner’s, with several')
  assert.deepEqual((await whose({ ...team('jo-dev'), owners }))[2], 'Owners')
  assert.deepEqual(await whose(undefined), [undefined, undefined, undefined])
})
