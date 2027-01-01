import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { ProjectRef } from '@openagt/plugins'
import type { SessionSummary } from '@openagt/sessions'
import { INTENT_CHARS, NO_PROJECT, findSessions, readSessions, type SessionsAsked, type SessionsDeps } from './sessions.js'

// The sessions a list shows, given each project's sessions and their pull requests.

const SHOP: ProjectRef = { id: 'shop-1', name: 'shop', dir: '/w/shop' }
const BLOG: ProjectRef = { id: 'blog-1', name: 'blog', dir: '/w/blog' }

const session = (id: string, startedAt: string, over: Partial<SessionSummary> = {}): SessionSummary => ({ id, status: 'done', startedAt, prompt: `do ${id}`, ...over })
/** `count` sessions, a minute apart, the first the oldest: `r0`, `r1`, … */
const many = (count: number) => Array.from({ length: count }, (_, at) => session(`r${at}`, new Date(Date.UTC(2026, 0, 1, 0, at)).toISOString()))

/** Reads the sessions of `shop`, of `blog` and those with no project. */
function deps(of: { shop?: SessionSummary[]; blog?: SessionSummary[]; none?: SessionSummary[] }, over: Partial<SessionsDeps> = {}): SessionsDeps {
  return {
    projects: async () => [SHOP, BLOG],
    sessions: async project => (project === undefined ? of.none : project.id === SHOP.id ? of.shop : of.blog) ?? [],
    requests: () => new Map(),
    here: 'this-mac',
    ...over,
  }
}
const read = async (asked: SessionsAsked, project: ProjectRef | undefined, from: SessionsDeps) => {
  const { sessions, whole } = await readSessions(asked, project, from)
  return { ids: sessions.map(({ session }) => session.id), whole, sessions }
}

const copyOf = (project: ProjectRef) => ({ options: { 'git-branches': { repos: [{ name: project.name, from: project.dir }] } } }) as Partial<SessionSummary>

test('everywhere: every project\'s sessions and those with none, the last prompted first, each with its project', async () => {
  const { sessions, whole } = await read({ everywhere: true, limit: 10 }, undefined, deps({
    shop: [session('old', '2026-01-01T00:00:00Z', { promptedAt: '2026-02-01T00:00:00Z' }), session('mid', '2026-01-10T00:00:00Z')],
    blog: [session('new', '2026-01-20T00:00:00Z')],
    none: [session('alone', '2026-01-15T00:00:00Z')],
  }))
  assert.deepEqual(sessions.map(({ projectId, projectName, session }) => [session.id, projectId, projectName]), [['old', 'shop-1', 'shop'], ['new', 'blog-1', 'blog'], ['alone', 'session', ''], ['mid', 'shop-1', 'shop']])
  assert.equal(whole, true)
})

test('one project: its own, and the sessions with no project that have a copy of it, which say so', async () => {
  const from = deps({ shop: [session('own', '2026-01-02T00:00:00Z')], blog: [session('theirs', '2026-01-03T00:00:00Z')], none: [session('copy', '2026-01-04T00:00:00Z', copyOf(SHOP)), session('other', '2026-01-05T00:00:00Z', copyOf(BLOG))] })
  const { ids, sessions } = await read({ limit: 10 }, SHOP, from)
  assert.deepEqual(ids, ['copy', 'own'])
  assert.deepEqual([sessions[0]!.projectId, sessions[0]!.session.under], ['session', [{ id: 'shop-1', name: 'shop' }]])
  // With no project at all: those with none, whatever they have copies of.
  assert.deepEqual((await read({ limit: 10 }, undefined, from)).ids, ['other', 'copy'])
})

test('cut at the limit, it says older ones are left; one at work, one that waits on an answer and the ones to keep come however old', async () => {
  const cut = await read({ limit: 50 }, SHOP, deps({ shop: many(1000) }))
  assert.deepEqual([cut.ids.length, cut.ids[0], cut.whole], [50, 'r999', false])
  const old = (id: string, over: Partial<SessionSummary>) => session(id, '2025-12-31T00:00:00Z', over)
  const over = await read({ limit: 30, kept: ['r3', 'r39', 'gone'] }, SHOP, deps({ shop: [...many(40), old('works', { status: 'working' }), old('asks', { status: 'waiting' }), old('ended', {})] }))
  assert.deepEqual([over.ids.length, over.ids.slice(30)], [33, ['r3', 'works', 'asks']])
})

test('two checkouts of one repository share their records: a session is listed once, in the first', async () => {
  const shared = [session('a', '2026-01-01T00:00:00Z')]
  const { sessions } = await read({ everywhere: true, limit: 10 }, undefined, deps({ shop: shared, blog: shared }))
  assert.deepEqual(sessions.map(({ projectId, session }) => [projectId, session.id]), [['shop-1', 'a']])
})

test('a project that cannot be read has none among every project\'s; asked for alone, the read fails rather than say there are none', async () => {
  const from = deps({ blog: [session('a', '2026-01-01T00:00:00Z')] })
  const broken: SessionsDeps = { ...from, sessions: async (project, wanted) => (project?.id === SHOP.id ? Promise.reject(new Error('unreadable')) : from.sessions(project, wanted)) }
  assert.deepEqual((await read({ everywhere: true, limit: 10 }, undefined, broken)).ids, ['a'])
  await assert.rejects(readSessions({ limit: 10 }, SHOP, broken), /unreadable/)
})

test('a row: its pull requests as they stand, its prompt cut, its branch\'s start by its name, and another computer\'s name, never this one\'s', async () => {
  const pr = { number: 5, url: 'https://github.com/o/r/pull/5', state: 'open' as const }
  const from = deps(
    {
      shop: [
        session('a', '2026-01-02T00:00:00Z', { status: 'working', prompt: 'x'.repeat(INTENT_CHARS + 50), base: 'origin/develop', backgroundSince: '2026-01-02T00:05:00Z', computer: 'this-mac', agent: { id: 'codex', model: 'gpt-5', effort: 'high' } }),
        session('b', '2026-01-01T00:00:00Z', { endedAt: '2026-01-01T01:00:00Z', backgroundSince: '2026-01-01T00:30:00Z', computer: 'other-mac', options: { 'git-branches': { worksIn: 'folder' } } }),
      ],
    },
    { requests: () => new Map([['a', [pr]]]) },
  )
  const [a, b] = (await readSessions({ limit: 10 }, SHOP, from)).sessions.map(({ session }) => session)
  assert.deepEqual(a, { id: 'a', status: 'running', startedAt: '2026-01-02T00:00:00Z', promptedAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', intent: `${'x'.repeat(INTENT_CHARS)}…`, driver: 'codex', model: 'gpt-5', effort: 'high', base: 'develop', backgroundSince: '2026-01-02T00:05:00Z', prs: [pr] })
  assert.deepEqual(b, { id: 'b', status: 'done', startedAt: '2026-01-01T00:00:00Z', promptedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T01:00:00Z', endedAt: '2026-01-01T01:00:00Z', intent: 'do b', inFolder: true, elsewhere: 'other-mac', prs: [] })
})

test('the search finds every session of the projects asked, the last prompted first; those with no project where they are asked for, else where they have a copy of one', async () => {
  const from = deps({ shop: [session('own', '2026-01-02T00:00:00Z')], blog: [session('theirs', '2026-01-03T00:00:00Z')], none: [session('copy', '2026-01-04T00:00:00Z', copyOf(SHOP)), session('alone', '2026-01-05T00:00:00Z')] })
  const found = async (...ids: string[]) => (await findSessions(ids, from)).map(({ id, projectId, under }) => [id, projectId, under])
  assert.deepEqual(await found('shop-1'), [['copy', 'session', ['shop-1']], ['own', 'shop-1', undefined]])
  assert.deepEqual(await found('blog-1', NO_PROJECT), [['alone', 'session', undefined], ['copy', 'session', ['shop-1']], ['theirs', 'blog-1', undefined]])
  assert.deepEqual(await found(), [])
  // One project that cannot be read takes nothing from the others.
  const broken: SessionsDeps = { ...from, sessions: async (project, wanted) => (project?.id === SHOP.id ? Promise.reject(new Error('unreadable')) : from.sessions(project, wanted)) }
  assert.deepEqual((await findSessions(['shop-1', 'blog-1'], broken)).map(({ id }) => id), ['copy', 'theirs'])
})

test('the search is told a session\'s prompt whole, and the pull request its work is on, not an earlier one nor a copy\'s', async () => {
  const pr = (number: number, more: object = {}) => ({ number, url: `u${number}`, ...more })
  const prompt = 'x '.repeat(INTENT_CHARS)
  const from = deps({ shop: [session('a', '2026-01-02T00:00:00Z', { status: 'working', prompt, title: 'Cart', branch: 'agent-cart' })] }, { requests: () => new Map([['a', [pr(1), pr(2, { title: 'Add a cart', state: 'open' as const }), pr(3, { repo: 'site' })]]]) })
  assert.deepEqual(await findSessions(['shop-1'], from), [{ id: 'a', projectId: 'shop-1', status: 'running', startedAt: '2026-01-02T00:00:00Z', title: 'Cart', prompt, branch: 'agent-cart', pr: { number: 2, title: 'Add a cart', state: 'open' } }])
})
