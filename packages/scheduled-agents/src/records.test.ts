import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { markerCard, recordSession, writeMarker, listSessions } from '@openagt/sessions'
import { automationOfSession, inFlight, lastSessions, lastStart } from './records.js'
import { parseInterval } from './pace.js'
import type { Schedule } from './schedule.js'
import { removeRepo, testRepo } from './testing.js'

// The sessions an automation has, counted off agent-runner's records on the real branch, every computer's.

const mark = { host: 'this-box', pid: 4242 }
const NONE: Schedule = { automations: [], unreadable: [] }

/** A schedule of skills' commands, by name. */
const skills = (...names: string[]): Schedule => ({ automations: names.map(name => ({ name, cap: 1, dir: '.claude/skills', dirs: ['.claude/skills'] })), unreadable: [] })

test("a session whose prompt is the name of an automation kept on this computer counts for that automation, whatever its text was when it ran, and on this computer alone: another person's automation of the same name is another one", async () => {
  const repo = await testRepo()
  try {
    const schedule: Schedule = { automations: [{ name: 'answer-comments', text: 'Answer each new comment below, in two lines.', cap: 1, dir: '.scheduler/automations', dirs: ['.scheduler/automations'] }], unreadable: [] }
    await writeMarker(repo, markerCard({ id: 'o1', startedAt: '2026-09-16T14:01:00.000Z', prompt: 'answer-comments', driver: 'claude-code', model: 'opus', mark }))
    await recordSession(repo, { id: 'o0', startedAt: '2026-09-16T09:00:00.000Z', status: 'done', intent: 'answer-comments', caller: { runner: { host: 'this-box' } } }, [])
    // A plain prompt that happens to be the automation's text, one that starts with its name, and the name typed as a command, are other sessions.
    await recordSession(repo, { id: 'x0', startedAt: '2026-09-16T15:00:00.000Z', status: 'done', intent: 'Answer each new comment below, in two lines.', caller: { runner: { host: 'this-box' } } }, [])
    await recordSession(repo, { id: 'x1', startedAt: '2026-09-16T15:10:00.000Z', status: 'running', intent: 'answer-comments is broken, fix it', caller: { runner: { host: 'this-box' } } }, [])
    await recordSession(repo, { id: 'x2', startedAt: '2026-09-16T15:20:00.000Z', status: 'running', intent: '/answer-comments', caller: { runner: { host: 'this-box' } } }, [])
    // A teammate keeps an automation of the same name on their computer: theirs.
    await recordSession(repo, { id: 't0', startedAt: '2026-09-16T16:00:00.000Z', status: 'running', intent: 'answer-comments', caller: { runner: { host: 'their-box' } } }, [])
    assert.equal(await lastStart(repo, 'answer-comments', schedule, 'this-box'), '2026-09-16T14:01:00.000Z')
    assert.deepEqual((await inFlight(repo, 'answer-comments', schedule, 'this-box')).map(c => c.id), ['o1'])
    assert.equal(await lastStart(repo, 'answer-comments', schedule, 'their-box'), '2026-09-16T16:00:00.000Z')
    // Where the name is a skill's automation, a session with no slash is no session of it, on any computer.
    assert.equal(await lastStart(repo, 'answer-comments', skills('answer-comments'), 'this-box'), '2026-09-16T15:20:00.000Z', 'only the one typed as a command')
  } finally {
    await removeRepo(repo)
  }
})

test("each automation's last session, with its id and its start: the latest session of an automation, and it says failed only when that session failed, so a later session that is going, ended well, was stopped or waits takes the failure's place; an automation kept on this computer counts this computer's sessions alone", async () => {
  const repo = await testRepo()
  try {
    const schedule: Schedule = { automations: [...skills('work-queue', 'update-tickets', 'triage', 'plan-tickets', 'never-ran').automations, { name: 'tidy', text: 'Tidy up.', cap: 1, dir: '.scheduler/automations', dirs: ['.scheduler/automations'] }], unreadable: [] }
    const run = (id: string, startedAt: string, status: 'done' | 'failed' | 'stopped' | 'waiting' | 'running', intent: string, host = 'this-box') => recordSession(repo, { id, startedAt, status, intent, caller: { runner: { host } } }, [])
    // Failed last, after a good one: said, with the failed session's id.
    await run('q1', '2026-09-16T09:00:00.000Z', 'done', '/work-queue')
    await run('q2', '2026-09-16T10:00:00.000Z', 'failed', '/work-queue')
    // Failed, then a later session of each other kind: no longer the last.
    await run('u1', '2026-09-16T09:00:00.000Z', 'failed', '/update-tickets')
    await run('u2', '2026-09-16T10:00:00.000Z', 'done', '/update-tickets')
    await run('t1', '2026-09-16T09:00:00.000Z', 'failed', '/triage')
    await run('t2', '2026-09-16T10:00:00.000Z', 'running', '/triage', 'their-box')
    await run('p1', '2026-09-16T09:00:00.000Z', 'failed', '/plan-tickets')
    await run('p2', '2026-09-16T10:00:00.000Z', 'stopped', '/plan-tickets')
    // An automation kept here: its own failed session counts, a teammate's later good session of that name does not.
    await run('o1', '2026-09-16T09:00:00.000Z', 'failed', 'tidy')
    await run('o2', '2026-09-16T10:00:00.000Z', 'done', 'tidy', 'their-box')
    // A failed session of no automation, and a record written by hand with no time: neither is anyone's last session.
    await run('x1', '2026-09-16T11:00:00.000Z', 'failed', 'fix the tests')
    await run('q3', 'later', 'done', '/work-queue')
    const at = '2026-09-16T10:00:00.000Z'
    const shared = { 'work-queue': { id: 'q2', at, failed: true }, 'update-tickets': { id: 'u2', at }, triage: { id: 't2', at, running: true }, 'plan-tickets': { id: 'p2', at } }
    assert.deepEqual(await lastSessions(repo, schedule, 'this-box'), { ...shared, tidy: { id: 'o1', at: '2026-09-16T09:00:00.000Z', failed: true } })
    assert.deepEqual(await lastSessions(repo, schedule, 'their-box'), { ...shared, tidy: { id: 'o2', at } })
    assert.deepEqual(await lastSessions(repo, NONE, 'this-box'), {})
  } finally {
    await removeRepo(repo)
  }
})

test('a record whose start is not a time is not counted as a start: a record written by hand cannot stop the tick', async () => {
  const repo = await testRepo()
  try {
    await recordSession(repo, { id: 'b0', startedAt: '2026-09-16T09:00:00.000Z', status: 'done', intent: '/answer-comments', caller: { runner: { host: 'this-box' } } }, [])
    await recordSession(repo, { id: 'b1', startedAt: 'yesterday', status: 'done', intent: '/answer-comments', caller: { runner: { host: 'this-box' } } }, [])
    assert.equal(await lastStart(repo, 'answer-comments', skills('answer-comments'), 'this-box'), '2026-09-16T09:00:00.000Z')
  } finally {
    await removeRepo(repo)
  }
})

test("the last start of a skill's automation is its newest card on any computer, whatever became of the session; an automation never started has none", async () => {
  const repo = await testRepo()
  try {
    await writeMarker(repo, markerCard({ id: 'a1', startedAt: '2026-09-16T14:01:00.000Z', prompt: '/work-queue', driver: 'claude-code', model: 'opus', mark }))
    await recordSession(repo, { id: 'a0', startedAt: '2026-09-16T09:00:00.000Z', status: 'done', intent: '/work-queue', caller: { runner: { host: 'other-box' } } }, [])
    await recordSession(repo, { id: 'a2', startedAt: '2026-09-16T14:02:00.000Z', status: 'failed', intent: '/work-queue', caller: { runner: { host: 'other-box' } } }, [])
    await recordSession(repo, { id: 'd1', startedAt: '2026-09-16T15:00:00.000Z', status: 'running', intent: 'a dashboard run' }, [])
    assert.equal(await lastStart(repo, 'work-queue', skills('work-queue', 'triage-quick'), 'this-box'), '2026-09-16T14:02:00.000Z')
    assert.equal(await lastStart(repo, 'triage-quick', skills('work-queue', 'triage-quick'), 'this-box'), undefined)
  } finally {
    await removeRepo(repo)
  }
})

test("in flight counts the running cards of one skill's automation, whatever the computer, and those paused while OpenAgent restarts; a card agent-runner did not write is not counted", async () => {
  const repo = await testRepo()
  try {
    await writeMarker(repo, markerCard({ id: 'a1', startedAt: '2026-09-16T14:01:00.000Z', prompt: '/work-queue', driver: 'claude-code', model: 'opus', mark }))
    await writeMarker(repo, markerCard({ id: 'a2', startedAt: '2026-09-16T14:02:00.000Z', prompt: '/work-queue', driver: 'claude-code', model: 'opus', mark: { ...mark, host: 'other-box' } }))
    await writeMarker(repo, markerCard({ id: 'b1', startedAt: '2026-09-16T14:03:00.000Z', prompt: '/triage', driver: 'claude-code', model: 'opus', mark }))
    await recordSession(repo, { ...markerCard({ id: 'a3', startedAt: '2026-09-16T14:04:00.000Z', prompt: '/work-queue', driver: 'claude-code', model: 'opus', mark }), status: 'paused' }, [])
    await recordSession(repo, { id: 'd1', startedAt: '2026-09-16T13:00:00.000Z', status: 'running', intent: 'a dashboard run' }, [])
    const schedule = skills('work-queue', 'triage')
    assert.deepEqual((await inFlight(repo, 'work-queue', schedule, 'this-box')).map(c => c.id).sort(), ['a1', 'a2', 'a3'])
    assert.deepEqual((await inFlight(repo, 'triage', schedule, 'this-box')).map(c => c.id), ['b1'])
    assert.equal((await listSessions(repo)).length, 5)
  } finally {
    await removeRepo(repo)
  }
})

test("a session counts for the skill's automation its prompt names with a slash, else for the one its first word is; a prompt that names no automation, a prompt with no slash, and a session agent-runner did not start count for none", () => {
  const schedule: Schedule = { automations: [{ name: 'triage quick', every: parseInterval('6h')!, cap: 1, dir: '.claude/skills', dirs: ['.claude/skills'] }, { name: 'triage', every: parseInterval('7d')!, cap: 1, dir: '.claude/skills', dirs: ['.claude/skills'] }, { name: 'work-queue', when: 'npx queue', cap: 1, dir: '.claude/skills', dirs: ['.claude/skills'] }, { name: 'post-merge-cleanup', every: parseInterval('1h')!, cap: 1, dir: '.claude/skills', dirs: ['.claude/skills'] }], unreadable: [] }
  const card = (intent: string) => markerCard({ id: 'x', startedAt: '2026-09-16T14:01:00.000Z', prompt: intent, driver: 'claude-code', mark })
  const of = (intent: string, among: Schedule = schedule) => automationOfSession(card(intent), among, 'this-box')
  assert.equal(of('/triage quick'), 'triage quick')
  assert.equal(of('/triage'), 'triage')
  assert.equal(of('/triage other'), 'triage', 'a word no automation has: the skill\'s own automation')
  assert.equal(of('/work-queue now'), 'work-queue')
  assert.equal(of('/post-merge-cleanup 2268'), 'post-merge-cleanup', 'what follows the automation is the automation\'s own')
  assert.equal(of('Read the docs'), undefined)
  assert.equal(of('work-queue'), undefined, 'no slash: no skill\'s automation')
  assert.equal(of('work-queue is stuck, look at it'), undefined)
  assert.equal(of('/review the open pull requests'), undefined, 'an automation nothing schedules')
  assert.equal(of('/triage quick', NONE), undefined)
  assert.equal(automationOfSession({ id: 'd1', startedAt: '2026-09-16T13:00:00.000Z', status: 'running', intent: '/triage quick' }, schedule, 'this-box'), undefined)
})

test('a session an automation resumed counts for that automation from its resume on, on the computer that resumed it: in flight while it runs, its resume as the automation\'s last start and last session; it still counts for the automation it was started for', async () => {
  const repo = await testRepo()
  try {
    const schedule = skills('work-queue', 'reply')
    const resumed = (by: string, at: string, host = 'this-box') => ({ runner: { host, resumed: { by, at } } })
    await recordSession(repo, { id: 'w1', startedAt: '2026-09-16T09:00:00.000Z', status: 'running', intent: '/work-queue', caller: resumed('reply', '2026-09-16T12:00:00.000Z') }, [])
    await recordSession(repo, { id: 'w2', startedAt: '2026-09-16T10:00:00.000Z', status: 'failed', intent: '/work-queue', caller: resumed('reply', '2026-09-16T11:00:00.000Z') }, [])
    // Resumed on another computer, and resumed by hand since (no automation on its mark): neither is this automation's.
    await recordSession(repo, { id: 'w3', startedAt: '2026-09-16T10:30:00.000Z', status: 'running', intent: '/work-queue', caller: resumed('reply', '2026-09-16T13:00:00.000Z', 'their-box') }, [])
    await recordSession(repo, { id: 'w4', startedAt: '2026-09-16T10:40:00.000Z', status: 'running', intent: '/work-queue', caller: { runner: { host: 'this-box' } } }, [])
    assert.deepEqual((await inFlight(repo, 'reply', schedule, 'this-box')).map(c => c.id), ['w1'])
    assert.equal(await lastStart(repo, 'reply', schedule, 'this-box'), '2026-09-16T12:00:00.000Z')
    const last = await lastSessions(repo, schedule, 'this-box')
    assert.deepEqual(last['reply'], { id: 'w1', at: '2026-09-16T12:00:00.000Z', running: true })
    // The automation it was started for keeps counting it, by its own start.
    assert.deepEqual(last['work-queue'], { id: 'w4', at: '2026-09-16T10:40:00.000Z', running: true })
    assert.deepEqual((await inFlight(repo, 'work-queue', schedule, 'this-box')).map(c => c.id).sort(), ['w1', 'w3', 'w4'])
    assert.equal(await lastStart(repo, 'reply', schedule, 'their-box'), '2026-09-16T13:00:00.000Z')
  } finally {
    await removeRepo(repo)
  }
})
