import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fakePlugins } from '@openagt/plugins/testing'
import type { SessionPlugin } from '../plugin.js'
import { fakeSessions, pluginsWithSessions, runSummary } from '../testing.js'
import type { LocalSessions } from './host.js'
import { projectSessions, sessionsOf } from './sessions-of.js'

const PROJECT = { id: 'p', name: 'p', dir: '/p' }
const RUN = '2026-09-16T14-01-00-000Z'

/** The sessions of a call made in {@link PROJECT}, on `given`. */
const inProject = (given: Partial<LocalSessions>, caller?: Parameters<typeof projectSessions>[0]['caller']) =>
  projectSessions({ plugins: pluginsWithSessions(given), project: async () => PROJECT, ...(caller ? { caller } : {}) })

test("this computer's sessions are opened once for the modules of an app, the way a module says where one does", async () => {
  let opened = 0
  const plugins = fakePlugins<SessionPlugin>({ sessions: { open: () => (opened++, fakeSessions({ list: async () => [runSummary()] })) } })
  assert.equal(sessionsOf(plugins), sessionsOf(plugins))
  assert.equal(opened, 1)
  assert.deepEqual(await sessionsOf(plugins).list(undefined), [runSummary()])
  const real = fakePlugins()
  assert.equal(sessionsOf(real), sessionsOf(real), 'opened for real where no module says how')
  assert.notEqual(sessionsOf(real), sessionsOf(fakePlugins()))
})

test("a call reads the sessions of its project, all of them or the ones named; a string that is no session's id is never asked about, nor taken for all of them", async () => {
  const asked: unknown[] = []
  const found = runSummary({ id: RUN })
  const sessions = inProject({ list: async (project, wanted) => (asked.push([project?.id, wanted]), [found]) })
  assert.deepEqual(await sessions.runs(), [found])
  assert.deepEqual(await sessions.runs({ ids: [RUN, '../etc'], since: '2026-09-01T00:00:00.000Z' }), [found])
  assert.deepEqual(await sessions.runs({ ids: ['../etc'] }), [])
  assert.deepEqual(await sessions.runs({ ids: [undefined as unknown as string] }), [])
  assert.deepEqual(asked, [['p', {}], ['p', { ids: [RUN], since: '2026-09-01T00:00:00.000Z' }]])
})

test('a call in a session with no project is about the sessions with none', async () => {
  const asked: unknown[] = []
  const sessions = projectSessions({ plugins: pluginsWithSessions({ list: async project => (asked.push(project), []), steer: async run => void asked.push(run) }), project: async () => undefined })
  await sessions.runs()
  await sessions.say(RUN, { kind: 'message', text: 'go on' })
  assert.deepEqual(asked, [undefined, { id: RUN }])
})

test("a session's open questions and a line said to it go by its id; a string that is no session's id is asked nothing and told nothing", async () => {
  const question = { id: '2026-09-16T14:02:00.000Z', title: 'Which one?', options: [{ id: 'a', label: 'A' }] }
  const answer = { kind: 'answer' as const, question: 'Which one?', answer: 'A' }
  const said: unknown[] = []
  const sessions = inProject({ questions: async () => [question], steer: async (run, line) => void said.push([run, line]) })
  assert.deepEqual(await sessions.questions(RUN), [question])
  assert.deepEqual(await sessions.questions('../etc'), [])
  await sessions.say(RUN, answer)
  await assert.rejects(sessions.say('../etc', answer), /unknown session/)
  assert.deepEqual(said, [[{ id: RUN, project: PROJECT }, answer]])
  const broken = inProject({ questions: async () => Promise.reject(new Error('unreadable')) })
  assert.deepEqual(await broken.questions(RUN), [], 'one whose questions cannot be read waits on none')
})

test("what a caller says and presses is theirs, unless a message says whose it is; with no caller it is nobody's", async () => {
  const seen: unknown[] = []
  const to = { steer: async (_run: unknown, line: unknown) => void seen.push(line), note: async (_run: unknown, act: unknown) => void seen.push(act) }
  const rom = inProject(to, { login: 'brillout', name: 'Rom', owner: false, owners: ['suleimansh'] })
  const by = { login: 'brillout', name: 'Rom' }
  await rom.say(RUN, { kind: 'message', text: 'go on' })
  await rom.say(RUN, { kind: 'message', text: 'go on', by: { login: 'ana', name: 'Ana' } })
  await rom.note(RUN, 'Branch pushed')
  await inProject(to).note(RUN, 'Merged into main')
  await rom.note('../etc', 'Branch pushed')
  await rom.note(RUN, '  ')
  assert.deepEqual(seen, [
    { kind: 'message', text: 'go on', by },
    { kind: 'message', text: 'go on', by: { login: 'ana', name: 'Ana' } },
    { act: 'Branch pushed', by },
    { act: 'Merged into main' },
  ])
  await inProject({ note: async () => Promise.reject(new Error('no log')) }).note(RUN, 'Branch pushed')
})

test("what a press did is written down on a session by its id, as a module's facts", async () => {
  const written: unknown[] = []
  const sessions = inProject({ record: async (run, facts) => void written.push([run.id, facts]) })
  const facts = { github: { pr: { number: 5, url: 'https://github.com/o/r/pull/5' } } }
  await sessions.record(RUN, facts)
  await assert.rejects(sessions.record('../etc', facts), /unknown session/)
  await assert.rejects(sessions.record(RUN, null as never), /one slice per module/)
  assert.deepEqual(written, [[RUN, facts]])
})
