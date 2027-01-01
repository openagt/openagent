import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, defineModule } from '@openagt/plugins'
import { createApp, type App } from '../app.js'
import type { AttentionItem, AttentionSession, UiPlugin } from '../plugin.js'
import { buildWaiting, waitingKey, type Waiting } from './waiting.js'
import type { ProjectSummary } from './projects.js'

const project = (id: string, path: string): ProjectSummary => ({ id, path, addedAt: '2026-01-01T00:00:00.000Z', name: id })

/** An open pull request, as the stand-in for the git host's module lists it. */
interface OpenPr {
  number: number
  title: string
  url: string
  createdAt?: string
  /** The session that opened it. */
  session?: string
}

/** What the modules of a test say of a project, by its folder, or of the sessions with no project, at {@link SESSIONS}. */
interface Said {
  /** Its open pull requests, as a git host's module: each waits on the person. Which ones really do is that module's own to test. */
  prs?: (cwd: string) => Promise<OpenPr[]>
  /** The items of another module, `other`. */
  items?: (cwd: string) => AttentionItem[] | Promise<AttentionItem[]>
  /** The sessions a module knows there. */
  sessions?: (cwd: string) => Promise<Record<string, AttentionSession>>
}

/** Where the sessions with no project are, in these tests. */
const SESSIONS = '/sessions'

const appOf = ({ prs, items, sessions }: Said): App => {
  const module = (name: string, ui: UiPlugin['ui']) => ({ module: defineModule<UiPlugin>({ name, ui }) })
  return createApp(
    createPlugins(
      [
        module('other', { attention: async ({ project }) => (await items?.(project?.dir ?? SESSIONS)) ?? [] }),
        module('github', {
          attention: async ({ project }) =>
            (project ? ((await prs?.(project.dir)) ?? []) : []).map((pr): AttentionItem => ({
              kind: 'waiting',
              ...(pr.session !== undefined ? { scope: 'session', session: pr.session } : { scope: 'project' }),
              id: pr.url,
              words: 'Needs merge',
              title: pr.title,
              detail: `#${pr.number}`,
              mark: 'pull-request',
              ...(pr.createdAt !== undefined ? { since: pr.createdAt } : {}),
              fix: { label: `Open PR #${pr.number}`, href: pr.url },
            })),
        }),
        module('sessions', { sessions: async project => new Map(Object.entries((await sessions?.(project?.dir ?? SESSIONS)) ?? {})) }),
      ],
      { onError: () => {} },
    ),
  )
}

/** What waits on the person in `projects`, and the projects read whole, as the modules of `said` say. */
const build = (projects: ProjectSummary[], said: Said = {}) => buildWaiting(projects, appOf(said))

/** A session's question, as the module that asks says it. */
const asks = (session: string, since = '2026-07-16T00:00:00Z'): AttentionItem => ({ kind: 'waiting', scope: 'session', session, id: `${session}:gate-1`, words: 'Needs answer', title: session, mark: 'question', since })

test('build rolls up open PRs across projects, newest first', async () => {
  const prsByPath: Record<string, OpenPr[]> = {
    '/a': [
      { number: 7, title: 'add cart', url: 'u7', createdAt: '2026-07-10T00:00:00Z' },
    ],
    '/b': [{ number: 3, title: 'fix login', url: 'u3', createdAt: '2026-07-15T00:00:00Z' }],
    '/c': [], // no open PRs -> contributes nothing
  }
  const prs = async (cwd: string): Promise<OpenPr[]> => prsByPath[cwd] ?? []
  const { items } = await build([project('a', '/a'), project('b', '/b'), project('c', '/c')], { prs })

  assert.deepEqual(
    items.map(i => ({ project: i.projectId, detail: i.detail, title: i.title })),
    [
      { project: 'b', detail: '#3', title: 'fix login' },
      { project: 'a', detail: '#7', title: 'add cart' },
    ],
  )
  // Each is github's, about its project (no session here opened it): it needs merging, and its page on the git host fixes it.
  assert.deepEqual(items[0], { kind: 'waiting', module: 'github', scope: 'project', id: 'u3', words: 'Needs merge', title: 'fix login', detail: '#3', mark: 'pull-request', since: '2026-07-15T00:00:00Z', fix: { label: 'Open PR #3', href: 'u3' }, projectId: 'b', projectName: 'b' })
})

test('build skips a project whose PR lookup throws, and does not call it read (#1623)', async () => {
  const prs = async (cwd: string): Promise<OpenPr[]> => {
    if (cwd === '/boom') throw new Error('gh exploded')
    return [{ number: 1, title: 'ok', url: 'u1' }]
  }
  const { items, whole } = await build([project('boom', '/boom'), project('ok', '/ok')], { prs })
  assert.deepEqual(items.map(i => i.projectId), ['ok'])
  // Both projects contributed nothing visible about /boom; only `whole` says which silence was real.
  assert.deepEqual(whole, ['ok', 'session'])
})

test('build calls a project read when it answers with nothing (#1623)', async () => {
  const prs = async (): Promise<OpenPr[]> => []
  const { items, whole } = await build([project('quiet', '/quiet')], { prs })
  assert.deepEqual(items, [])
  assert.deepEqual(whole, ['quiet', 'session'])
})

test('build returns [] when nothing is open anywhere', async () => {
  const prs = async (): Promise<OpenPr[]> => []
  assert.deepEqual((await build([project('a', '/a')], { prs })).items, [])
})

test('build dedupes a PR shared by two registered projects (same repo), keeping one', async () => {
  const shared: OpenPr = { number: 285, title: 'release', url: 'https://gh/pr/285', createdAt: '2026-07-05T00:00:00Z' }
  const prs = async (): Promise<OpenPr[]> => [shared] // both projects resolve to the same repo
  const { items } = await build([project('root', '/repo'), project('sub', '/repo/packages/x')], { prs })
  assert.deepEqual(items.map(i => i.detail), ['#285'])
})

test("an item's key is its project, its module, and its own id there, else what it is about", () => {
  const item = (over: Partial<Waiting>): Waiting => ({ kind: 'waiting', module: 'github', scope: 'project', words: 'Needs merge', projectId: 'a', projectName: 'a', ...over })
  assert.equal(waitingKey(item({ id: 'https://gh/pr/1' })), 'a:github:https://gh/pr/1')
  assert.equal(waitingKey(item({ module: 'tickets', scope: 'session', session: 'r1' })), 'a:tickets:session:r1')
  // A question with no time of its own has the id `question` in every session, so two agents parked in one project would share
  // an identity without the session in the question's id — and the dedupe would announce only one of them.
  const parked = item({ module: 'ask', scope: 'session' })
  assert.notEqual(waitingKey({ ...parked, session: 'r1', id: 'r1:question' }), waitingKey({ ...parked, session: 'r2', id: 'r2:question' }))
})

test('the projects are read at once, not one after the other', async () => {
  let started = 0
  let release: () => void = () => {}
  const gate = new Promise<void>(resolve => (release = resolve))
  const prs = async (): Promise<OpenPr[]> => {
    started++
    if (started === 2) release()
    await gate
    return []
  }
  const read = build([project('a', '/a'), project('b', '/b')], { prs })
  await Promise.race([read, new Promise((_, reject) => setTimeout(() => reject(new Error('the second project waited for the first')), 1000))])
  assert.equal(started, 2)
})

test('a project whose sessions cannot be read lists nothing, and is not called read (#1623)', async () => {
  const sessions = async (cwd: string) => (cwd === '/a' ? Promise.reject(new Error('store unreadable')) : {})
  const { items, whole } = await build([project('a', '/a')], { prs: async () => [{ number: 7, title: 'open', url: 'u7' }], sessions })
  // What the modules did say is still shown, but the project is not a baseline.
  assert.deepEqual(items.map(i => i.detail), ['#7'])
  assert.deepEqual(whole, ['session'])
})

test("a request said of a session and by its own project with none is the session's: its row opens the session", async () => {
  const url = 'https://github.com/me/oa-newuser/pull/11'
  const prs = async (cwd: string): Promise<OpenPr[]> => [{ number: 11, title: 'Add a line', url, createdAt: '2026-11-26T16:00:00Z', ...(cwd === '/tp' ? { session: 'r1' } : {}) }]
  const both = [project('oa-newuser', '/oa'), project('test-project', '/tp')]
  // Either order of the projects: the session's is kept.
  for (const projects of [both, [...both].reverse()]) {
    assert.deepEqual((await build(projects, { prs })).items.map(item => [item.scope, item.session, item.projectId]), [['session', 'r1', 'test-project']])
  }
})

test("every module's items are listed together, newest first, each in its project; what is to set up is not waiting", async () => {
  const items = (cwd: string): AttentionItem[] => (cwd === '/b' ? [asks('r1'), { kind: 'setup', scope: 'computer', words: 'Chrome is missing' }] : [])
  const read = await build([project('a', '/a'), project('b', '/b')], { items, prs: async cwd => (cwd === '/a' ? [{ number: 5, title: 'pr', url: 'u5', createdAt: '2026-07-10T00:00:00Z' }] : []) })
  assert.deepEqual(read.items.map(i => [i.module, i.words, i.projectId]), [['other', 'Needs answer', 'b'], ['github', 'Needs merge', 'a']])
  assert.deepEqual(read.whole, ['a', 'b', 'session'])
})

test('a module that cannot say what waits leaves its project not read whole, and the rest is still listed', async () => {
  const items = (cwd: string): AttentionItem[] => {
    if (cwd === '/a') throw new Error('no tickets today')
    return []
  }
  const read = await build([project('a', '/a')], { items, prs: async () => [{ number: 5, title: 'pr', url: 'u5' }] })
  assert.deepEqual(read.items.map(i => i.detail), ['#5'])
  assert.deepEqual(read.whole, ['session'], 'so the notifier does not take its silence for a baseline')
})

test('a session with no project that waits is in the list too, and in the list of each project it is under', async () => {
  const { items } = await build([project('a', '/a')], { items: cwd => (cwd === SESSIONS ? [asks('s1'), asks('s2')] : []), sessions: async cwd => (cwd === SESSIONS ? { s1: { under: ['a'] }, s2: {} } : {}) })
  assert.deepEqual(items.map(item => [item.session, item.projectId, item.projectName, item.under]), [['s1', 'session', '', ['a']], ['s2', 'session', '', undefined]])
})

test('two checkouts of one repository list what waits on a session once, and what waits on each project in each (#1554, #2394)', async () => {
  // They share the records, so a module that reads them finds the same session in both.
  const items = (cwd: string): AttentionItem[] => (cwd === SESSIONS ? [] : [asks('session-web', '2026-11-19T10:00:00Z'), { kind: 'waiting', scope: 'project', id: 'triage', words: 'Needs triage', title: `New tickets in ${cwd}`, since: '2026-11-19T09:00:00Z' }])
  assert.deepEqual(
    (await build([project('p1', '/one'), project('p2', '/two')], { items })).items.map(i => [i.title, i.projectId]),
    [
      ['session-web', 'p1'],
      ['New tickets in /one', 'p1'],
      ['New tickets in /two', 'p2'],
    ],
  )
})

test('a session waits by its next step alone: its question first, then its push, then its merge; and on nobody while it works', async () => {
  const push: AttentionItem = { kind: 'waiting', scope: 'session', session: 'r1', id: 'unpushed:r1', words: 'Needs push', detail: '1 commit', mark: 'branch' }
  const prs = async (): Promise<OpenPr[]> => [{ number: 4, title: 'Seats', url: 'u4', session: 'r1' }]
  const words = async (items: AttentionItem[], session: AttentionSession = {}) => (await build([project('a', '/a')], { prs, items: cwd => (cwd === '/a' ? items : []), sessions: async () => ({ r1: session }) })).items.map(i => i.words)
  assert.deepEqual(await words([push, asks('r1')]), ['Needs answer'])
  assert.deepEqual(await words([push]), ['Needs push'])
  assert.deepEqual(await words([]), ['Needs merge'])
  assert.deepEqual(await words([push], { working: true }), [], 'what it pushed or opened mid-turn is listed once its agent has stopped')
})

test("an item about someone else's session says whose it is before its words; what is of no session is as it was", async () => {
  const prs = async (): Promise<OpenPr[]> => [{ number: 1, title: 'theirs', url: 'u1', session: 'r1' }, { number: 2, title: 'mine', url: 'u2', session: 'r2' }, { number: 3, title: 'no session', url: 'u3' }]
  const { items } = await build([project('a', '/a')], { prs, sessions: async () => ({ r1: { whose: 'Rom' }, r2: {} }) })
  assert.deepEqual(items.map(i => i.words), ['Rom · Needs merge', 'Needs merge', 'Needs merge'])
})
