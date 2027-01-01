import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fakePlugins } from '@openagt/plugins/testing'
import type { SessionPlugin } from '../plugin.js'
import { fakeSessions, pluginsWithSessions, sessionSummary } from '../testing.js'
import type { LocalSessions } from './host.js'
import { projectSessions, sessionsOf } from './sessions-of.js'

const PROJECT = { id: 'p', name: 'p', dir: '/p' }
const SESSION = '2026-09-16T14-01-00-000Z'

/** The sessions of a call made in {@link PROJECT}, on `given`. */
const inProject = (given: Partial<LocalSessions>, caller?: Parameters<typeof projectSessions>[0]['caller']) =>
  projectSessions({ plugins: pluginsWithSessions(given), project: async () => PROJECT, ...(caller ? { caller } : {}) })

test("this computer's sessions are opened once for the modules of an app, the way a module says where one does", async () => {
  let opened = 0
  const plugins = fakePlugins<SessionPlugin>({ sessions: { open: () => (opened++, fakeSessions({ list: async () => [sessionSummary()] })) } })
  assert.equal(sessionsOf(plugins), sessionsOf(plugins))
  assert.equal(opened, 1)
  assert.deepEqual(await sessionsOf(plugins).list(undefined), [sessionSummary()])
  const real = fakePlugins()
  assert.equal(sessionsOf(real), sessionsOf(real), 'opened for real where no module says how')
  assert.notEqual(sessionsOf(real), sessionsOf(fakePlugins()))
})

test("a call reads the sessions of its project, all of them or the ones named; a string that is no session's id is never asked about, nor taken for all of them", async () => {
  const asked: unknown[] = []
  const found = sessionSummary({ id: SESSION })
  const sessions = inProject({ list: async (project, wanted) => (asked.push([project?.id, wanted]), [found]) })
  assert.deepEqual(await sessions.sessions(), [found])
  assert.deepEqual(await sessions.sessions({ ids: [SESSION, '../etc'], since: '2026-09-01T00:00:00.000Z' }), [found])
  assert.deepEqual(await sessions.sessions({ ids: ['../etc'] }), [])
  assert.deepEqual(await sessions.sessions({ ids: [undefined as unknown as string] }), [])
  assert.deepEqual(asked, [['p', {}], ['p', { ids: [SESSION], since: '2026-09-01T00:00:00.000Z' }]])
})

test('a call in a session with no project is about the sessions with none', async () => {
  const asked: unknown[] = []
  const sessions = projectSessions({ plugins: pluginsWithSessions({ list: async project => (asked.push(project), []), steer: async session => void asked.push(session) }), project: async () => undefined })
  await sessions.sessions()
  await sessions.say(SESSION, { kind: 'message', text: 'go on' })
  assert.deepEqual(asked, [undefined, { id: SESSION }])
})

test("a session's open questions and a line said to it go by its id; a string that is no session's id is asked nothing and told nothing", async () => {
  const question = { id: '2026-09-16T14:02:00.000Z', title: 'Which one?', options: [{ id: 'a', label: 'A' }] }
  const answer = { kind: 'answer' as const, question: 'Which one?', answer: 'A' }
  const said: unknown[] = []
  const sessions = inProject({ questions: async () => [question], steer: async (session, line) => void said.push([session, line]) })
  assert.deepEqual(await sessions.questions(SESSION), [question])
  assert.deepEqual(await sessions.questions('../etc'), [])
  await sessions.say(SESSION, answer)
  await assert.rejects(sessions.say('../etc', answer), /unknown session/)
  assert.deepEqual(said, [[{ id: SESSION, project: PROJECT }, answer]])
  const broken = inProject({ questions: async () => Promise.reject(new Error('unreadable')) })
  assert.deepEqual(await broken.questions(SESSION), [], 'one whose questions cannot be read waits on none')
})

test("what a caller says and presses is theirs, unless a message says whose it is; with no caller it is nobody's", async () => {
  const seen: unknown[] = []
  const to = { steer: async (_run: unknown, line: unknown) => void seen.push(line), note: async (_run: unknown, act: unknown) => void seen.push(act) }
  const rom = inProject(to, { login: 'brillout', name: 'Rom', owner: false, owners: ['suleimansh'] })
  const by = { login: 'brillout', name: 'Rom' }
  await rom.say(SESSION, { kind: 'message', text: 'go on' })
  await rom.say(SESSION, { kind: 'message', text: 'go on', by: { login: 'ana', name: 'Ana' } })
  await rom.note(SESSION, 'Branch pushed')
  await inProject(to).note(SESSION, 'Merged into main')
  await rom.note('../etc', 'Branch pushed')
  await rom.note(SESSION, '  ')
  assert.deepEqual(seen, [
    { kind: 'message', text: 'go on', by },
    { kind: 'message', text: 'go on', by: { login: 'ana', name: 'Ana' } },
    { act: 'Branch pushed', by },
    { act: 'Merged into main' },
  ])
  await inProject({ note: async () => Promise.reject(new Error('no log')) }).note(SESSION, 'Branch pushed')
})

test("what a press did is written down on a session by its id, as a module's facts", async () => {
  const written: unknown[] = []
  const sessions = inProject({ record: async (session, facts) => void written.push([session.id, facts]) })
  const facts = { github: { pr: { number: 5, url: 'https://github.com/o/r/pull/5' } } }
  await sessions.record(SESSION, facts)
  await assert.rejects(sessions.record('../etc', facts), /unknown session/)
  await assert.rejects(sessions.record(SESSION, null as never), /one slice per module/)
  assert.deepEqual(written, [[SESSION, facts]])
})
