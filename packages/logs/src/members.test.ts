import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { HostPerson } from '@openagt/git/plugin'
import type { ProjectRef } from '@openagt/plugins'
import type { SessionSummary } from '@openagt/sessions'
import type { Team } from '@openagt/team'
import { rpcKind } from '@openagt/ui/rpc'
import { rpcHost } from '@openagt/ui/testing'
import { teamMembers, type MembersDeps } from './members.js'
import { members } from './server.js'
import { NO_PROJECT } from './sessions.js'

// The team the Overview's Members card lists, given each project's sessions and what its git host
// says of an email.

const SHOP: ProjectRef = { id: 'shop-1', name: 'shop', dir: '/w/shop' }
const BLOG: ProjectRef = { id: 'blog-1', name: 'blog', dir: '/w/blog' }
const SINCE = Date.parse('2026-12-01T00:00:00Z')

/** Suleiman turned Team mode on; Rom signed in, Dani has not yet. */
const TEAM: Team = {
  on: true,
  owner: { login: 'suleimansh', id: 1, name: 'Suleiman Shahbari', avatar: 'https://avatars.example/1' },
  members: [{ login: 'Brillout', added: '2026-11-27T00:00:00Z', owner: true, person: { login: 'brillout', id: 2, name: 'Rom' } }, { login: 'nitedani', added: '2026-11-27T00:00:00Z' }],
  sessions: [],
}
const ROM = '2+brillout@users.noreply.github.com'

const session = (id: string, person: string | undefined, over: Partial<SessionSummary> = {}): SessionSummary => ({ id, status: 'done', startedAt: '2026-12-10T00:00:00Z', prompt: `do ${id}`, ...(person !== undefined ? { person } : {}), ...over })

function deps(of: { shop?: SessionSummary[]; blog?: SessionSummary[]; none?: SessionSummary[] }, over: Partial<MembersDeps> = {}): MembersDeps {
  return {
    projects: async () => [SHOP, BLOG],
    sessions: async project => (project === undefined ? of.none : project.id === SHOP.id ? of.shop : of.blog) ?? [],
    requests: () => new Map(),
    team: async () => TEAM,
    people: async () => [],
    ...over,
  }
}

test('everyone on the team and nobody else, each with the sessions they started and what those cost: whose cost the most first, then the most sessions; one with none is listed too, once they signed in', async () => {
  const jo = { login: 'jo-dev', added: '2026-11-27T00:00:00Z', person: { login: 'jo-dev', id: 4 } }
  const team = async () => ({ ...TEAM, members: [...TEAM.members, jo] })
  const listed = await teamMembers([SHOP.id, BLOG.id], SINCE, deps({
    shop: [session('a', '1+suleimansh@users.noreply.github.com', { cost: 1.25 }), session('b', '1+suleimansh@users.noreply.github.com', { cost: 0.5, startedAt: '2026-12-12T00:00:00Z' }), session('c', 'passer-by@z.dev', { cost: 9 })],
    blog: [session('d', ROM.toUpperCase(), { status: 'working', cost: 4 })],
  }, { team }), 'BRILLOUT')
  assert.deepEqual(listed, [
    { login: 'brillout', name: 'Rom', you: true, sessions: 1, cost: 4, lastAt: '2026-12-10T00:00:00Z' },
    { login: 'suleimansh', name: 'Suleiman Shahbari', avatar: 'https://avatars.example/1', sessions: 2, cost: 1.75, lastAt: '2026-12-12T00:00:00Z' },
    { login: 'jo-dev', sessions: 0, cost: 0 },
  ])
  // With no cost said, as of Codex's sessions, by how many they are.
  const uncosted = await teamMembers([SHOP.id], SINCE, deps({ shop: [session('a', ROM), session('b', '1+suleimansh@users.noreply.github.com'), session('c', ROM)] }))
  assert.deepEqual(uncosted!.map(({ login, sessions, cost }) => [login, sessions, cost]), [['brillout', 2, 0], ['suleimansh', 1, 0]])
})

test('someone added who never signed in is listed only with a session to show: one they called an agent for on GitHub', async () => {
  const logins = async (shop: SessionSummary[]) => (await teamMembers([SHOP.id], SINCE, deps({ shop })))!.map(({ login }) => login)
  assert.deepEqual(await logins([]), ['suleimansh', 'brillout'])
  assert.deepEqual(await logins([session('a', 'nitedani@users.noreply.github.com')]), ['nitedani', 'suleimansh', 'brillout'])
})

test('no member with Team mode off, and no session is read', async () => {
  const off = deps({}, { team: async () => ({ ...TEAM, on: false }), sessions: async () => assert.fail('read') })
  assert.equal(await teamMembers([SHOP.id], SINCE, off), null)
})

test('counted: the sessions of the days and the projects asked for, those with no project where they are asked for; not the ones the scheduler started', async () => {
  const from = deps({
    shop: [session('in', ROM), session('old', ROM, { startedAt: '2026-11-30T23:59:59Z' }), session('auto', ROM, { scheduled: 'triage' }), session('nobody', undefined)],
    blog: [session('elsewhere', ROM)],
    none: [session('alone', ROM)],
  })
  const counted = async (...projects: string[]) => (await teamMembers(projects, SINCE, from))!.find(({ login }) => login === 'brillout')!.sessions
  assert.equal(await counted(SHOP.id), 1)
  assert.equal(await counted(NO_PROJECT, SHOP.id, BLOG.id), 3)
})

test("sessions kept under a member's own email, from before Team mode, are theirs when their project's git host knows the account; only such emails are asked of it", async () => {
  const asked: [string, readonly string[]][] = []
  const people = async (dir: string, emails: readonly string[]): Promise<HostPerson[]> => {
    asked.push([dir, emails])
    if (dir === BLOG.dir) throw new Error('offline')
    return [{ email: 'S@averotech.com', login: 'Suleimansh' }]
  }
  const listed = await teamMembers([SHOP.id, BLOG.id], SINCE, deps({ shop: [session('a', 's@averotech.com'), session('b', 's@averotech.com'), session('c', ROM)], blog: [session('d', 'who@z.dev')] }, { people }))
  assert.deepEqual(listed!.map(({ login, sessions }) => [login, sessions]), [['suleimansh', 2], ['brillout', 1]])
  assert.deepEqual(asked, [[SHOP.dir, ['s@averotech.com']], [BLOG.dir, ['who@z.dev']]])
})

test('a page reads it, and its days are a whole number above 0', async () => {
  assert.equal(rpcKind(members), 'read')
  const host = rpcHost({ root: SHOP.dir })
  for (const days of [0, -1, 1.5, '2']) await assert.rejects(async () => members(host, { projects: [SHOP.id], days } as { projects: string[]; days: number }), /days is a whole number above 0/)
})
