import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { runnerMark, type RunnerMark, type SessionCard } from '@openagt/sessions'
import type { AgentAccount } from '@openagt/agent-driver'
import { guestOf, type TeamCaller } from '@openagt/team'
import type { AutomationLimitArgs, AutomationRoom } from './plugin.js'
import { DEFAULT_STATE, type State } from './state.js'
import { parseInterval, type Interval } from './pace.js'
import { skillSchedule, type Automation } from './schedule.js'
import { FOUND_OPENING, FOUND_OPENING_OWN, RESUMED_OPENING, runCheck } from './check.js'
import { glance, startNow, tick, type TickDeps } from './tick.js'

// The tick's decisions with every reading injected: what it reads, in which order, and the one
// line each outcome leaves in the state. The wiring to a real project is scheduler.ts's.

const NOW = new Date('2026-09-16T14:01:00.000Z')

/** When this computer switched its automations on: two hours before the tick. */
const ON = '2026-09-16T12:00:00.250Z'

/** What a limit was asked: the agent, model and accounts of each session it was asked about. */
type Asked = Omit<AutomationLimitArgs, 'settings' | 'dir'>[]

/** A limit, as a plugin's: it answers `answer` for each session, and keeps what it was asked in `asked`. */
function limiting(answer: (args: Asked[number]) => AutomationRoom = () => ({}), asked: Asked = []): { limit: NonNullable<TickDeps['limit']>; asked: Asked } {
  return { limit: async args => (asked.push(args), answer(args)), asked }
}

/** What a limit says of a session it holds back. */
const PAST = { reason: 'every account is past the line (This computer: Current week (all models) has 10% left)' }

function running(id: string, automation: string, host = 'other-box'): SessionCard {
  return { id, startedAt: '2026-09-16T13:00:00.000Z', status: 'running', intent: `/${automation}`, caller: { runner: { host } } }
}

/** An interval as a skill writes it: `6h`. */
const every = (text: string): Interval => parseInterval(text)!

/** An automation with a check and a cap of one, its skill in Claude Code's folder alone, unless said otherwise. */
function automation(name: string, over: Partial<Automation> = { when: 'npx queue' }): Automation {
  const dir = over.dir ?? CLAUDE
  return { name, cap: 1, dir, dirs: [dir], ...over }
}

const CLAUDE = '.claude/skills'
const CODEX = '.agents/skills'

/** What the tick lists of a skill in Claude Code's folder alone beside what the skill says: the agent it is made for, and the agents that can run it. */
const ON_CLAUDE = { agent: 'claude-code', able: ['claude-code', 'opencode'] } as const

/** The same for an automation kept on this computer: made for Claude Code, and any agent can run it. */
const ANY_AGENT = { agent: 'claude-code', able: ['claude-code', 'codex', 'opencode'] } as const

interface Seen {
  markers: SessionCard[]
  withdrawn: string[]
  spawned: { id: string; prompt: string; startedAt: string; driver: string; model?: string; effort?: string; publish?: string; attached?: string; task?: string; items?: string[]; branch?: string; for?: string; automation?: string; startedBy?: string; calledBy?: string; scheduled?: string; caller?: TeamCaller; account?: string; gitAccount?: string }[]
  checks: string[]
  /** What each check was given as `$LAST_RUN`, in the order of `checks`. */
  since: string[]
  /** The sessions an automation resumed: which, what it was told, and the automation. */
  resumed: { id: string; text: string; automation: string; plugin?: string; calledBy?: string; account?: string }[]
}

/** Every automation switched on on this computer, unless the state says otherwise: an automation nobody switched on starts nothing. */
function deps(over: Partial<TickDeps> & { stateOver?: Partial<State>; automations?: Automation[]; inFlightCards?: SessionCard[]; seen?: Seen } = {}): { deps: TickDeps; seen: Seen } {
  const seen: Seen = over.seen ?? { markers: [], withdrawn: [], spawned: [], checks: [], since: [], resumed: [] }
  let ids = 0
  const cards = over.inFlightCards ?? []
  const automations = over.automations ?? [automation('work-queue')]
  const d: TickDeps = {
    state: { ...DEFAULT_STATE, on: true, switches: Object.fromEntries(automations.map(c => [c.name, ON])), ...over.stateOver },
    schedule: { automations, unreadable: [] },
    host: 'this-box',
    now: () => NOW,
    sweep: async () => {},
    // Every automation's skill is where a session's copy starts, unless a test says otherwise.
    atStart: async () => ({ ref: 'origin/main', reached: true, there: true }),
    check: async (shell, lastRun) => {
      seen.checks.push(shell)
      seen.since.push(lastRun)
      return { ok: true, stdout: '["one entry"]', stderr: '' }
    },
    // Nobody touches a switch while a tick runs, unless a test says otherwise.
    stillOn: async () => true,
    lastStart: async () => undefined,
    // A session counts for the automation its prompt names: a skill's with its slash, an automation's kept on this computer without.
    inFlight: async automation => [...cards, ...seen.markers].filter(c => c.status === 'running' && (c.intent === `/${automation}` || c.intent === automation)),
    ready: async () => ({ problems: [], warnings: [] }),
    usage: async () => undefined,
    mint: () => `2026-09-16T14-01-00-00${ids++}Z`,
    writeMarker: async card => {
      seen.markers.push(card)
      return { ok: true, changed: true, pushed: true }
    },
    withdrawMarker: async id => {
      seen.markers.splice(seen.markers.findIndex(c => c.id === id), 1)
      seen.withdrawn.push(id)
    },
    // The person's own pick: Opus on Claude Code, with no effort named, and nothing on Codex, unless a test says otherwise.
    picked: async agent => (agent === 'claude-code' ? { model: 'opus' } : {}),
    // Nothing the agent provider runs by itself is added, unless a test says otherwise.
    startsOn: async (_agent, named) => named,
    spawn: async session => {
      seen.spawned.push(session)
    },
    findSession: async () => undefined,
    busy: async () => false,
    resume: async session => {
      seen.resumed.push(session)
    },
    ...over,
  }
  return { deps: d, seen }
}

test('an interval: never started is due; a start inside the interval is not due, with the age and the interval, and runs no check; a start past it is due', async () => {
  const automations = [automation('triage-quick', { every: every('6h') }), automation('update-tickets', { every: every('1h'), when: 'gh issue list' })]
  const never = deps({ automations })
  const first = await tick(never.deps)
  assert.deepEqual(first.decisions.map(d => d.outcome.replace(/ 2026.*$/, '')), ['started', 'started'])
  assert.deepEqual(never.seen.checks, ['gh issue list'], 'the interval passed, so the check decided')

  const starts: Record<string, string> = { 'triage-quick': '2026-09-16T11:30:00.000Z', 'update-tickets': '2026-09-16T13:59:30.000Z' }
  const recent = deps({ automations, lastStart: async name => starts[name] })
  const second = await tick(recent.deps)
  assert.deepEqual(second.decisions, [
    { automation: 'triage-quick', outcome: 'not due (last start 2h ago, every 6h)' },
    { automation: 'update-tickets', outcome: 'not due (last start 1m ago, every 1h)' },
  ])
  assert.deepEqual(recent.seen.checks, [], 'no check runs while the interval holds')
  assert.equal(recent.seen.markers.length, 0)

  const old = deps({ automations, lastStart: async () => '2026-09-15T14:00:00.000Z' })
  const third = await tick(old.deps)
  assert.deepEqual(third.decisions.map(d => d.outcome.replace(/ 2026.*$/, '')), ['started', 'started'])
  assert.deepEqual(old.seen.checks, ['gh issue list'])
})

test("this computer's pace stands in for the skill's: its own interval, or whenever there is work; a pace too large to be one leaves the skill's; the recorded schedule still says the skill's", async () => {
  const automations = [automation('update-tickets', { every: every('15m'), when: 'gh issue list' }), automation('plan-tickets', { every: every('6h'), when: 'npx tickets list' }), automation('triage quick', { every: every('6h') })]
  // All three last started 20 minutes ago.
  const lastStart = async (): Promise<string> => new Date(NOW.getTime() - 20 * 60_000).toISOString()
  const skills = deps({ automations, lastStart })
  assert.deepEqual((await tick(skills.deps)).decisions.map(d => d.outcome.replace(/ 2026.*$/, '')), ['started', 'not due (last start 20m ago, every 6h)', 'not due (last start 20m ago, every 6h)'])

  const since = '2026-09-01T00:00:00.000Z'
  const mine = deps({ automations, lastStart, stateOver: { switches: { 'update-tickets': ON, 'plan-tickets': ON, 'triage quick': ON }, paces: { 'update-tickets': { every: '1h', since }, 'plan-tickets': { work: true }, 'triage quick': { every: '10m', since } } } })
  const record = await tick(mine.deps)
  assert.deepEqual(record.decisions.map(d => d.outcome.replace(/ 2026.*$/, '')), ['not due (last start 20m ago, every 1h)', 'started', 'started'])
  // Slowed down, its check never ran; "whenever there is work" asked the check alone.
  assert.deepEqual(mine.seen.checks, ['npx tickets list'])
  assert.deepEqual(record.schedule.map(automation => [automation.automation, automation.every]), [['update-tickets', '15m'], ['plan-tickets', '6h'], ['triage quick', '6h']])

  // A count no date can hold must never read as "due on every tick": it is no pace, and the skill's stands.
  const huge = deps({ automations, lastStart, stateOver: { switches: { 'plan-tickets': ON }, paces: { 'plan-tickets': { every: '100000000d', at: '10:00', since } } } })
  assert.deepEqual((await tick(huge.deps)).decisions.filter(d => d.automation === 'plan-tickets'), [{ automation: 'plan-tickets', outcome: 'not due (last start 20m ago, every 6h)' }])
})

test('a pace with a time of day: not due before that time, with the time it is due from; due from then on; a missed time starts once, at once by time alone, and from that time of day on beside a check', async () => {
  const automations = [automation('post-merge-cleanup', { every: every('1h'), when: 'gh pr list' })]
  // The computer's own local time: the 16th at 09:00, last started on the 14th at 10:02.
  const local = (day: number, hour: number, minute = 0): Date => new Date(2026, 8, day, hour, minute)
  const paces = { 'post-merge-cleanup': { every: '2d', at: '10:00', since: local(1, 8).toISOString() } }
  const early = deps({ automations, now: () => local(16, 9), lastStart: async () => local(14, 10, 2).toISOString(), stateOver: { switches: { 'post-merge-cleanup': ON }, paces } })
  assert.deepEqual((await tick(early.deps)).decisions, [{ automation: 'post-merge-cleanup', outcome: 'not due (next start from 2026-09-16 10:00, every 2d at 10:00)' }])
  assert.deepEqual(early.seen.checks, [], 'no check runs before the time')

  const onTime = deps({ automations, now: () => local(16, 10), lastStart: async () => local(14, 10, 2).toISOString(), stateOver: { switches: { 'post-merge-cleanup': ON }, paces } })
  assert.match((await tick(onTime.deps)).decisions[0]!.outcome, /^started /)
  assert.deepEqual(onTime.seen.checks, ['gh pr list'], 'from the time on, the check decides')

  // The scheduler was not running on the 16th at 10:00. Beside a check, "not before 10:00" holds on the 17th too.
  const waits = deps({ automations, now: () => local(17, 8), lastStart: async () => local(14, 10, 2).toISOString(), stateOver: { switches: { 'post-merge-cleanup': ON }, paces } })
  assert.deepEqual((await tick(waits.deps)).decisions, [{ automation: 'post-merge-cleanup', outcome: 'not due (next start from 2026-09-17 10:00, every 2d at 10:00)' }])
  assert.deepEqual(waits.seen.checks, [])
  // By time alone, the missed time is due at 08:00, once.
  const alone = [automation('post-merge-cleanup', { every: every('1h') })]
  const late = deps({ automations: alone, now: () => local(17, 8), lastStart: async () => local(14, 10, 2).toISOString(), stateOver: { switches: { 'post-merge-cleanup': ON }, paces } })
  assert.match((await tick(late.deps)).decisions[0]!.outcome, /^started /)
  const after = deps({ automations: alone, now: () => local(17, 10, 5), lastStart: async () => local(17, 8).toISOString(), stateOver: { switches: { 'post-merge-cleanup': ON }, paces } })
  assert.deepEqual((await tick(after.deps)).decisions, [{ automation: 'post-merge-cleanup', outcome: 'not due (next start from 2026-09-19 10:00, every 2d at 10:00)' }])
})

test('a due automation under its cap with usage to spare is marked on the branch, then spawned, and the state says so', async () => {
  const { deps: d, seen } = deps()
  const record = await tick(d)
  assert.deepEqual(record.decisions, [{ automation: 'work-queue', outcome: 'started 2026-09-16T14-01-00-000Z', session: '2026-09-16T14-01-00-000Z' }])
  assert.deepEqual(seen.checks, ['npx queue'])
  assert.equal(seen.markers.length, 1)
  const marker = seen.markers[0]!
  assert.equal(marker.status, 'running')
  assert.equal(marker.intent, '/work-queue')
  // On Claude Code, on the person's own pick (Opus here): neither its skill nor a pick made here names another.
  assert.deepEqual([marker.driver, marker.model], ['claude-code', 'opus'])
  // Nobody picked on this computer: the session opens its pull request.
  assert.deepEqual(marker.caller, { runner: { host: 'this-box', publish: 'pr', scheduled: 'work-queue' }, host: 'this-box', options: { 'agent-driver': { driver: 'claude-code', model: 'opus' }, publish: 'pr' }, publish: 'pr' })
  // The session is handed what its check printed; its prompt stays the command alone, as the marker's does.
  assert.deepEqual(seen.spawned, [{ id: marker.id, prompt: '/work-queue', startedAt: NOW.toISOString(), driver: 'claude-code', model: 'opus', publish: 'pr', attached: `${FOUND_OPENING}\n["one entry"]`, automation: 'work-queue', scheduled: 'work-queue' }])
})

test("an automation that would start and whose skill is not where a session's copy starts is not started, and says where it is missing; it is asked only then, after the check and the cap, before the agent provider and the usage limit are read", async () => {
  const automations = [automation('work-queue'), automation('answer-comments', { when: 'gh api comments' }), automation('triage quick', { every: every('6h') }), automation('watch-competitor', { when: 'curl reddit' }), automation('plan-tickets', { every: every('6h') })]
  const asked: string[] = []
  const order: string[] = []
  // On origin's default branch: the work-queue skill and the triage skill. The skills of the two automations a person wrote are in this copy only.
  const there = new Set(['.claude/skills/work-queue/SKILL.md', '.claude/skills/triage/SKILL.md'])
  const { deps: d, seen } = deps({
    automations,
    atStart: async file => (asked.push(file), order.push('start point'), { ref: 'origin/main', reached: true, there: there.has(file) }),
    ready: async () => (order.push('ready'), { problems: [], warnings: [] }),
    // The last ran an hour ago, so its pace says wait: nothing is asked for it.
    lastStart: async name => (name === 'plan-tickets' ? new Date(NOW.getTime() - 60 * 60_000).toISOString() : undefined),
    stateOver: { switches: { 'work-queue': ON, 'answer-comments': ON, 'triage quick': ON, 'plan-tickets': ON } },
  })
  const record = await tick(d)
  assert.deepEqual(record.decisions.map(d => [d.automation, d.outcome.replace(/^started .*/, 'started')]), [
    ['work-queue', 'started'],
    ['answer-comments', "not on origin/main: a session's copy starts from origin/main, and the automation's skill is not there"],
    ['triage quick', 'started'],
    ['watch-competitor', 'switched off on this computer'],
    ['plan-tickets', 'not due (last start 1h ago, every 6h)'],
  ])
  assert.deepEqual(asked, ['.claude/skills/work-queue/SKILL.md', '.claude/skills/answer-comments/SKILL.md', '.claude/skills/triage/SKILL.md'], 'only for an automation about to start: the file of its skill, the folder of an automation with a word being its first word')
  assert.deepEqual(seen.checks, ['npx queue', 'gh api comments'], 'its check ran first: an automation with no work is not asked about')
  assert.equal(order[0], 'start point', 'before the agent provider is probed')
  assert.equal(seen.spawned.length, 2)
  // The cap comes first: an automation with a session in flight is not asked about.
  const capped = deps({ automations: [automation('answer-comments')], inFlightCards: [running('r1', 'answer-comments')], atStart: async () => assert.fail('asked for an automation at its cap') })
  assert.match((await tick(capped.deps)).decisions[0]!.outcome, /^cap reached/)
})

test("an automation of a plugin's skill starts with nothing asked of where a session's copy starts: the session links the plugin's skill into its copy itself", async () => {
  const plugin = { dirs: [CLAUDE, CODEX], plugin: 'queue' }
  const { deps: d, seen } = deps({ automations: [automation('work-queue', { when: 'npx queue', ...plugin })], atStart: async file => assert.fail(`asked where ${file} is`) })
  const record = await tick(d)
  assert.match(record.decisions[0]!.outcome, /^started /)
  assert.deepEqual(seen.spawned.map(s => s.prompt), ['/work-queue'], 'sent as the slash command its skill teaches')
})

test("a skill that is missing where a session's copy starts says how the start point was read: origin that could not be reached, a repository with no remote", async () => {
  const offline = deps({ automations: [automation('answer-comments')], atStart: async () => ({ ref: 'origin/main', reached: false, there: false }) })
  assert.deepEqual((await tick(offline.deps)).decisions, [{ automation: 'answer-comments', outcome: "not on origin/main as this clone last saw it: a session's copy starts from origin/main, and the automation's skill is not there" }])
  const local = deps({ automations: [automation('answer-comments')], atStart: async () => ({ ref: 'HEAD', reached: true, there: false }) })
  assert.deepEqual((await tick(local.deps)).decisions, [{ automation: 'answer-comments', outcome: "not on HEAD: a session's copy starts from HEAD, and the automation's skill is not there" }])
  // Origin not reached and the skill there as last seen: the session starts, and its own fetch decides.
  const stale = deps({ automations: [automation('answer-comments')], atStart: async () => ({ ref: 'origin/main', reached: false, there: true }) })
  assert.match((await tick(stale.deps)).decisions[0]!.outcome, /^started /)
})

test("an automation whose sessions take the first task its check lists hands its session that task, one that takes all hands it all as the items its automation works on, to be named after; one that prints no list of texts, and any other automation, hands neither", async () => {
  const spawned = async (over: Partial<Automation>, stdout: string) => {
    const { deps: d, seen } = deps({ automations: [automation('work-queue', { when: 'npx queue', ...over })], check: async () => ({ ok: true, stdout, stderr: '' }) })
    await tick(d)
    assert.equal(seen.spawned.length, 1)
    assert.equal(seen.spawned[0]!.attached, `${FOUND_OPENING}\n${stdout}`, 'handed all the check printed either way')
    return [seen.spawned[0]!.task, seen.spawned[0]!.items]
  }
  const entries = '["[Login page](tickets/2026-08-01_login-page.md)","Tidy the loader"," "]'
  assert.deepEqual(await spawned({ takes: 'first' }, entries), ['[Login page](tickets/2026-08-01_login-page.md)', undefined])
  assert.deepEqual(await spawned({ takes: 'all' }, entries), [undefined, ['[Login page](tickets/2026-08-01_login-page.md)', 'Tidy the loader']])
  assert.deepEqual(await spawned({}, entries), [undefined, undefined])
  assert.deepEqual(await spawned({ takes: 'first' }, '[{"file":"a.md"}]'), [undefined, undefined])
  assert.deepEqual(await spawned({ takes: 'all' }, 'two entries'), [undefined, undefined])
})

test("an automation kept on this computer starts like any automation: its session's prompt is its name, and it is handed its text, then what its check printed; no skill folder is asked for, and nothing is asked of where a session's copy starts; the tick lists it as this computer's", async () => {
  const text = '/answer each new comment below.\n\n- Be short.'
  const own = { dir: '.scheduler/automations', dirs: ['.scheduler/automations'], text, description: 'Answer each new comment below.' }
  const automations = [automation('answer-comments', { when: 'gh api comments', ...own, editable: true }), automation('daily-notes', { every: every('1d'), ...own }), automation('work-queue')]
  const { deps: d, seen } = deps({ automations, atStart: async file => (file === '.claude/skills/work-queue/SKILL.md' ? { ref: 'origin/main', reached: true, there: true } : assert.fail(`asked where ${file} is`)) })
  const record = await tick(d)
  assert.deepEqual(record.decisions.map(d => [d.automation, d.outcome.replace(/^started .*/, 'started')]), [['answer-comments', 'started'], ['daily-notes', 'started'], ['work-queue', 'started']])
  assert.deepEqual(seen.spawned.map(s => [s.prompt, s.attached]), [
    ['answer-comments', `${text}\n\n${FOUND_OPENING_OWN}\n["one entry"]`],
    // Started by its pace alone: its text, and nothing of a check.
    ['daily-notes', text],
    ['/work-queue', `${FOUND_OPENING}\n["one entry"]`],
  ])
  assert.equal(seen.markers[0]!.intent, 'answer-comments', 'its record holds its name, which is what its sessions are counted by')
  assert.deepEqual(record.schedule, [
    // The one whose file still reads as the tool wrote it is listed as one the tool can save again and remove.
    { automation: 'answer-comments', when: 'gh api comments', description: 'Answer each new comment below.', onThisComputer: true, editable: true, ...ANY_AGENT },
    { automation: 'daily-notes', every: '1d', description: 'Answer each new comment below.', onThisComputer: true, ...ANY_AGENT },
    { automation: 'work-queue', when: 'npx queue', ...ON_CLAUDE },
  ])
  // Its own session in flight counts against its number at once, like a skill's.
  const again = await tick({ ...d, mint: () => '2026-09-16T14-02-00-000Z' })
  assert.match(again.decisions[0]!.outcome, /^cap reached \(1 in flight/)
})

test('an automation kept on this computer that is not listed is named apart from a skill whose schedule cannot be read', async () => {
  const { deps: d } = deps({ automations: [] })
  d.schedule = { automations: [], unreadable: [{ skill: 'triage', reason: 'unknown key evry' }, { skill: 'plan', reason: 'it has no schedule', own: true }] }
  assert.deepEqual((await tick(d)).decisions, [
    { automation: 'triage', outcome: 'unreadable schedule: unknown key evry' },
    { automation: 'plan', outcome: 'unlisted automation: it has no schedule' },
  ])
})

test('a check is given the time its automation last started, to the whole second, or the time it was switched on on this computer when that is later or it never started', async () => {
  const automations = [automation('answer-comments', { when: 'gh api comments' }), automation('watch-competitor', { when: 'curl reddit' }), automation('update-tickets', { when: 'npx tickets meta', every: every('15m') })]
  // The third last started a week before this computer switched it on: off means off, so it asks from the switch.
  const started: Record<string, string> = { 'answer-comments': '2026-09-16T13:40:07.912Z', 'update-tickets': '2026-09-09T13:30:00.000Z' }
  const { deps: d, seen } = deps({ automations, lastStart: async name => started[name] })
  await tick(d)
  assert.deepEqual(seen.checks.map((shell, i) => [shell, seen.since[i]]), [
    ['gh api comments', '2026-09-16T13:40:07Z'],
    // Never started: what is new since a person switched it on, not since the beginning of time.
    ['curl reddit', '2026-09-16T12:00:00Z'],
    ['npx tickets meta', '2026-09-16T12:00:00Z'],
  ])
})

test("a session's start is the moment its automation was asked about, before its check ran, on its marker and for its process alike: the next check's last start is that moment, not the seconds later the session began", async () => {
  // A clock that moves a second each time it is read: the check and the readings after it take time.
  let reads = 0
  const now = (): Date => new Date(NOW.getTime() + 1000 * reads++)
  const { deps: d, seen } = deps({ automations: [automation('answer-comments', { when: 'gh api comments' })], now })
  let checkedAt = ''
  d.check = async () => ((checkedAt = now().toISOString()), { ok: true, stdout: '[1]', stderr: '' })
  const record = await tick(d)
  const started = seen.spawned[0]!.startedAt
  assert.ok(started < checkedAt, `the start ${started} is before the check ran at ${checkedAt}`)
  assert.ok(record.at <= started, 'and not before the tick began')
  assert.equal(seen.markers[0]!.startedAt, started, 'the marker names the same start')
})

test('a session handed a cut output is told the time its check was given, so its agent can ask again for what was cut', async () => {
  const { deps: d, seen } = deps({ automations: [automation('answer-comments', { when: 'gh api comments' })], check: async () => ({ ok: true, stdout: 'x'.repeat(9000), stderr: '' }), lastStart: async () => '2026-09-16T13:40:07.912Z' })
  await tick(d)
  assert.match(seen.spawned[0]!.attached!, /; it asked what is new since 2026-09-16T13:40:07Z\)$/)
})

test('a session is handed what its check printed, and only a session a check started: an automation its pace alone starts is handed nothing', async () => {
  const automations = [automation('answer-comments', { when: 'gh api comments' }), automation('plan-tickets', { every: every('6h') }), automation('update-tickets', { when: 'npx tickets meta', every: every('15m') })]
  const printed: Record<string, string> = { 'gh api comments': '\n[{"url":"https://example.test/1","by":"someone"}]\n', 'npx tickets meta': 'first import' }
  const { deps: d, seen } = deps({ automations, check: async shell => ({ ok: true, stdout: printed[shell]!, stderr: '' }) })
  await tick(d)
  assert.deepEqual(seen.spawned.map(s => [s.prompt, s.attached]), [
    ['/answer-comments', `${FOUND_OPENING}\n[{"url":"https://example.test/1","by":"someone"}]`],
    ['/plan-tickets', undefined],
    ['/update-tickets', `${FOUND_OPENING}\nfirst import`],
  ])
})

test("this computer's publish pick goes on the marker and to the spawned session: a pull request where nobody picked, no level for an automation that says how its sessions finish; the recorded schedule says what the skills say, with what each skill says it does", async () => {
  const TICKETS = 'Only updates tickets. It never opens a pull request.'
  const automations = [automation('work-queue', { when: 'npx queue', waitsFor: 'when the queue holds a task', description: 'Work one queued task.', finishes: TICKETS }), automation('triage quick', { every: every('6h') }), automation('plan-tickets', { every: every('6h') })]
  const { deps: d, seen } = deps({ automations, stateOver: { switches: { 'work-queue': ON, 'triage quick': ON, 'plan-tickets': ON }, publishes: { 'work-queue': 'merge', 'triage quick': 'merge' } } })
  const record = await tick(d)
  // The card says the agent each session is on, as its options' agent-driver slice.
  const OPUS = { driver: 'claude-code', model: 'opus' }
  assert.deepEqual(seen.markers.map(m => m.caller), [
    { runner: { host: 'this-box', scheduled: 'work-queue' }, host: 'this-box', options: { 'agent-driver': OPUS } },
    { runner: { host: 'this-box', publish: 'merge', scheduled: 'triage quick' }, host: 'this-box', options: { 'agent-driver': OPUS, publish: 'merge' }, publish: 'merge' },
    { runner: { host: 'this-box', publish: 'pr', scheduled: 'plan-tickets' }, host: 'this-box', options: { 'agent-driver': OPUS, publish: 'pr' }, publish: 'pr' },
  ])
  assert.deepEqual(seen.spawned.map(s => [s.prompt, s.publish]), [['/work-queue', undefined], ['/triage quick', 'merge'], ['/plan-tickets', 'pr']])
  assert.deepEqual(record.schedule, [
    { automation: 'work-queue', when: 'npx queue', waitsFor: 'when the queue holds a task', description: 'Work one queued task.', finishes: TICKETS, ...ON_CLAUDE },
    { automation: 'triage quick', every: '6h', ...ON_CLAUDE },
    { automation: 'plan-tickets', every: '6h', ...ON_CLAUDE },
  ])
})

test('an automation with a word after its folder name: the whole name is what the switch, the interval, the marker and the decision carry, and the prompt is the name with a slash', async () => {
  const automations = [automation('triage quick', { every: every('6h') }), automation('triage consensual', { every: every('7d') })]
  const started: Record<string, string> = { 'triage consensual': '2026-09-15T14:00:00.000Z' }
  const { deps: d, seen } = deps({ automations, lastStart: async name => started[name], stateOver: { switches: { 'triage quick': ON } } })
  const record = await tick(d)
  assert.deepEqual(record.decisions, [
    { automation: 'triage quick', outcome: 'started 2026-09-16T14-01-00-000Z', session: '2026-09-16T14-01-00-000Z' },
    { automation: 'triage consensual', outcome: 'switched off on this computer' },
  ])
  assert.equal(seen.markers[0]!.intent, '/triage quick')
  assert.deepEqual(seen.spawned, [{ id: '2026-09-16T14-01-00-000Z', prompt: '/triage quick', startedAt: NOW.toISOString(), driver: 'claude-code', model: 'opus', publish: 'pr', automation: 'triage quick', scheduled: 'triage quick' }])
  assert.deepEqual(record.schedule, [
    { automation: 'triage quick', every: '6h', ...ON_CLAUDE },
    { automation: 'triage consensual', every: '7d', ...ON_CLAUDE },
  ])

  // The interval is the whole name's: the consensual start is not the quick one's.
  const paced = deps({ automations, lastStart: async name => started[name] })
  const second = await tick(paced.deps)
  assert.deepEqual(second.decisions.map(dec => dec.outcome.replace(/ 2026.*$/, '')), ['started', 'not due (last start 1d ago, every 7d)'])
})

test('off: the sweep still runs, nothing is decided', async () => {
  let swept = false
  const { deps: d, seen } = deps({ stateOver: { on: false }, sweep: async () => { swept = true } })
  const record = await tick(d)
  assert.equal(record.note, 'off')
  assert.equal(swept, true)
  assert.deepEqual(record.decisions, [])
  assert.deepEqual(seen.checks, [])
})

test('every automation starts switched off: it is not started, and says so, until a person switches it on on this computer', async () => {
  const automations = [automation('work-queue'), automation('post-merge-cleanup', { every: every('1d') })]
  const nobody = deps({ automations, stateOver: { switches: {} } })
  const record = await tick(nobody.deps)
  assert.deepEqual(record.decisions, [
    { automation: 'work-queue', outcome: 'switched off on this computer' },
    { automation: 'post-merge-cleanup', outcome: 'switched off on this computer' },
  ])
  // Switched off, its check never ran.
  assert.deepEqual(nobody.seen.checks, [])
  // The tick lists what the skills say, whatever this computer switched.
  assert.deepEqual(record.schedule, [
    { automation: 'work-queue', when: 'npx queue', ...ON_CLAUDE },
    { automation: 'post-merge-cleanup', every: '1d', ...ON_CLAUDE },
  ])

  const switched = deps({ automations, stateOver: { switches: { 'post-merge-cleanup': ON } } })
  const after = await tick(switched.deps)
  assert.deepEqual(after.decisions.map(d => [d.automation, d.outcome.split(' ')[0]]), [['work-queue', 'switched'], ['post-merge-cleanup', 'started']])
  assert.deepEqual(switched.seen.checks, [])

  // A state edited by hand: anything but a time is off.
  const edited = deps({ automations, stateOver: { switches: { 'work-queue': 'yes' as never } } })
  assert.equal((await tick(edited.deps)).decisions[0]!.outcome, 'switched off on this computer')
})

test('no skill schedules an automation: no decisions, and the note says so', async () => {
  const { deps: d } = deps({ automations: [] })
  const record = await tick(d)
  assert.equal(record.note, 'no automations in this project')
  assert.deepEqual(record.schedule, [])
})

test('the checks in order: not an automation of its agent provider, check failed, not due, cap reached, usage limit', async () => {
  // Its skill is only in the folder another agent provider reads, and a person picked Claude Code for it here: Claude Code would be handed an automation it finds no skill for.
  const picked = { switches: { 'work-queue': ON }, runsOn: { 'work-queue': 'claude-code' as const } }
  const elsewhere = deps({ automations: [automation('work-queue', { when: 'npx queue', dir: CODEX })], stateOver: picked })
  assert.deepEqual((await tick(elsewhere.deps)).decisions, [{ automation: 'work-queue', outcome: 'not an automation of Claude Code: its skill is only under .agents/skills, not .claude/skills' }])
  assert.deepEqual(elsewhere.seen.checks, [], 'an automation that cannot run is not checked')
  assert.deepEqual(elsewhere.seen.spawned, [])
  // Said before the switch: a person reads why switching it on would start nothing.
  const unswitched = deps({ automations: elsewhere.deps.schedule.automations, stateOver: { ...picked, switches: {} } })
  assert.match((await tick(unswitched.deps)).decisions[0]!.outcome, /^not an automation of Claude Code/)
  // The other way round, by what its skill says: made for Codex, and only in Claude Code's folder. Every folder that holds it is named.
  const forCodex = deps({ automations: [automation('work-queue', { when: 'npx queue', agent: 'codex' }), automation('review', { when: 'x', agent: 'codex', dirs: [CLAUDE, '.cursor/skills'] })] })
  assert.deepEqual((await tick(forCodex.deps)).decisions.map(d => d.outcome), ['not an automation of Codex: its skill is only under .claude/skills, not .agents/skills', 'not an automation of Codex: its skill is only under .claude/skills and .cursor/skills, not .agents/skills'])

  const failed = deps({ check: async () => ({ ok: false, stdout: '', stderr: 'npm ERR! missing script\nnot found: queue' }) })
  assert.deepEqual((await tick(failed.deps)).decisions, [{ automation: 'work-queue', outcome: 'check failed: not found: queue' }])

  const notDue = deps({ check: async () => ({ ok: true, stdout: '[]\n', stderr: '' }) })
  assert.deepEqual((await tick(notDue.deps)).decisions, [{ automation: 'work-queue', outcome: 'not due' }])
  // What a check that went well says on stderr is in the log (#3037).
  const lines: string[] = []
  const said = deps({ check: async () => ({ ok: true, stdout: '[]\n', stderr: 'a comment reaches no agent: it is closed\n' }) })
  await tick({ ...said.deps, log: line => void lines.push(line) })
  assert.deepEqual(lines, ['[scheduler] work-queue: a comment reaches no agent: it is closed'])

  const limit = limiting()
  const capped = deps({ inFlightCards: [running('2026-09-16T13-00-00-000Z', 'work-queue')], limit: limit.limit })
  assert.deepEqual((await tick(capped.deps)).decisions, [{ automation: 'work-queue', outcome: 'cap reached (1 in flight: 2026-09-16T13-00-00-000Z on other-box)', held: 'busy' }])
  assert.deepEqual(limit.asked, [], 'the limit is asked only when everything else says start')
  assert.deepEqual(capped.seen.markers, [])

  const spent = deps(limiting(() => PAST))
  assert.deepEqual((await tick(spent.deps)).decisions, [{ automation: 'work-queue', outcome: `automation limit: ${PAST.reason}`, held: 'automation-limit' }])
  assert.deepEqual(spent.seen.spawned, [])
})

test('an agent provider that cannot start starts nothing: said once per tick, before the limit is asked, and nothing is marked', async () => {
  let reads = 0
  const limit = limiting()
  const { deps: d, seen } = deps({
    automations: [automation('a', { when: 'x' }), automation('b', { when: 'y' })],
    ready: async () => { reads++; return { problems: ['`claude` is not signed in. Run `claude auth login`, then start again.'], warnings: [] } },
    limit: limit.limit,
  })
  assert.deepEqual((await tick(d)).decisions, [
    { automation: 'a', outcome: 'not ready: `claude` is not signed in. Run `claude auth login`, then start again.', held: 'not-ready' },
    { automation: 'b', outcome: 'not ready: `claude` is not signed in. Run `claude auth login`, then start again.', held: 'not-ready' },
  ])
  assert.equal(reads, 1)
  assert.deepEqual(limit.asked, [])
  assert.deepEqual(seen.markers, [])

  const capped = deps({ inFlightCards: [running('2026-09-16T13-00-00-000Z', 'work-queue')], ready: async () => { reads++; return { problems: [], warnings: [] } } })
  await tick(capped.deps)
  assert.equal(reads, 1, 'the agent is asked only when everything cheaper says start')
})

test("with no limit, a due session starts on the account sessions take: no account is named, and nothing of the usage is asked", async () => {
  const { deps: d, seen } = deps({ accounts: async () => [{ name: 'This computer' }] })
  assert.match((await tick(d)).decisions[0]!.outcome, /^started /)
  assert.equal(seen.spawned[0]!.account, undefined)
})

test("a marker that lands past the cap is withdrawn: the first `cap` ids in time order are the sessions", async () => {
  // Another computer's marker landed between this tick's count and its write, with an earlier id.
  const cards: SessionCard[] = []
  const { deps: d, seen } = deps({ inFlightCards: cards })
  const write = d.writeMarker
  d.writeMarker = async card => {
    cards.push(running('2026-09-16T14-00-59-000Z', 'work-queue'))
    return write(card)
  }
  const record = await tick(d)
  assert.deepEqual(seen.withdrawn, ['2026-09-16T14-01-00-000Z'])
  assert.deepEqual(seen.spawned, [])
  assert.deepEqual(record.decisions, [{ automation: 'work-queue', outcome: 'cap reached (1 in flight: 2026-09-16T14-00-59-000Z on other-box)', held: 'busy' }])
})

test('with a cap of two, the marker within the cap keeps its place even when a later one lands too', async () => {
  const cards: SessionCard[] = []
  const { deps: d, seen } = deps({ automations: [automation('work-queue', { when: 'npx queue', cap: 2 })], inFlightCards: cards })
  const write = d.writeMarker
  d.writeMarker = async card => {
    cards.push(running('2026-09-16T14-01-30-000Z', 'work-queue'))
    return write(card)
  }
  await tick(d)
  assert.deepEqual(seen.withdrawn, [])
  assert.equal(seen.spawned.length, 1)
})

test("this computer's number of agents at once stands in for the skill's, against every computer's sessions: a second one starts under a number of two, none under a number of one where the skill allows two; a marker is ranked by this computer's number", async () => {
  const one = running('2026-09-16T13-00-00-000Z', 'work-queue')
  // The skill says one at a time; this computer's person says two: with one in flight on another computer, a second starts here.
  const more = deps({ inFlightCards: [one], stateOver: { switches: { 'work-queue': ON }, agents: { 'work-queue': 2 } } })
  assert.match((await tick(more.deps)).decisions[0]!.outcome, /^started /)
  assert.equal(more.seen.spawned.length, 1)
  // Two in flight: this computer's number is reached.
  const full = deps({ inFlightCards: [one, running('2026-09-16T13-30-00-000Z', 'work-queue', 'third-box')], stateOver: { switches: { 'work-queue': ON }, agents: { 'work-queue': 2 } } })
  assert.deepEqual((await tick(full.deps)).decisions, [{ automation: 'work-queue', outcome: 'cap reached (2 in flight: 2026-09-16T13-00-00-000Z on other-box, 2026-09-16T13-30-00-000Z on third-box)', held: 'busy' }])

  // The skill allows two; this computer's person says one: with one in flight anywhere, nothing starts here.
  const fewer = deps({ automations: [automation('work-queue', { when: 'npx queue', cap: 2 })], inFlightCards: [one], stateOver: { switches: { 'work-queue': ON }, agents: { 'work-queue': 1 } } })
  assert.match((await tick(fewer.deps)).decisions[0]!.outcome, /^cap reached \(1 in flight/)
  assert.deepEqual(fewer.seen.markers, [])
  // The recorded schedule says the skill's number, and only when it is more than one.
  assert.deepEqual((await tick(fewer.deps)).schedule, [{ automation: 'work-queue', when: 'npx queue', agents: 2, ...ON_CLAUDE }])
  assert.deepEqual((await tick(more.deps)).schedule, [{ automation: 'work-queue', when: 'npx queue', ...ON_CLAUDE }])

  // Another computer's marker lands first: under this computer's number of two its own marker ranks second and stays.
  const cards: SessionCard[] = []
  const raced = deps({ inFlightCards: cards, stateOver: { switches: { 'work-queue': ON }, agents: { 'work-queue': 2 } } })
  const write = raced.deps.writeMarker
  raced.deps.writeMarker = async card => {
    cards.push(running('2026-09-16T14-00-59-000Z', 'work-queue'))
    return write(card)
  }
  await tick(raced.deps)
  assert.deepEqual(raced.seen.withdrawn, [])
  assert.equal(raced.seen.spawned.length, 1)

  // The other way: the skill allows two, this computer's person says one, and another computer's marker lands first: this computer's is withdrawn.
  const fewerCards: SessionCard[] = []
  const lost = deps({ automations: [automation('work-queue', { when: 'npx queue', cap: 2 })], inFlightCards: fewerCards, stateOver: { switches: { 'work-queue': ON }, agents: { 'work-queue': 1 } } })
  const writeLost = lost.deps.writeMarker
  lost.deps.writeMarker = async card => {
    fewerCards.push(running('2026-09-16T14-00-59-000Z', 'work-queue'))
    return writeLost(card)
  }
  const record = await tick(lost.deps)
  assert.deepEqual(lost.seen.withdrawn, ['2026-09-16T14-01-00-000Z'])
  assert.deepEqual(lost.seen.spawned, [])
  assert.match(record.decisions[0]!.outcome, /^cap reached \(1 in flight/)
})

test('a marker that could not be written is withdrawn and nothing is spawned', async () => {
  const { deps: d, seen } = deps({ writeMarker: async () => ({ ok: false, error: 'no space left on device' }) })
  const record = await tick(d)
  assert.deepEqual(record.decisions, [{ automation: 'work-queue', outcome: 'not started: its record could not be written: no space left on device' }])
  assert.deepEqual(seen.withdrawn, ['2026-09-16T14-01-00-000Z'])
  assert.deepEqual(seen.spawned, [])
})

test("a skill's unreadable schedule is named in the state and the readable automations still run", async () => {
  const { deps: d, seen } = deps()
  d.schedule = { automations: d.schedule.automations, unreadable: [{ skill: 'triage', reason: 'automation 2: unknown key evry' }] }
  const record = await tick(d)
  assert.deepEqual(record.decisions.map(x => [x.automation, x.outcome.replace(/ 2026.*$/, '')]), [['triage', 'unreadable schedule: automation 2: unknown key evry'], ['work-queue', 'started']])
  assert.equal(seen.spawned.length, 1)

  // Nothing readable at all: the unreadable one is still named, not hidden behind "no skill schedules an automation".
  const only = deps({ automations: [] })
  only.deps.schedule = { automations: [], unreadable: [{ skill: 'triage', reason: 'the front matter is not YAML' }] }
  const alone = await tick(only.deps)
  assert.equal(alone.note, undefined)
  assert.deepEqual(alone.decisions, [{ automation: 'triage', outcome: 'unreadable schedule: the front matter is not YAML' }])

  // With the scheduler off, it is named all the same: nothing else says why the automations are missing.
  const off = deps({ stateOver: { on: false } })
  off.deps.schedule = only.deps.schedule
  const idle = await tick(off.deps)
  assert.equal(idle.note, 'off')
  assert.deepEqual(idle.decisions, alone.decisions)
})

test("an automation on Codex, by this computer's pick or because its skill says so: its session is on Codex with no model named, its skill is asked for in Codex's own folder, Codex is asked whether it can start, and the limit is asked of Codex", async () => {
  const both = [CLAUDE, CODEX]
  const automations = [automation('update-tickets', { when: 'gh issue list', dirs: both }), automation('review', { every: every('1d'), dirs: both, agent: 'codex' }), automation('work-queue', { dirs: both })]
  const asked: string[] = []
  const probed: string[] = []
  const limit = limiting((args): AutomationRoom => (args.agent === 'codex' ? {} : PAST))
  const { deps: d, seen } = deps({
    automations,
    stateOver: { switches: { 'update-tickets': ON, review: ON }, runsOn: { 'update-tickets': 'codex' } },
    atStart: async file => (asked.push(file), { ref: 'origin/main', reached: true, there: true }),
    ready: async agent => (probed.push(agent), { problems: [], warnings: [] }),
    // No room on Claude: a session on Claude Code would stand down.
    limit: limit.limit,
  })
  const record = await tick(d)
  assert.deepEqual(record.decisions.map(x => x.outcome.replace(/^started .*/, 'started')), ['started', 'started', 'switched off on this computer'])
  assert.deepEqual(seen.spawned.map(({ prompt, driver, model }) => [prompt, driver, model]), [['/update-tickets', 'codex', undefined], ['/review', 'codex', undefined]])
  // No model is named to Codex: the scheduler's own is a Claude model, and Codex starts on its own default.
  assert.deepEqual(seen.spawned.map(session => 'model' in session), [false, false])
  assert.deepEqual(seen.markers.map(m => [m.driver, 'model' in m]), [['codex', false], ['codex', false]])
  assert.deepEqual(asked, ['.agents/skills/update-tickets/SKILL.md', '.agents/skills/review/SKILL.md'])
  assert.deepEqual(probed, ['codex'], 'each agent is asked once per tick, and only the ones a session would be on')
  assert.deepEqual(limit.asked.map(args => args.agent), ['codex', 'codex'])
  // What the skills say is listed, not this computer's picks: the agent each is made for, its model when it names one, and who can run it.
  assert.deepEqual(record.schedule.map(c => [c.automation, c.agent, c.model, c.able]), [['update-tickets', 'claude-code', undefined, ['claude-code', 'codex', 'opencode']], ['review', 'codex', undefined, ['claude-code', 'codex', 'opencode']], ['work-queue', 'claude-code', undefined, ['claude-code', 'codex', 'opencode']]])

  // A model for Codex, named by the skill or picked here, goes with the session.
  const named = deps({ automations: [automation('review', { every: every('1d'), dirs: both, agent: 'codex', model: 'gpt-5.5' }), automation('audit', { every: every('1d'), dirs: both, agent: 'codex', model: 'gpt-5.5' })], stateOver: { switches: { review: ON, audit: ON }, models: { audit: { agent: 'codex', model: 'gpt-5.6-luna' } } } })
  await tick(named.deps)
  assert.deepEqual(named.seen.spawned.map(({ driver, model }) => [driver, model]), [['codex', 'gpt-5.5'], ['codex', 'gpt-5.6-luna']])
  assert.deepEqual(named.seen.markers.map(m => [m.driver, m.model]), [['codex', 'gpt-5.5'], ['codex', 'gpt-5.6-luna']])
})

test('an automation picked to run on OpenCode, which reads both folders, starts on it: its skill is asked for in the folder it is in', async () => {
  const asked: string[] = []
  const { deps: d, seen } = deps({
    automations: [automation('codex-only', { when: 'x', dir: CODEX }), automation('work-queue')],
    stateOver: { switches: { 'codex-only': ON, 'work-queue': ON }, runsOn: { 'codex-only': 'opencode', 'work-queue': 'opencode' } },
    atStart: async file => (asked.push(file), { ref: 'origin/main', reached: true, there: true }),
  })
  await tick(d)
  assert.deepEqual(seen.spawned.map(({ prompt, driver }) => [prompt, driver]), [['/codex-only', 'opencode'], ['/work-queue', 'opencode']])
  assert.deepEqual(asked, ['.agents/skills/codex-only/SKILL.md', '.claude/skills/work-queue/SKILL.md'])
  const nowhere = deps({ automations: [automation('odd', { when: 'x', dir: '.cursor/skills' })], stateOver: { switches: { odd: ON }, runsOn: { odd: 'opencode' } } })
  assert.deepEqual((await tick(nowhere.deps)).decisions.map(x => x.outcome), ['not an automation of OpenCode: its skill is only under .cursor/skills, not .claude/skills or .agents/skills'])
})

test("a skill that is only in Codex's folder runs on Codex where nobody says otherwise; one Codex cannot start on says so like any agent, and an automation on Claude Code beside it still starts", async () => {
  const automations = [automation('codex-only', { when: 'x', dir: CODEX }), automation('work-queue')]
  const { deps: d, seen } = deps({ automations })
  await tick(d)
  assert.deepEqual(seen.spawned.map(({ prompt, driver, model }) => [prompt, driver, model]), [['/codex-only', 'codex', undefined], ['/work-queue', 'claude-code', 'opus']])
  assert.deepEqual((await tick(d)).schedule.map(c => [c.automation, c.agent, c.able]), [['codex-only', 'codex', ['codex', 'opencode']], ['work-queue', 'claude-code', ['claude-code', 'opencode']]])

  const probed: string[] = []
  const signedOut = deps({ automations: [...automations, automation('review', { when: 'y', dir: CODEX })], ready: async agent => (probed.push(agent), { problems: agent === 'codex' ? ['`codex` is not signed in.'] : [], warnings: [] }) })
  assert.deepEqual((await tick(signedOut.deps)).decisions.map(x => x.outcome.replace(/^started .*/, 'started')), ['not ready: `codex` is not signed in.', 'started', 'not ready: `codex` is not signed in.'])
  assert.deepEqual(probed, ['codex', 'claude-code'], 'each agent once, however many of its automations would start')
})

test("the model a session starts on: this computer's pick, else the one its skill names, else the person's own for that agent, with their effort, as their sessions start on; a skill's model is for the agent the skill is made for, and for no other", async () => {
  const both = [CLAUDE, CODEX]
  const automations = [
    automation('update-tickets', { when: 'a', model: 'haiku' }),
    automation('plan-tickets', { when: 'b', model: 'haiku' }),
    automation('work-queue', { when: 'c' }),
    // Made for Codex with a Codex model, and switched to Claude Code here: the skill's model is not Claude's.
    automation('review', { when: 'd', dirs: both, agent: 'codex', model: 'gpt-5.5' }),
    // Made for Claude Code with a Claude model, and switched to Codex here: no model is named to Codex.
    automation('audit', { when: 'e', dirs: both, model: 'haiku' }),
  ]
  // The person's own picks: Sonnet at high on Claude Code, an effort alone on Codex. Their effort is for their model: an automation on another model gets none.
  const picked = async (agent: string) => (agent === 'claude-code' ? { model: 'sonnet', effort: 'high' } : { effort: 'medium' })
  const { deps: d, seen } = deps({ automations, picked, stateOver: { switches: Object.fromEntries(automations.map(c => [c.name, ON])), models: { 'plan-tickets': { agent: 'claude-code', model: 'opus' } }, runsOn: { review: 'claude-code', audit: 'codex' } } })
  const record = await tick(d)
  assert.deepEqual(seen.spawned.map(({ prompt, driver, model, effort }) => [prompt, driver, model, effort]), [
    ['/update-tickets', 'claude-code', 'haiku', undefined],
    ['/plan-tickets', 'claude-code', 'opus', undefined],
    ['/work-queue', 'claude-code', 'sonnet', 'high'],
    ['/review', 'claude-code', 'sonnet', 'high'],
    ['/audit', 'codex', undefined, 'medium'],
  ])
  assert.deepEqual(seen.markers.map(m => m.model), ['haiku', 'opus', 'sonnet', 'sonnet', undefined])
  assert.deepEqual(record.schedule.map(c => [c.automation, c.model]), [['update-tickets', 'haiku'], ['plan-tickets', 'haiku'], ['work-queue', undefined], ['review', 'gpt-5.5'], ['audit', 'haiku']])
})

test("the effort a session thinks at: the level picked here for the model it starts on, else the person's own with their model; a level picked for another model, or another agent, is none", async () => {
  const both = [CLAUDE, CODEX]
  const automations = [
    automation('update-tickets', { when: 'a', model: 'haiku' }),
    automation('plan-tickets', { when: 'b', model: 'haiku' }),
    automation('work-queue', { when: 'c' }),
    automation('review', { when: 'd', dirs: both }),
  ]
  const picked = async (agent: string) => (agent === 'claude-code' ? { model: 'sonnet', effort: 'high' } : {})
  const efforts = {
    // The skill's own model, at a level picked here.
    'update-tickets': { agent: 'claude-code' as const, model: 'haiku', effort: 'low' },
    // Picked for Opus, and the automation starts on Haiku now.
    'plan-tickets': { agent: 'claude-code' as const, model: 'opus', effort: 'max' },
    'work-queue': { agent: 'claude-code' as const, model: 'sonnet', effort: 'low' },
    // Picked on Claude Code, and the automation runs on Codex now.
    review: { agent: 'claude-code' as const, model: 'gpt-5.5', effort: 'xhigh' },
  }
  const { deps: d, seen } = deps({ automations, picked, stateOver: { switches: Object.fromEntries(automations.map(c => [c.name, ON])), efforts, runsOn: { review: 'codex' }, models: { review: { agent: 'codex', model: 'gpt-5.5' } } } })
  await tick(d)
  assert.deepEqual(seen.spawned.map(({ prompt, model, effort }) => [prompt, model, effort]), [
    ['/update-tickets', 'haiku', 'low'],
    ['/plan-tickets', 'haiku', undefined],
    // Its model is the person's own, not one it names: their effort goes with it.
    ['/work-queue', 'sonnet', 'high'],
    ['/review', 'gpt-5.5', undefined],
  ])
})

test("where neither the automation nor the person's Default profile names a model, a session starts on the one its agent provider runs where nothing is picked, at that model's own level, as the profile's page shows; a model and a level that are named stay", async () => {
  const automations = [automation('work-queue', { when: 'a' }), automation('update-tickets', { when: 'b', model: 'haiku' }), automation('plan-tickets', { when: 'c', model: 'haiku' })]
  const asked: unknown[] = []
  // What Claude Code runs by itself: Opus, each model at its own level.
  const startsOn: TickDeps['startsOn'] = async (agent, named) => {
    asked.push([agent, named])
    const model = named.model ?? 'opus'
    return { model, effort: named.effort ?? (model === 'opus' ? 'xhigh' : 'medium') }
  }
  const efforts = { 'plan-tickets': { agent: 'claude-code' as const, model: 'haiku', effort: 'low' } }
  const { deps: d, seen } = deps({ automations, picked: async () => ({}), startsOn, stateOver: { switches: Object.fromEntries(automations.map(c => [c.name, ON])), efforts } })
  await tick(d)
  assert.deepEqual(seen.spawned.map(({ prompt, model, effort }) => [prompt, model, effort]), [
    ['/work-queue', 'opus', 'xhigh'],
    ['/update-tickets', 'haiku', 'medium'],
    ['/plan-tickets', 'haiku', 'low'],
  ])
  assert.deepEqual(asked, [['claude-code', {}], ['claude-code', { model: 'haiku' }], ['claude-code', { model: 'haiku', effort: 'low' }]])
  assert.deepEqual(seen.markers.map(m => m.model), ['opus', 'haiku', 'haiku'], 'the marker names the model too')
})

test('an agent provider that cannot say what it runs by itself stops no session: it starts on what is named', async () => {
  const { deps: d, seen } = deps({ automations: [automation('work-queue', { when: 'a' })], picked: async () => ({}), startsOn: async () => Promise.reject(new Error('not logged in')), stateOver: { switches: { 'work-queue': ON } } })
  await tick(d)
  assert.deepEqual(seen.spawned.map(({ model, effort }) => [model, effort]), [[undefined, undefined]])
})

test("an account picked for an automation: the limit is asked of that account alone, the session starts on it, and one this computer no longer has starts nothing; a pick made for another agent is none", async () => {
  const dani = { name: 'Dani', login: 'sk-ant-oat01-dani' }
  const accounts = async () => [{ name: 'Rom' }, dani]
  const onDani = deps({ ...limiting(), accounts, stateOver: { accounts: { 'work-queue': { agent: 'claude-code', account: 'Dani' } } } })
  await tick(onDani.deps)
  assert.equal(onDani.seen.spawned[0]!.account, 'Dani')
  // Rom, the person's own login, picked and past the line: Dani's room starts nothing.
  const limit = limiting((args): AutomationRoom => (args.accounts.some(a => a.name === 'Rom') ? PAST : {}))
  const onRom = deps({ limit: limit.limit, accounts, stateOver: { accounts: { 'work-queue': { agent: 'claude-code', account: 'Rom' } } } })
  assert.equal((await tick(onRom.deps)).decisions[0]!.outcome, `automation limit: ${PAST.reason}`)
  assert.deepEqual(limit.asked.map(args => args.accounts.map(a => a.name)), [['Rom']])
  assert.deepEqual(onRom.seen.spawned, [])
  // The person's own login, picked, at its limit: nothing starts.
  const limited = deps({ accounts: async () => [{ name: 'Rom', limitedUntil: NOW.getTime() + 60 * 60_000 }, dani], stateOver: { accounts: { 'work-queue': { agent: 'claude-code', account: 'Rom' } } } })
  assert.equal((await tick(limited.deps)).decisions[0]!.outcome, 'usage limit: Rom is at its limit (Rom free again in 1 h)')
  const gone = deps({ accounts, stateOver: { accounts: { 'work-queue': { agent: 'claude-code', account: 'Old' } } } })
  assert.equal((await tick(gone.deps)).decisions[0]!.outcome, "this computer has no Claude Code account named Old: pick another with Edit")
  assert.deepEqual(gone.seen.spawned, [])
  const other = deps({ accounts, stateOver: { accounts: { 'work-queue': { agent: 'codex', account: 'Dani' } } } })
  await tick(other.deps)
  assert.equal(other.seen.spawned[0]!.account, 'Rom', 'the first not at its limit')
})

test('a model picked while an automation ran on another agent is not sent to the agent it runs on now: each starts on the person\'s own pick for the agent it is on now', async () => {
  const both = ['.claude/skills', '.agents/skills']
  // Picked for Codex when the skill was only in Codex's folder; picked for Claude Code before the skill named Codex.
  const automations = [automation('review', { every: every('1d'), dirs: both }), automation('audit', { every: every('1d'), dirs: both, agent: 'codex' })]
  const picked = async (agent: string) => (agent === 'claude-code' ? { model: 'sonnet', effort: 'high' } : { model: 'gpt-6-luna', effort: 'medium' })
  const { deps: d, seen } = deps({ automations, picked, stateOver: { switches: { review: ON, audit: ON }, models: { review: { agent: 'codex', model: 'gpt-5.5' }, audit: { agent: 'claude-code', model: 'opus' } } } })
  await tick(d)
  assert.deepEqual(seen.spawned.map(session => [session.prompt, session.driver, session.model, session.effort]), [['/review', 'claude-code', 'sonnet', 'high'], ['/audit', 'codex', 'gpt-6-luna', 'medium']])
  assert.deepEqual(seen.markers.map(card => [card.driver, card.model]), [['claude-code', 'sonnet'], ['codex', 'gpt-6-luna']])
})

test("the limit is asked for each automation with the model it starts on, and holds back only the automations it says", async () => {
  const automations = [automation('a', { when: 'x', model: 'opus' }), automation('b', { when: 'y', model: 'sonnet' }), automation('c', { when: 'z', model: 'haiku' })]
  const limit = limiting((args): AutomationRoom => (args.model === 'sonnet' ? { reason: 'Current week (Sonnet) is 99% used' } : {}))
  const { deps: d, seen } = deps({ automations, limit: limit.limit })
  const record = await tick(d)
  assert.deepEqual(record.decisions.map(x => x.outcome.replace(/^started .*/, 'started')), ['started', 'automation limit: Current week (Sonnet) is 99% used', 'started'])
  assert.deepEqual(seen.spawned.map(session => session.model), ['opus', 'haiku'])
  assert.deepEqual(limit.asked.map(args => [args.agent, args.model]), [['claude-code', 'opus'], ['claude-code', 'sonnet'], ['claude-code', 'haiku']])
})

test('the schedule is listed as the skills say it, switched on or off, with the scheduler off too', async () => {
  const automations = [automation('work-queue'), automation('update-tickets', { when: 'gh issue list' })]
  const said = [{ automation: 'work-queue', when: 'npx queue', ...ON_CLAUDE }, { automation: 'update-tickets', when: 'gh issue list', ...ON_CLAUDE }]
  const off = deps({ automations, stateOver: { switches: {} } })
  assert.deepEqual((await tick(off.deps)).schedule, said)
  const stopped = await tick({ ...off.deps, state: { ...off.deps.state, on: false } })
  assert.deepEqual([stopped.note, stopped.schedule], ['off', said])
  // An automation the tick starts is listed as before: its sessions are the records' to say.
  const started = await tick(deps({ automations }).deps)
  assert.deepEqual(started.schedule, said)
})

test('the limit reads how full an account is, for the session\'s own agent provider: each once a tick, whether or not it could be read, and none before a limit asks', async () => {
  const automations = [automation('a'), automation('b'), automation('c', { when: 'npx queue', dirs: [CODEX], dir: CODEX })]
  const read: string[] = []
  const usage: TickDeps['usage'] = async (agent, account) => (read.push(`${agent} ${account.name}`), agent === 'codex' ? undefined : [{ window: 'seven_day', percentUsed: 12 }])
  const accounts = async () => [{ name: 'Rom' }, { name: 'Dani', login: 'd' }]
  const said: unknown[] = []
  await tick(deps({ automations, accounts, usage, limit: async args => (said.push(await args.usage(args.accounts[0]!)), PAST) }).deps)
  assert.deepEqual(read, ['claude-code Rom', 'codex Rom'])
  assert.deepEqual(said, [[{ window: 'seven_day', percentUsed: 12 }], [{ window: 'seven_day', percentUsed: 12 }], undefined])

  await tick(deps({ automations, accounts, usage }).deps)
  assert.equal(read.length, 2, 'with no limit, nothing is read')
})

test("a limit can count every account of the session's person: another agent provider's too, the ones at a limit, and the ones a pick leaves out", async () => {
  const limitedUntil = NOW.getTime() + 60 * 60_000
  const lists: Record<string, AgentAccount[]> = { 'claude-code': [{ name: 'Rom' }, { name: 'Dani', login: 'd', limitedUntil }], codex: [{ name: 'Rom C' }] }
  const read: string[] = []
  const every: string[] = []
  const { deps: d } = deps({
    accounts: async agent => lists[agent] ?? [],
    usage: async (agent, account) => (read.push(`${agent} ${account.name}`), undefined),
    limit: async args => {
      await args.usage(args.accounts[0]!)
      for (const { agent, account, usage } of await args.everyAccount()) {
        every.push(`${agent} ${account.name}`)
        if (agent === 'claude-code') await usage()
      }
      return PAST
    },
    stateOver: { accounts: { 'work-queue': { agent: 'claude-code', account: 'Rom' } } },
  })
  await tick(d)
  assert.deepEqual(every, ['claude-code Rom', 'claude-code Dani', 'codex Rom C'])
  assert.deepEqual(read, ['claude-code Rom', 'claude-code Dani'], 'each is read once, and only when asked')
})

test('a session asked for by hand starts whatever the switch, the pace and the limit: the check still decides, and the session is handed what it printed', async () => {
  const paced = automation('update-tickets', { every: every('1h'), when: 'gh issue list' })
  // Switched off, started a minute ago, and past the line: a tick would start nothing.
  const over = { automations: [paced], stateOver: { switches: {} }, lastStart: async () => '2026-09-16T13:59:00.000Z', ...limiting(() => PAST), stillOn: async () => false, stopped: () => true }
  const asked = deps(over)
  const started = await startNow(asked.deps, paced)
  assert.deepEqual(started, { ok: true, session: { id: asked.seen.spawned[0]!.id, at: NOW.toISOString() } })
  assert.deepEqual(asked.seen.checks, ['gh issue list'])
  // What is new for the check: since the automation last started.
  assert.deepEqual(asked.seen.since, ['2026-09-16T13:59:00Z'])
  assert.match(asked.seen.spawned[0]!.attached ?? '', /one entry/)
  assert.equal(asked.seen.markers.length, 1)

  // A check that finds nothing starts nothing, in the tick's own words.
  const quiet = deps({ ...over, check: async () => ({ ok: true, stdout: '[]', stderr: '' }) })
  assert.deepEqual(await startNow(quiet.deps, paced), { ok: false, outcome: 'not due' })
  assert.equal(quiet.seen.markers.length, 0)
  const broken = deps({ ...over, check: async () => ({ ok: false, stdout: '', stderr: 'gh: not found' }) })
  assert.deepEqual(await startNow(broken.deps, paced), { ok: false, outcome: 'check failed: gh: not found' })

  // Never started and switched off: the check asks what is new since a day ago. Switched on later than the last start: since then.
  const never = deps({ ...over, lastStart: async () => undefined })
  await startNow(never.deps, paced)
  assert.deepEqual(never.seen.since, ['2026-09-15T14:01:00Z'])
  const switched = deps({ ...over, stateOver: { switches: { 'update-tickets': '2026-09-16T13:59:30.000Z' } } })
  await startNow(switched.deps, paced)
  assert.deepEqual(switched.seen.since, ['2026-09-16T13:59:30Z'])
})

test('a session asked for by hand is held by what holds a tick apart from the switch, the pace and the limit: the cap, where a copy starts, the agent provider, the skill folder; nothing is swept', async () => {
  const queue = automation('work-queue')
  const off = { stateOver: { switches: {} } }
  const full = deps({ ...off, inFlightCards: [running('r1', 'work-queue')] })
  assert.deepEqual(await startNow(full.deps, queue), { ok: false, outcome: 'cap reached (1 in flight: r1 on other-box)' })
  const unpublished = deps({ ...off, atStart: async () => ({ ref: 'origin/main', reached: true, there: false }) })
  assert.deepEqual(await startNow(unpublished.deps, queue), { ok: false, outcome: "not on origin/main: a session's copy starts from origin/main, and the automation's skill is not there" })
  const signedOut = deps({ ...off, ready: async () => ({ problems: ['Claude Code is not signed in.'], warnings: [] }) })
  assert.deepEqual(await startNow(signedOut.deps, queue), { ok: false, outcome: 'not ready: Claude Code is not signed in.' })
  const swept: string[] = []
  const elsewhere = automation('codex-only', { dir: CODEX })
  assert.deepEqual(await startNow(deps({ stateOver: { switches: {}, runsOn: { 'codex-only': 'claude-code' } } }).deps, elsewhere), { ok: false, outcome: 'not an automation of Claude Code: its skill is only under .agents/skills, not .claude/skills' })
  const fine = deps({ ...off, sweep: async () => void swept.push('sweep') })
  assert.equal((await startNow(fine.deps, queue)).ok, true)
  assert.deepEqual(swept, [])
  // Not ready within its time, counted from when it was asked: given up before anything is written, so no record says running for a session that never was.
  let at = 0
  const slow = deps({ ...off, check: async () => ((at += 20_001), { ok: true, stdout: '["one entry"]', stderr: '' }) })
  assert.deepEqual(await startNow(slow.deps, queue, () => at), { ok: false, outcome: 'getting ready took longer than 20 seconds: try again' })
  assert.deepEqual([slow.seen.markers.length, slow.seen.spawned.length], [0, 0])
  at = 0
  const inTime = deps({ ...off, check: async () => ((at += 20_000), { ok: true, stdout: '["one entry"]', stderr: '' }) })
  assert.equal((await startNow(inTime.deps, queue, () => at)).ok, true)
  // A session that could not be started leaves no marker behind, and one whose marker was swept away before it began is not started.
  const unstartable = deps({ ...off, spawn: async () => Promise.reject(new Error('no such file')) })
  assert.deepEqual(await startNow(unstartable.deps, queue), { ok: false, outcome: 'could not start: no such file' })
  assert.deepEqual([unstartable.seen.markers.length, unstartable.seen.withdrawn.length], [0, 1])
  const sweptAway = deps(off)
  const closed = await startNow({ ...sweptAway.deps, inFlight: async () => [] }, queue)
  assert.deepEqual(closed, { ok: false, outcome: 'not started: its record was closed before the session began' })
  assert.deepEqual([sweptAway.seen.spawned.length, sweptAway.seen.withdrawn.length], [0, 1])
  // By hand the automation's agent and model are the tick's: this computer's picks, else what its skill says.
  const onCodex = deps({ stateOver: { switches: {}, runsOn: { review: 'codex' }, models: { review: { agent: 'codex', model: 'gpt-5.5' } } }, atStart: async file => ({ ref: 'origin/main', reached: true, there: file === '.agents/skills/review/SKILL.md' }) })
  assert.equal((await startNow(onCodex.deps, automation('review', { every: every('1d'), dirs: [CLAUDE, CODEX] }))).ok, true)
  assert.deepEqual(onCodex.seen.spawned.map(({ prompt, driver, model }) => [prompt, driver, model]), [['/review', 'codex', 'gpt-5.5']])
  const cheap = deps(off)
  await startNow(cheap.deps, automation('update-tickets', { when: 'x', model: 'haiku' }))
  assert.deepEqual(cheap.seen.spawned.map(({ driver, model }) => [driver, model]), [['claude-code', 'haiku']])
  // The limit is not even asked, and the publish pick of this computer goes with the session as on a tick.
  const limit = limiting(() => PAST)
  const picked = deps({ stateOver: { switches: {}, publishes: { 'work-queue': 'merge' } }, limit: limit.limit })
  await startNow(picked.deps, queue)
  assert.deepEqual([limit.asked.length, picked.seen.spawned[0]!.publish], [0, 'merge'])
})

test('a stop that came in during the tick starts nothing: no marker, no spawn, the decision says so', async () => {
  const { deps: d, seen } = deps({ stopped: () => true })
  const record = await tick(d)
  assert.deepEqual(record.decisions, [{ automation: 'work-queue', outcome: 'not started: the scheduler was stopped' }])
  assert.equal(seen.markers.length, 0)
  assert.equal(seen.spawned.length, 0)
  assert.deepEqual(seen.checks, ['npx queue'], 'the readings before it still ran')
})

test('an automation switched off, or removed, while the tick ran its check and its readings is not started: the switch is asked again last, for that automation alone', async () => {
  const automations = [automation('work-queue'), automation('update-tickets', { when: 'gh issue list' })]
  const asked: string[] = []
  const { deps: d, seen } = deps({
    automations,
    stillOn: async name => {
      asked.push(name)
      return name !== 'work-queue'
    },
  })
  const record = await tick(d)
  assert.deepEqual(record.decisions.map(d => [d.automation, d.outcome.replace(/^started .*/, 'started')]), [['work-queue', 'switched off on this computer'], ['update-tickets', 'started']])
  assert.deepEqual(seen.spawned.map(s => s.prompt), ['/update-tickets'])
  assert.deepEqual(seen.markers.map(m => m.intent), ['/update-tickets'], 'no marker was written for the one that went off')
  assert.deepEqual(asked, ['work-queue', 'update-tickets'])
  // Asked only when a session would start: an automation that is not due is not asked about.
  const quiet = deps({ check: async () => ({ ok: true, stdout: '[]', stderr: '' }), stillOn: async () => assert.fail('asked for an automation that is not due') })
  assert.deepEqual((await tick(quiet.deps)).decisions, [{ automation: 'work-queue', outcome: 'not due' }])
})

// An automation with each, read from a pretend skill whose check prints the sessions to continue and the new sessions to start.

/** The pretend skill: one automation with each, its check printing what a test gives it. */
function replyAutomation(over: Partial<Automation> = {}): Automation {
  const md = ['---', 'name: reply', 'disable-model-invocation: true', 'schedule:', '  each: true', '  when: npx pretend replies', '  waits-for: when someone answered on a session\'s pull request', '---', 'Answer them.'].join('\n')
  const read = skillSchedule('reply', md, CLAUDE)
  assert.deepEqual(read.unreadable, [])
  return { ...read.automations[0]!, ...over }
}

/** An ended session of this computer, on Claude Code unless said otherwise. */
function ended(id: string, over: Partial<SessionCard> = {}, host = 'this-box'): SessionCard {
  return { id, startedAt: '2026-09-16T10:00:00.000Z', endedAt: '2026-09-16T11:00:00.000Z', status: 'done', intent: '/work-queue', driver: 'claude-code', model: 'opus', caller: { runner: { host } }, ...over }
}

/** What the pretend check prints: each session with its words. */
const printing = (...sessions: [session: string, text: string][]): Pick<TickDeps, 'check'> => ({ check: async () => ({ ok: true, stdout: JSON.stringify(sessions.map(([session, text]) => ({ session, text }))), stderr: '' }) })

const records = (...cards: SessionCard[]): Pick<TickDeps, 'findSession'> => ({ findSession: async id => cards.find(c => c.id === id) })

test('an automation with each continues the session its check names: the automation and the words, the automation named as who resumed it; nothing is marked or spawned, and the session is the decision\'s', async () => {
  const reply = replyAutomation()
  const { deps: d, seen } = deps({ automations: [reply], ...printing(['r1', 'Someone asked: why this name?']), ...records(ended('r1')) })
  const record = await tick(d)
  assert.deepEqual(record.decisions, [{ automation: 'reply', outcome: 'resumed r1', session: 'r1' }])
  assert.deepEqual(seen.resumed, [{ id: 'r1', text: `/reply\n\n${RESUMED_OPENING}\nSomeone asked: why this name?`, automation: 'reply' }])
  assert.deepEqual([seen.markers, seen.spawned], [[], []])

  assert.equal(record.schedule[0]!.each, true)
})

test("an automation of a plugin's skill resumes a session with that plugin, for the session to go on with it where it is switched off: a session of another project, in its own (#2770)", async () => {
  const { deps: d, seen } = deps({ automations: [replyAutomation({ plugin: 'github-auto-reply' })], ...printing(['r1', 'Someone wrote: wrong place']), ...records(ended('r1')) })
  await tick(d)
  assert.deepEqual(seen.resumed.map(({ id, automation, plugin }) => ({ id, automation, plugin })), [{ id: 'r1', automation: 'reply', plugin: 'github-auto-reply' }])
})

test('an automation with each asks each session\'s own agent provider whether it can start, and the limit for the session\'s own agent and model: a session that cannot go now says why, and the others go', async () => {
  const both = replyAutomation({ dirs: [CLAUDE, CODEX], cap: 3 })
  const asked: string[] = []
  const { deps: d, seen } = deps({
    automations: [both],
    ...printing(['on-sonnet', 'a'], ['on-codex', 'b'], ['on-opus', 'c']),
    ...records(ended('on-sonnet', { model: 'sonnet' }), ended('on-codex', { driver: 'codex', model: 'gpt-5' }), ended('on-opus')),
    ready: async agent => (asked.push(agent), { problems: [], warnings: [] }),
    ...limiting((args): AutomationRoom => (args.model === 'sonnet' ? { reason: 'Current week (Sonnet) is 99% used' } : {})),
  })
  const record = await tick(d)
  assert.deepEqual(record.decisions.map(x => x.outcome), ['session on-sonnet not resumed: automation limit: Current week (Sonnet) is 99% used', 'resumed on-codex', 'resumed on-opus'])
  assert.deepEqual(seen.resumed.map(r => r.id), ['on-codex', 'on-opus'])
  // Each agent asked once per tick.
  assert.deepEqual(asked, ['claude-code', 'codex'])

  const codexDown = deps({ automations: [both], ...printing(['on-codex', 'b'], ['on-opus', 'c']), ...records(ended('on-codex', { driver: 'codex' }), ended('on-opus')), ready: async agent => ({ problems: agent === 'codex' ? ['codex is not signed in.'] : [], warnings: [] }) })
  assert.deepEqual((await tick(codexDown.deps)).decisions.map(x => x.outcome), ['session on-codex not resumed: not ready: codex is not signed in.', 'resumed on-opus'])
})

test('whether a session can start is asked for the agent profile it is on: one whose ticked accounts are not on this computer is not resumed, and a session on another profile is', async () => {
  const onReviewer = { caller: { runner: { host: 'this-box', profile: 'reviewer' } } }
  const asked: (string | undefined)[] = []
  const { deps: d } = deps({
    automations: [replyAutomation({ cap: 4 })],
    ...printing(['r1', 'a'], ['r2', 'b'], ['r3', 'c']),
    ...records(ended('r1', onReviewer), ended('r2', onReviewer), ended('r3')),
    ready: async (_agent, { profile }) => (asked.push(profile), { problems: profile === 'reviewer' ? ['none of its accounts is here.'] : [], warnings: [] }),
  })
  assert.deepEqual((await tick(d)).decisions.map(x => x.outcome), ['session r1 not resumed: not ready: none of its accounts is here.', 'session r2 not resumed: not ready: none of its accounts is here.', 'resumed r3'])
  assert.deepEqual(asked, ['reviewer', undefined], 'once per tick for each profile')
})

test('an automation with each leaves alone a session of another computer, one still running or whose process holds its lock, one it has no record of, one agent-runner did not start, and one on an agent its skill is not there for', async () => {
  const { deps: d, seen } = deps({
    automations: [replyAutomation({ cap: 3 })],
    ...printing(['elsewhere', 'x'], ['going', 'x'], ['locked', 'x'], ['unknown', 'x'], ['by-hand', 'x'], ['on-codex', 'x'], ['fine', 'x']),
    ...records(ended('elsewhere', {}, 'other-box'), { ...ended('going'), status: 'running' }, ended('locked'), { ...ended('by-hand'), caller: {} }, ended('on-codex', { driver: 'codex' }), ended('fine')),
    busy: async id => id === 'locked',
  })
  const record = await tick(d)
  assert.deepEqual(
    record.decisions.map(x => x.outcome),
    [
      'session elsewhere not resumed: the session is on another computer, other-box',
      'session going not resumed: the session is still running',
      'session locked not resumed: the session is still running',
      'session unknown not resumed: the session was not found',
      'session by-hand not resumed: OpenAgent did not start the session',
      'session on-codex not resumed: not an automation of Codex: its skill is only under .claude/skills, not .agents/skills',
      'resumed fine',
    ],
  )
  assert.deepEqual(seen.resumed.map(r => r.id), ['fine'])
})

test("an automation with each is held by its cap: the sessions it resumed that are still running, those it resumed in this tick with them; a session of another automation does not count", async () => {
  const resumedEarlier: SessionCard = { ...ended('earlier'), status: 'running', caller: { runner: { host: 'this-box', resumed: { by: 'reply', at: '2026-09-16T13:00:00.000Z' } } } }
  const inFlight: TickDeps['inFlight'] = async automation => (automation === 'reply' ? [resumedEarlier] : [])
  const full = deps({ automations: [replyAutomation()], ...printing(['r1', 'x']), ...records(ended('r1')), inFlight })
  assert.deepEqual((await tick(full.deps)).decisions.map(x => x.outcome), ['session r1 not resumed: cap reached (1 in flight: earlier on this-box)'])
  assert.deepEqual(full.seen.resumed, [])

  const two = deps({ automations: [replyAutomation({ cap: 2 })], ...printing(['r1', 'x'], ['r2', 'y'], ['r3', 'z']), ...records(ended('r1'), ended('r2'), ended('r3')), inFlight: async () => [] })
  assert.deepEqual((await tick(two.deps)).decisions.map(x => x.outcome), ['resumed r1', 'resumed r2', 'session r3 not resumed: cap reached (2 in flight: r1, r2)'])
})

test("an automation with each and a cap of 4 (GitHub replies') continues one thread's session while another thread's session of the automation works for an hour: one busy thread holds up no other (vikejs/vike#3820, held by #3816)", async () => {
  const busy: SessionCard = { ...ended('r3816'), status: 'running', caller: { runner: { host: 'this-box', resumed: { by: 'reply', at: '2026-09-16T13:00:00.000Z' } } } }
  const { deps: d, seen } = deps({ automations: [replyAutomation({ cap: 4 })], ...printing(['r3820', 'Rom commented on a line.']), ...records(ended('r3820')), inFlight: async automation => (automation === 'reply' ? [busy] : []) })
  assert.deepEqual((await tick(d)).decisions.map(x => x.outcome), ['resumed r3820'])
  assert.deepEqual(seen.resumed.map(r => r.id), ['r3820'])
})

test('an automation with each: a session named twice is resumed once with both its words; a check that prints no such list says why; one that prints nothing is not due', async () => {
  const twice = deps({ automations: [replyAutomation()], check: async () => ({ ok: true, stdout: '[{"session":"r1","text":"first"},{"session":"r1","text":"second"}]', stderr: '' }), ...records(ended('r1')) })
  await tick(twice.deps)
  assert.deepEqual(twice.seen.resumed.map(r => r.text), [`/reply\n\n${RESUMED_OPENING}\nfirst\n\nsecond`])

  const odd = deps({ automations: [replyAutomation()], check: async () => ({ ok: true, stdout: '{"r1":"hello"}', stderr: '' }) })
  assert.deepEqual((await tick(odd.deps)).decisions.map(x => x.outcome), ['check printed no list of sessions: the check printed no list'])
  const half = deps({ automations: [replyAutomation()], check: async () => ({ ok: true, stdout: '[{"session":"r1"}]', stderr: '' }) })
  assert.deepEqual((await tick(half.deps)).decisions.map(x => x.outcome), ['check printed no list of sessions: an item of the list is no { "session": "<id>", "text": "…" } and no { "for": "<what>", "text": "…" }, with "branch" and "gitAccount" (a username) only beside "for", "by" a username and "direct": true beside either, and "guest": true, or "agent": true with "person" (a username), beside "for" and "by"'])
  const quiet = deps({ automations: [replyAutomation()], check: async () => ({ ok: true, stdout: '[]', stderr: '' }) })
  assert.deepEqual((await tick(quiet.deps)).decisions.map(x => x.outcome), ['not due'])
})

test('an automation with each is switched like any automation: off, its check is not run; switched off while the tick ran, nothing is resumed; a stop starts nothing', async () => {
  const off = deps({ automations: [replyAutomation()], stateOver: { switches: {} }, ...printing(['r1', 'x']), ...records(ended('r1')) })
  assert.deepEqual((await tick(off.deps)).decisions.map(x => x.outcome), ['switched off on this computer'])
  assert.deepEqual(off.seen.checks, [])

  const flipped = deps({ automations: [replyAutomation()], stillOn: async () => false, ...printing(['r1', 'x']), ...records(ended('r1')) })
  assert.deepEqual((await tick(flipped.deps)).decisions.map(x => x.outcome), ['session r1 not resumed: switched off on this computer'])
  const stopped = deps({ automations: [replyAutomation()], stopped: () => true, ...printing(['r1', 'x']), ...records(ended('r1')) })
  assert.deepEqual((await tick(stopped.deps)).decisions.map(x => x.outcome), ['session r1 not resumed: not started: the scheduler was stopped'])
  assert.deepEqual([...flipped.seen.resumed, ...stopped.seen.resumed], [])
})

test('an automation with each, asked by hand: whatever its switch and the limit; the answer is the first session it resumed, or every reason none went', async () => {
  const over = { automations: [replyAutomation()], stateOver: { switches: {} }, ...limiting(() => PAST), stillOn: async () => false }
  const asked = deps({ ...over, ...printing(['gone', 'x'], ['r1', 'y']), ...records(ended('r1')) })
  assert.deepEqual(await startNow(asked.deps, replyAutomation()), { ok: true, session: { id: 'r1', at: NOW.toISOString() }, resumed: true })
  const none = deps({ ...over, ...printing(['gone', 'x'], ['going', 'y']), ...records({ ...ended('going'), status: 'running' }) })
  assert.deepEqual(await startNow(none.deps, replyAutomation()), { ok: false, outcome: 'session gone not resumed: the session was not found; session going not resumed: the session is still running' })
})

test('an automation with each runs its real check through the shell: the session id it prints is the session resumed', async () => {
  const reply = replyAutomation({ when: `printf '[{"session":"%s","text":"since %s"}]' r1 "$LAST_RUN"` })
  const { deps: d, seen } = deps({ automations: [reply], check: (shell, lastRun) => runCheck(process.cwd(), shell, 10_000, lastRun), ...records(ended('r1')) })
  await tick(d)
  assert.deepEqual(seen.resumed, [{ id: 'r1', text: `/reply\n\n${RESUMED_OPENING}\nsince 2026-09-16T12:00:00Z`, automation: 'reply' }])
})

/** What the pretend check prints: each new session with what it is for, and its branch when one is given. */
const asking = (...starts: [what: string, text: string, branch?: string][]): Pick<TickDeps, 'check'> => ({ check: async () => ({ ok: true, stdout: JSON.stringify(starts.map(([what, text, branch]) => ({ for: what, text, ...(branch !== undefined ? { branch } : {}) }))), stderr: '' }) })

test('an automation with each starts a session for each new thing its check names: on the automation\'s agent and model, handed the item\'s words, on the branch it names, its marker naming what it is for', async () => {
  const { deps: d, seen } = deps({ automations: [replyAutomation({ cap: 3 })], stateOver: { publishes: { reply: 'pr' } }, ...asking(['https://x/issues/5', '@rom: /agent add a README'], ['https://x/pull/6', '@rom: /agent fix it', 'dark-mode']) })
  const record = await tick(d)
  assert.deepEqual(record.decisions.map(x => [x.outcome, x.session]), [
    ['started 2026-09-16T14-01-00-000Z', '2026-09-16T14-01-00-000Z'],
    ['started 2026-09-16T14-01-00-001Z', '2026-09-16T14-01-00-001Z'],
  ])
  assert.deepEqual(seen.markers.map(c => [c.intent, (c.caller?.['runner'] as RunnerMark).for, c.caller?.['for']]), [
    ['/reply', 'https://x/issues/5', 'https://x/issues/5'],
    ['/reply', 'https://x/pull/6', 'https://x/pull/6'],
  ])
  assert.deepEqual(
    seen.spawned.map(({ prompt, attached, branch, for: what, publish }) => ({ prompt, attached, branch, for: what, publish })),
    [
      { prompt: '/reply', attached: `${FOUND_OPENING}\n@rom: /agent add a README`, branch: undefined, for: 'https://x/issues/5', publish: 'pr' },
      { prompt: '/reply', attached: `${FOUND_OPENING}\n@rom: /agent fix it`, branch: 'dark-mode', for: 'https://x/pull/6', publish: 'pr' },
    ],
  )
})

test('a new session a check names an account at the git host for works as it: the person who called, on a computer shared by a team', async () => {
  const check = async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/5', text: '@brillout: /agent go', gitAccount: 'brillout-agent' }, { for: 'https://x/issues/6', text: 'a' }]), stderr: '' })
  const { deps: d, seen } = deps({ automations: [replyAutomation({ cap: 3 })], check })
  await tick(d)
  assert.deepEqual(
    seen.spawned.map(session => [session.for, session.gitAccount]),
    [
      ['https://x/issues/5', 'brillout-agent'],
      ['https://x/issues/6', undefined],
    ],
  )
})

test("a session an automation starts or resumes is the automation's, for whose words called for it when the check says: the session's log names them", async () => {
  const check = async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/5', text: '@brillout: /agent go', by: 'brillout' }, { for: 'https://x/issues/6', text: 'a red check' }, { session: 'r1', text: '@rom: why?', by: 'rom' }]), stderr: '' })
  const { deps: d, seen } = deps({ automations: [replyAutomation({ cap: 3 })], check, ...records(ended('r1')) })
  await tick(d)
  assert.deepEqual(seen.spawned.map(session => [session.for, session.automation, session.calledBy]), [['https://x/issues/5', 'reply', 'brillout'], ['https://x/issues/6', 'reply', undefined]])
  assert.deepEqual(seen.resumed.map(session => [session.id, session.automation, session.calledBy]), [['r1', 'reply', 'rom']])
})

// A computer shared by a team: Suleiman owns it, Rom is on the team. Each has a Claude account with room, and the
// computer's own login is Suleiman's. A session is the person's whose words started it, when they are on the team.
const ROM: TeamCaller = { login: 'brillout', owner: false, owners: ['suleimansh'], name: 'Rom', id: 1005638 }
const roomy = (name: string): AgentAccount => ({ name, login: `sk-ant-oat01-${name}`, windows: [{ window: 'seven_day', percentUsed: 10, resetsAt: NOW.getTime() + 4 * 24 * 60 * 60 * 1000 }] })

/** The team's wiring: Rom alone is a teammate; his sessions take his account and the shared ones, Dani first, on his own pick (xhigh); the computer's take all of them, on Suleiman's (high), and so do a guest's. */
function team(asked: (string | undefined)[] = []): Pick<TickDeps, 'callerOf' | 'accounts' | 'picked'> {
  return {
    callerOf: async (login, guest) => (login.toLowerCase() === 'brillout' ? ROM : guest ? guestOf(login, ['suleimansh']) : undefined),
    accounts: async (_agent, caller) => (asked.push(caller?.login), caller?.login === 'brillout' ? [roomy('Dani'), roomy('Rom')] : [roomy('Suleiman'), roomy('Rom'), roomy('Dani'), roomy('Private')]),
    picked: async (_agent, caller) => ({ model: 'opus', effort: caller?.login === 'brillout' ? 'xhigh' : 'high' }),
  }
}

const calledOn = (by: string): Pick<TickDeps, 'check'> => ({ check: async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/3848', text: `@${by}: @brillout-agent links to all previous discussions`, by, gitAccount: `${by}-agent` }]), stderr: '' }) })

test("a session a teammate's words start is theirs: told whom it is for, on their own model and effort and their accounts; an account picked here that is not theirs is not its", async () => {
  const asked: (string | undefined)[] = []
  const { deps: d, seen } = deps({ automations: [replyAutomation()], ...calledOn('brillout'), ...team(asked) })
  assert.match((await tick(d)).decisions[0]!.outcome, /^started /)
  assert.deepEqual(seen.spawned.map(session => [session.caller, session.calledBy, session.account, session.model, session.effort, session.gitAccount]), [[ROM, 'brillout', 'Dani', 'opus', 'xhigh', 'brillout-agent']])
  assert.deepEqual(asked, ['brillout'], "only Rom's accounts were asked")
  assert.deepEqual(runnerMark(seen.markers[0]!)?.startedFor, ROM, "its marker is Rom's: the session is recorded where it sits, in his folder")

  const pickedHere = deps({ automations: [replyAutomation()], ...calledOn('brillout'), ...team(), stateOver: { accounts: { reply: { agent: 'claude-code', account: 'Private' } } } })
  await tick(pickedHere.deps)
  assert.deepEqual(pickedHere.seen.spawned.map(session => [session.caller?.login, session.account]), [['brillout', 'Dani']])
})

test("a session a teammate called another teammate's agent for by its name is the caller's: Rom's `@suleimansh-agent` is Rom's session, working as suleimansh-agent", async () => {
  const check = async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/2671', text: '@brillout: @suleimansh-agent why?', by: 'brillout', gitAccount: 'suleimansh-agent' }]), stderr: '' })
  const asked: (string | undefined)[] = []
  const { deps: d, seen } = deps({ automations: [replyAutomation()], check, ...team(asked) })
  assert.match((await tick(d)).decisions[0]!.outcome, /^started /)
  assert.deepEqual(seen.spawned.map(session => [session.caller, session.calledBy, session.account, session.effort, session.gitAccount]), [[ROM, 'brillout', 'Dani', 'xhigh', 'suleimansh-agent']])
  assert.deepEqual(asked, ['brillout'])
  assert.deepEqual(runnerMark(seen.markers[0]!)?.startedFor, ROM)
})

test("a session a collaborator on no team starts is theirs as its guest, on the computer's picks and accounts; one of no one's, or of this computer's own person, is the computer's", async () => {
  const asked: (string | undefined)[] = []
  const guest = async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/3848', text: '@someone: /agent go', by: 'someone', guest: true }]), stderr: '' })
  const { deps: d, seen } = deps({ automations: [replyAutomation()], check: guest, ...team(asked) })
  assert.match((await tick(d)).decisions[0]!.outcome, /^started /)
  const someone = guestOf('someone', ['suleimansh'])
  assert.deepEqual(seen.spawned.map(session => [session.caller, session.calledBy, session.account, session.effort, session.gitAccount]), [[someone, 'someone', 'Suleiman', 'high', undefined]])
  assert.deepEqual(asked, ['someone'])
  assert.deepEqual(runnerMark(seen.markers[0]!)?.startedFor, someone, 'recorded in their folder')

  const own = deps({ automations: [replyAutomation()], ...calledOn('suleimansh'), ...team() })
  assert.match((await tick(own.deps)).decisions[0]!.outcome, /^started /)
  assert.deepEqual(own.seen.spawned.map(session => ['caller' in session, session.calledBy, session.account, session.effort]), [[false, 'suleimansh', 'Suleiman', 'high']])
  assert.equal(runnerMark(own.seen.markers[0]!)?.startedFor, undefined)
})

test("a session an agent's account started, nobody asking, is whoever's added the account, its record naming the account; with no teammate to name, the computer's person's", async () => {
  const opened = (more: object): Pick<TickDeps, 'check'> => ({ check: async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/3092', text: 'A new issue', by: 'brillout-agent', agent: true, gitAccount: 'brillout-agent', ...more }]), stderr: '' }) })
  const { deps: d, seen } = deps({ automations: [replyAutomation()], ...opened({ person: 'brillout' }), ...team() })
  assert.match((await tick(d)).decisions[0]!.outcome, /^started /)
  assert.deepEqual(seen.spawned.map(session => [session.caller, session.calledBy, session.startedBy, session.scheduled, session.account]), [[ROM, 'brillout-agent', 'brillout-agent', undefined, 'Dani']])
  const mark = runnerMark(seen.markers[0]!)
  assert.deepEqual([mark?.startedFor, mark?.startedBy, mark?.scheduled], [ROM, 'brillout-agent', undefined])

  const alone = deps({ automations: [replyAutomation()], ...opened({}), ...team() })
  await tick(alone.deps)
  assert.deepEqual(alone.seen.spawned.map(session => [session.caller, session.startedBy]), [[undefined, 'brillout-agent']])
})

test("a teammate's words on a session of another teammate's wake it as that session's person's: it goes on their accounts, and is told whose words they are", async () => {
  const roms = ended('r1', { intent: '/reply', caller: { runner: { host: 'this-box', startedFor: ROM } } })
  const check = async () => ({ ok: true, stdout: JSON.stringify([{ session: 'r1', text: '@suleimansh: why?', by: 'suleimansh' }]), stderr: '' })
  const asked: (string | undefined)[] = []
  const { deps: d, seen } = deps({ automations: [replyAutomation()], check, ...records(roms), ...team(asked) })
  assert.deepEqual((await tick(d)).decisions.map(x => x.outcome), ['resumed r1'])
  assert.deepEqual(seen.resumed.map(session => [session.id, session.calledBy, session.account]), [['r1', 'suleimansh', 'Dani']])
  assert.deepEqual(asked, ['brillout'])
})

test("a teammate's session goes on with the accounts of their role now, not of the one on its record", async () => {
  const roms = ended('r1', { intent: '/reply', caller: { runner: { host: 'this-box', startedFor: ROM } } })
  const check = async () => ({ ok: true, stdout: JSON.stringify([{ session: 'r1', text: '@suleimansh: why?', by: 'suleimansh' }]), stderr: '' })
  const { deps: d, seen } = deps({ automations: [replyAutomation()], check, ...records(roms), ...team(), roleNow: async caller => ({ ...caller, owner: true }), accounts: async (_agent, caller) => [roomy(caller?.owner ? 'Computer' : 'Rom')] })
  assert.deepEqual((await tick(d)).decisions.map(x => x.outcome), ['resumed r1'])
  assert.deepEqual(seen.resumed.map(session => session.account), ['Computer'])
})

test("a session the scheduler starts on its own, nobody asking, is marked as its automation's: one someone's words called for, or a person started by hand, is not", async () => {
  const own = deps()
  assert.match((await tick(own.deps)).decisions[0]!.outcome, /^started /)
  assert.equal(runnerMark(own.seen.markers[0]!)?.scheduled, 'work-queue')
  // The session's own process writes its record from its own mark: it is told too, or its record loses it (2026-12-11T04-05-58-347Z).
  assert.deepEqual(own.seen.spawned.map(session => [session.automation, session.scheduled]), [['work-queue', 'work-queue']])
  const byHand = deps()
  assert.equal((await startNow(byHand.deps, automation('work-queue'))).ok, true)
  assert.equal(runnerMark(byHand.seen.markers[0]!)?.scheduled, undefined)
  assert.equal(byHand.seen.spawned[0]!.scheduled, undefined)
  const check = async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/5', text: '@rom: /agent go', by: 'rom' }, { for: 'https://x/issues/6', text: 'a' }]), stderr: '' })
  const called = deps({ automations: [replyAutomation({ cap: 3 })], check })
  await tick(called.deps)
  assert.deepEqual(called.seen.markers.map(card => [runnerMark(card)?.for, runnerMark(card)?.scheduled]), [['https://x/issues/5', undefined], ['https://x/issues/6', 'reply']])
  assert.deepEqual(called.seen.spawned.map(session => [session.for, session.scheduled]), [['https://x/issues/5', undefined], ['https://x/issues/6', 'reply']])
})

test('an automation with each resumes first, then starts: its cap counts the sessions it resumed in this tick, and a session the automation\'s agent cannot run says so', async () => {
  const one = deps({ automations: [replyAutomation()], check: async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/5', text: 'a' }, { session: 'r1', text: 'b' }]), stderr: '' }), ...records(ended('r1')) })
  assert.deepEqual((await tick(one.deps)).decisions.map(x => x.outcome), ['resumed r1', 'no session for https://x/issues/5: cap reached (1 in flight: r1)'])
  assert.deepEqual([one.seen.markers, one.seen.withdrawn, one.seen.spawned], [[], [], []], 'no marker written for a session the cap holds back')

  const onCodex = deps({ automations: [replyAutomation()], stateOver: { runsOn: { reply: 'codex' } }, ...asking(['https://x/issues/5', 'a']) })
  assert.deepEqual((await tick(onCodex.deps)).decisions.map(x => x.outcome), ['no session for https://x/issues/5: not an automation of Codex: its skill is only under .claude/skills, not .agents/skills'])
})

test('an automation with each starts one session for a thing: a marker for it that landed first keeps it, and the later one is withdrawn', async () => {
  const theirs: SessionCard = { id: '2026-09-16T14-00-59-000Z', startedAt: NOW.toISOString(), status: 'running', intent: '/reply', caller: { runner: { host: 'other-box', for: 'https://x/issues/5' } } }
  const lost = deps({ automations: [replyAutomation({ cap: 3 })], inFlightCards: [theirs], ...asking(['https://x/issues/5', 'a'], ['https://x/issues/6', 'b']) })
  assert.deepEqual((await tick(lost.deps)).decisions.map(x => x.outcome), ['no session for https://x/issues/5: session 2026-09-16T14-00-59-000Z is already working on https://x/issues/5', 'started 2026-09-16T14-01-00-001Z'])
  assert.deepEqual(lost.seen.withdrawn, ['2026-09-16T14-01-00-000Z'])
  assert.deepEqual(lost.seen.spawned.map(r => r.for), ['https://x/issues/6'])
})

test('an automation with each starts one session for a thing as each account: a marker of another account for it keeps nothing from it (#2671)', async () => {
  const theirs: SessionCard = { id: '2026-09-16T14-00-59-000Z', startedAt: NOW.toISOString(), status: 'running', intent: '/reply', caller: { runner: { host: 'other-box', for: 'https://x/issues/5', gitAccount: 'dani-agent' } } }
  const check = (gitAccount: string) => async () => ({ ok: true, stdout: JSON.stringify([{ for: 'https://x/issues/5', text: 'a', gitAccount }]), stderr: '' })
  const other = deps({ automations: [replyAutomation({ cap: 3 })], inFlightCards: [theirs], check: check('brillout-agent') })
  assert.match((await tick(other.deps)).decisions[0]!.outcome, /^started /)
  assert.deepEqual(runnerMark(other.seen.markers[0]!)?.gitAccount, 'brillout-agent', 'its marker names its account, for the next start to compare')
  const same = deps({ automations: [replyAutomation({ cap: 3 })], inFlightCards: [theirs], check: check('Dani-Agent') })
  assert.match((await tick(same.deps)).decisions[0]!.outcome, /is already working on/)
})

test('a check is told when its automation was switched on on this computer, as $SWITCHED_ON, and a day ago for one asked by hand that is off', async () => {
  const told: string[] = []
  const check: TickDeps['check'] = async (_shell, _lastRun, switchedOn) => (told.push(switchedOn), { ok: true, stdout: '[]', stderr: '' })
  // Started since: what is new for $LAST_RUN, not when it was switched on.
  await tick(deps({ automations: [replyAutomation()], check, lastStart: async () => '2026-09-16T13:00:00.000Z' }).deps)
  await startNow(deps({ automations: [replyAutomation()], stateOver: { switches: {} }, check }).deps, replyAutomation())
  assert.deepEqual(told, ['2026-09-16T12:00:00Z', '2026-09-15T14:01:00Z'])
  assert.equal((await runCheck(process.cwd(), 'printf "%s" "$SWITCHED_ON"', 10_000, 'x', '2026-09-16T12:00:00Z')).stdout, '2026-09-16T12:00:00Z')
})

test('between ticks, only the automations that may be checked more often and are due again are decided, with no sweep; a scheduler off decides none', async () => {
  const often = replyAutomation({ checkEvery: { ms: 15_000, text: '15s' } })
  const minutely = { ...replyAutomation(), name: 'other' }
  const asked: string[] = []
  const { deps: d, seen } = deps({ automations: [often, minutely], ...printing(['r1', 'Why this name?']), ...records(ended('r1')) })
  let swept = 0
  const looked = await glance({ ...d, sweep: async () => void swept++ }, automation => (asked.push(automation.name), true))
  assert.deepEqual(looked, [{ automation: 'reply', outcome: 'resumed r1', session: 'r1' }])
  assert.deepEqual(asked, ['reply'], 'an automation that says nothing waits for the tick')
  assert.equal(swept, 0, 'the tick sweeps')
  assert.deepEqual(seen.resumed.map(r => r.id), ['r1'])
  assert.deepEqual(await glance(d, () => false), [], 'not due again yet')
  assert.deepEqual(await glance({ ...d, state: { ...d.state, on: false } }, () => true), [])
})

test('with several accounts unattended work goes on the first not at its limit, and the session or the resume is told which; with every one at its limit nothing starts, and the line says when each frees', async () => {
  const dani = { name: 'Dani', login: 'sk-ant-oat01-dani' }
  const limited = { limitedUntil: NOW.getTime() + 60 * 60_000 }
  const own = deps({ accounts: async () => [{ name: 'Rom' }, dani] })
  await tick(own.deps)
  assert.equal(own.seen.spawned[0]!.account, 'Rom')

  const started = deps({ accounts: async () => [{ name: 'Rom', ...limited }, dani] })
  assert.match((await tick(started.deps)).decisions[0]!.outcome, /^started /)
  assert.equal(started.seen.spawned[0]!.account, 'Dani')

  const resumed = deps({ automations: [replyAutomation()], ...printing(['r1', 'why?']), ...records(ended('r1')), accounts: async () => [{ name: 'Rom', ...limited }, dani] })
  await tick(resumed.deps)
  assert.equal(resumed.seen.resumed[0]!.account, 'Dani')

  const spent = deps({ accounts: async () => [{ name: 'Rom', ...limited }, { ...dani, limitedUntil: NOW.getTime() + 3 * 60 * 60_000 }] })
  assert.equal((await tick(spent.deps)).decisions[0]!.outcome, 'usage limit: every Claude Code account is at its limit (Rom free again in 1 h; Dani free again in 3 h)')
  assert.deepEqual(spent.seen.spawned, [])

  // The same for Codex's.
  const codex = deps({ automations: [automation('work-queue', { when: 'npx queue', dir: CODEX })], accounts: async agent => (agent === 'codex' ? [{ name: 'Rom', ...limited }, { name: 'Dani', login: 'codex-dani' }] : []) })
  await tick(codex.deps)
  assert.deepEqual(codex.seen.spawned.map(s => [s.driver, s.account]), [['codex', 'Dani']])
})

test('the limit is asked with the accounts not at their limit, in the order sessions try them, and the account it names is the one the session goes on', async () => {
  const limit = limiting(() => ({ account: 'Lea' }))
  const accounts: AgentAccount[] = [{ name: 'Rom' }, { name: 'Dani', login: 'd', limitedUntil: NOW.getTime() + 60 * 60_000 }, { name: 'Lea', login: 'l' }]
  const { deps: d, seen } = deps({ limit: limit.limit, accounts: async () => accounts })
  await tick(d)
  assert.deepEqual(limit.asked.map(({ usage: _usage, everyAccount: _every, ...asked }) => asked), [{ agent: 'claude-code', model: 'opus', accounts: [accounts[0], accounts[2]], now: NOW.getTime() }])
  assert.equal(seen.spawned[0]!.account, 'Lea')
})

test("a person's direct instruction is not asked of the limit, a session's or a new one's: it goes on the first account not at its limit, and what nobody told an agent waits (#3468)", async () => {
  const items = [{ session: 'told', text: 'ok', direct: true }, { session: 'red', text: 'A check failed.' }, { for: 'https://x/issues/1', text: '/agent go', direct: true }, { for: 'https://x/issues/2', text: 'A new issue.' }]
  const check = async () => ({ ok: true, stdout: JSON.stringify(items), stderr: '' })
  const limit = limiting(() => PAST)
  const over = { automations: [replyAutomation({ cap: 9 })], check, ...records(ended('told'), ended('red')), limit: limit.limit }
  const limited = { name: 'Rom', limitedUntil: NOW.getTime() + 60 * 60_000 }
  const { deps: d, seen } = deps({ ...over, accounts: async () => [limited, { name: 'Dani', login: 'd' }] })
  assert.deepEqual((await tick(d)).decisions.map(x => x.outcome.replace(/^started .*/, 'started')), ['resumed told', `session red not resumed: automation limit: ${PAST.reason}`, 'started', `no session for https://x/issues/2: automation limit: ${PAST.reason}`])
  assert.deepEqual([seen.resumed.map(r => r.account), seen.spawned.map(s => s.account)], [['Dani'], ['Dani']])
  assert.equal(limit.asked.length, 2, 'asked of the other two alone')

  // With every account at its own limit, no session can go on: that holds a direct instruction too.
  const none = deps({ ...over, accounts: async () => [limited] })
  assert.ok((await tick(none.deps)).decisions.every(x => x.outcome.endsWith('usage limit: Rom is at its limit (Rom free again in 1 h)')))
})

test('what an automation with each holds back is told by what it is and what holds it, in a word with no account named, so a plugin can act on it (#3469)', async () => {
  const check = async () => ({ ok: true, stdout: JSON.stringify([{ session: 'red', text: 'A check failed.' }, { for: 'https://x/issues/2', text: 'A new issue.' }]), stderr: '' })
  const over = { automations: [replyAutomation({ cap: 2 })], check, ...records(ended('red')) }
  const held = async (more: Parameters<typeof deps>[0]) => (await tick(deps({ ...over, ...more }).deps)).decisions.map(({ item, held }) => [item, held])
  const both = (by: string) => [['red', by], ['https://x/issues/2', by]]
  assert.deepEqual(await held({ limit: limiting(() => PAST).limit }), both('automation-limit'))
  assert.deepEqual(await held({ accounts: async () => [{ name: 'Rom', limitedUntil: NOW.getTime() + 60 * 60_000 }] }), both('account-limit'))
  assert.deepEqual(await held({ ready: async () => ({ problems: ['Claude Code is signed out.'], warnings: [] }) }), both('not-ready'))
  assert.deepEqual(await held({ automations: [replyAutomation({ cap: 1 })] }), [[undefined, undefined], ['https://x/issues/2', 'busy']], 'the first went on')
})

test('with the person\'s own login alone no session is told an account; one at its limit starts nothing', async () => {
  const one = deps({ accounts: async () => [{ name: 'Rom' }] })
  await tick(one.deps)
  assert.equal(one.seen.spawned.length, 1)
  assert.equal('account' in one.seen.spawned[0]!, false)
  const limited = deps({ accounts: async () => [{ name: 'Rom', limitedUntil: NOW.getTime() + 60 * 60_000 }] })
  assert.equal((await tick(limited.deps)).decisions[0]!.outcome, 'usage limit: Rom is at its limit (Rom free again in 1 h)')
})

test('a project whose sessions use one added account alone: the session is told it', async () => {
  const room = deps({ accounts: async () => [{ name: 'Dani', login: 'sk-ant-oat01-dani' }] })
  await tick(room.deps)
  assert.equal(room.seen.spawned[0]!.account, 'Dani')
})
