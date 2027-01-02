import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { memorySettings } from '@openagt/plugins/testing'
import { test } from 'node:test'
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import { DEFAULT_STATE, readState, statePath, updateState, writeState, type State, type ListedAutomation, agentInForce, modelInForce, withAgent, withPick, isSwitchedOn, switchedOnAt, withoutAutomation, publishInForce, capInForce, namesGivenUp, withoutName, withoutListed, withStarts } from './state.js'
import { STATE_DIR } from './names.js'

const git = nodeGitRunner()

/** An automation as a tick's record lists it: made for Claude Code, which alone can run it, unless said otherwise. */
const row = <T extends object>(automation: string, over?: T) => ({ automation, agent: 'claude-code' as const, able: ['claude-code' as const], ...over }) as ListedAutomation & T

async function repo(): Promise<string> {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'scheduler-state-')))
  await git(['init', '-q', '-b', 'main'], path)
  return path
}

test('no state file reads as the default: off, no keep-alive; the scheduler\'s own model and the one spend offset of every account, once kept in it, are read no more', async () => {
  const root = await repo()
  try {
    assert.deepEqual(await readState(root, memorySettings()), DEFAULT_STATE)
    assert.deepEqual(DEFAULT_STATE, { on: false, keepAlive: false })
    await writeState(root, memorySettings(), { ...DEFAULT_STATE, on: true })
    await writeFile(statePath(root), '{"on": true, "model": "opus", "spendOffset": 50}')
    assert.deepEqual(await readState(root, memorySettings()), { ...DEFAULT_STATE, on: true })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the first write hides the directory from git through the exclude file; a read gives back what was written, defaults filled', async () => {
  const root = await repo()
  try {
    await writeState(root, memorySettings(), { ...DEFAULT_STATE, on: true, pid: 4242 })
    assert.match(await readFile(join(root, '.git', 'info', 'exclude'), 'utf8'), new RegExp(`^/${STATE_DIR}$`, 'm'))
    assert.equal((await git(['status', '--porcelain'], root)).trim(), '', 'nothing of the state shows in the project')
    await writeFile(statePath(root), '{"on": true}')
    assert.deepEqual(await readState(root, memorySettings()), { ...DEFAULT_STATE, on: true })
    const next = await updateState(root, memorySettings(), s => ({ ...s, keepAlive: true }))
    assert.equal(next.keepAlive, true)
    assert.equal((await readState(root, memorySettings())).keepAlive, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a write that fails leaves the state as it was: what a person picked is not gone with a full disk', { skip: process.getuid?.() === 0 || process.platform === 'win32' }, async () => {
  const root = await repo()
  const folder = join(root, STATE_DIR)
  try {
    const kept: State = { ...DEFAULT_STATE, on: true, models: { 'a:b': { agent: 'codex', model: 'm' } } }
    await writeState(root, memorySettings(), kept)
    const text = await readFile(statePath(root), 'utf8')
    // Neither the folder nor the file takes a write.
    await chmod(folder, 0o500)
    await assert.rejects(writeState(root, memorySettings(), DEFAULT_STATE))
    assert.equal(await readFile(statePath(root), 'utf8'), text)
  } finally {
    await chmod(folder, 0o700)
    await rm(root, { recursive: true, force: true })
  }
})

test('a state file that does not parse reads as the default rather than stopping the tick', async () => {
  const root = await repo()
  try {
    await writeState(root, memorySettings(), DEFAULT_STATE)
    await writeFile(statePath(root), '{not json')
    assert.deepEqual(await readState(root, memorySettings()), DEFAULT_STATE)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('every automation starts switched off; only an automation switched on is kept, so switching it off leaves no trace', () => {
  assert.equal(isSwitchedOn(DEFAULT_STATE, 'work-queue'), false)
  const MORNING = '2026-10-09T07:00:00.000Z'
  const NOON = '2026-10-09T12:00:00.000Z'
  const on = withPick(DEFAULT_STATE, 'switches', 'post-merge-cleanup', MORNING)
  assert.deepEqual(on.switches, { 'post-merge-cleanup': MORNING }, 'the switch holds when it was switched on')
  assert.equal(isSwitchedOn(on, 'post-merge-cleanup'), true)
  assert.equal(switchedOnAt(on, 'post-merge-cleanup'), MORNING)
  assert.equal(isSwitchedOn(on, 'work-queue'), false)
  assert.equal(switchedOnAt(on, 'work-queue'), undefined)
  // Switching off an automation nobody switched on keeps nothing of it.
  const both = withPick(withPick(on, 'switches', 'triage quick', NOON), 'switches', 'work-queue', undefined)
  assert.deepEqual(both.switches, { 'post-merge-cleanup': MORNING, 'triage quick': NOON })
  const back = withPick(withPick(both, 'switches', 'triage quick', undefined), 'switches', 'post-merge-cleanup', undefined)
  assert.equal('switches' in back, false)
  // A state edited by hand: anything but a time is off.
  assert.equal(isSwitchedOn({ ...DEFAULT_STATE, switches: { 'work-queue': 'on' } }, 'work-queue'), false)
  assert.equal(isSwitchedOn({ ...DEFAULT_STATE, switches: { 'work-queue': true as never } }, 'work-queue'), false)
  // Text a date would read loosely is no time either: `1` reads as the year 2001.
  for (const loose of ['1', '2026', 'October 9']) assert.equal(isSwitchedOn({ ...DEFAULT_STATE, switches: { 'work-queue': loose } }, 'work-queue'), false, loose)
})

test('a tick keeps when it started each automation it started, and what it did not start stays as it was; an automation that is gone keeps none', () => {
  const at = '2026-10-09T09:00:00.000Z'
  const state = withStarts({ ...DEFAULT_STATE, starts: { a: '2026-10-08T09:00:00.000Z', b: '2026-10-08T09:00:00.000Z' } }, { at, decisions: [{ automation: 'a', outcome: 'started r', session: 'r' }, { automation: 'b', outcome: 'not due' }] })
  assert.deepEqual(state.starts, { a: at, b: '2026-10-08T09:00:00.000Z' })
  assert.deepEqual(withoutAutomation(state, 'a').starts, { b: '2026-10-08T09:00:00.000Z' })
})

test('a scheduler ending clears its own pid only: a pid another scheduler wrote meanwhile stays', async () => {
  const { withoutPid } = await import('./state.js')
  const mine: State = { ...DEFAULT_STATE, on: true, pid: 100, startedAt: '2026-01-01T00:00:00.000Z' }
  assert.deepEqual(withoutPid(mine, 100), { ...DEFAULT_STATE, on: true })
  const theirs: State = { ...mine, pid: 200 }
  assert.deepEqual(withoutPid(theirs, 100), theirs, 'the next scheduler keeps its pid')
  assert.deepEqual(withoutPid({ ...DEFAULT_STATE, on: true }, 100), { ...DEFAULT_STATE, on: true })
})

test("a session of an automation opens its pull request until a person picks merge on this computer; an automation whose skill says how its sessions finish is told no level, whatever was picked", () => {
  assert.equal(publishInForce(DEFAULT_STATE, { name: 'post-merge-cleanup' }), 'pr')

  const picked = withPick(withPick(DEFAULT_STATE, 'publishes', 'work-queue', 'merge'), 'publishes', 'triage quick', 'merge')
  assert.deepEqual(picked.publishes, { 'work-queue': 'merge', 'triage quick': 'merge' })
  assert.equal(publishInForce(picked, { name: 'work-queue' }), 'merge')
  // Another automation is still nobody's pick.
  assert.equal(publishInForce(picked, { name: 'post-merge-cleanup' }), 'pr')
  // An automation that finishes its own way has no choice: a pick left for it is none.
  assert.equal(publishInForce(picked, { name: 'triage quick', finishes: 'Only updates tickets. It never opens a pull request.' }), undefined)

  // A hand-edited state with a word that is no pick, or one this tool no longer offers: as if nobody picked.
  for (const word of ['push', 'commit', 'nothing']) assert.equal(publishInForce({ ...DEFAULT_STATE, publishes: { 'work-queue': word as never } }, { name: 'work-queue' }), 'pr', word)
})

test("a pace is kept only where a person set one: taking it back leaves no trace, and the automation runs at its skill's pace again", () => {
  const since = '2026-10-08T07:00:00.000Z'
  const one = withPick(DEFAULT_STATE, 'paces', 'update-tickets', { every: '1h', since })
  const two = withPick(one, 'paces', 'work-queue', { work: true })
  assert.deepEqual(two.paces, { 'update-tickets': { every: '1h', since }, 'work-queue': { work: true } })
  // A new pick replaces the old one.
  assert.deepEqual(withPick(two, 'paces', 'update-tickets', { every: '2d', at: '10:00', since }).paces!['update-tickets'], { every: '2d', at: '10:00', since })
  const back = withPick(withPick(two, 'paces', 'update-tickets', undefined), 'paces', 'work-queue', undefined)
  assert.equal('paces' in back, false)
  // Taking back a pace nobody set changes nothing.
  assert.equal(withPick(one, 'paces', 'triage quick', undefined), one)
})

test("the cap in force is this computer's number of agents at once, else the skill's; it is kept only where a person set one", () => {
  const skill = { name: 'work-queue', cap: 1 }
  assert.equal(capInForce(DEFAULT_STATE, skill), 1)
  assert.equal(capInForce(DEFAULT_STATE, { name: 'plan-tickets', cap: 2 }), 2)
  const mine = withPick(withPick(DEFAULT_STATE, 'agents', 'work-queue', 3), 'agents', 'triage quick', 1)
  assert.deepEqual(mine.agents, { 'work-queue': 3, 'triage quick': 1 })
  assert.equal(capInForce(mine, skill), 3)
  // 99 is the top, and a pick.
  assert.equal(capInForce({ ...DEFAULT_STATE, agents: { 'work-queue': 99 } }, skill), 99)
  // A number below the skill's is a pick too.
  assert.equal(capInForce(mine, { name: 'triage quick', cap: 4 }), 1)
  // Another automation still has its skill's.
  assert.equal(capInForce(mine, { name: 'plan-tickets', cap: 2 }), 2)
  // A state edited by hand: a value that is no whole number above 0 is no number set.
  for (const odd of [0, -1, 1.5, 100, '3', null, Number.NaN]) assert.equal(capInForce({ ...DEFAULT_STATE, agents: { 'work-queue': odd as never } }, skill), 1, String(odd))
  const back = withPick(withPick(mine, 'agents', 'work-queue', undefined), 'agents', 'triage quick', undefined)
  assert.equal('agents' in back, false)
  assert.equal(withPick(mine, 'agents', 'plan-tickets', undefined), mine)
})

test("the agent provider a session is on is this computer's pick, else the one the automation is made for; its model is this computer's pick, else its skill's on the agent the skill is made for; none else, where the session starts on the person's own pick", () => {
  const CLAUDE = '.claude/skills'
  const CODEX = '.agents/skills'
  const both = { name: 'update-tickets', dirs: [CLAUDE, CODEX] }
  const state = DEFAULT_STATE
  // Nobody picked, and the skill names nothing: Claude Code, on no model the automation names.
  assert.deepEqual([agentInForce(state, both), modelInForce(state, both, 'claude-code')], ['claude-code', undefined])
  // The skill names its model: it goes with the agent the skill is made for, and with no other.
  const cheap = { ...both, model: 'haiku' }
  assert.deepEqual([modelInForce(state, cheap, 'claude-code'), modelInForce(state, cheap, 'codex')], ['haiku', undefined])
  // The skill names Codex: its sessions are on Codex, on Codex's own default unless the skill names a model too.
  const forCodex = { ...both, agent: 'codex' as const }
  assert.deepEqual([agentInForce(state, forCodex), modelInForce(state, forCodex, 'codex'), modelInForce(state, { ...forCodex, model: 'gpt-5.5' }, 'codex')], ['codex', undefined, 'gpt-5.5'])
  // A person switched that automation to Claude Code here: the skill's model was for Codex, so none.
  assert.equal(modelInForce({ ...state, runsOn: { 'update-tickets': 'claude-code' } }, { ...forCodex, model: 'gpt-5.5' }, 'claude-code'), undefined)
  // A skill only in Codex's folder is made for Codex; an automation kept on this computer for Claude Code.
  assert.equal(agentInForce(state, { name: 'review', dirs: [CODEX] }), 'codex')
  assert.equal(agentInForce(state, { name: 'tidy', dirs: ['.scheduler/automations'], text: 'Tidy up.' }), 'claude-code')
  // This computer's picks win over what the skill says. The state is a file a person may edit: a word that names no agent, or an empty model, is no pick.
  const picked = { ...state, runsOn: { 'update-tickets': 'codex' as const }, models: { 'update-tickets': { agent: 'codex' as const, model: 'gpt-5.5' } } }
  assert.deepEqual([agentInForce(picked, cheap), modelInForce(picked, cheap, 'codex')], ['codex', 'gpt-5.5'])
  assert.equal(modelInForce({ ...state, models: { 'update-tickets': { agent: 'claude-code', model: 'sonnet' } } }, cheap, 'claude-code'), 'sonnet')
  // A model is one agent's: a pick made for Codex is none once the automation runs on Claude Code, however that came about (the agent pick taken back by hand in the file, the skill reaching another folder).
  assert.equal(modelInForce({ ...state, models: picked.models }, cheap, 'claude-code'), 'haiku')
  assert.equal(modelInForce({ ...state, models: { 'update-tickets': { agent: 'claude-code', model: 'sonnet' } } }, cheap, 'codex'), undefined)
  // A skill's model with no agent named is Claude Code's, wherever the skill lives: a skill only in Codex's folder does not send it to Codex.
  assert.deepEqual([modelInForce(state, { name: 'review', model: 'haiku' }, 'codex'), modelInForce(state, { name: 'review', model: 'haiku' }, 'claude-code')], [undefined, 'haiku'])
  const odd = { ...state, runsOn: { 'update-tickets': 'cursor' }, models: { 'update-tickets': ' ' } } as unknown as State
  assert.deepEqual([agentInForce(odd, cheap), modelInForce(odd, cheap, 'claude-code')], ['claude-code', 'haiku'])
  const blank = { ...state, models: { 'update-tickets': { agent: 'claude-code', model: ' ' } } } as unknown as State
  assert.equal(modelInForce(blank, cheap, 'claude-code'), 'haiku')
})

test("a pick of an agent provider, and of a model, is kept only where a person made one; picking an agent, or taking the pick back, takes the automation's model pick with it, since a model is one agent's", () => {
  const gpt = { agent: 'codex' as const, model: 'gpt-5.5' }
  const haiku = { agent: 'claude-code' as const, model: 'haiku' }
  const picked = withPick(withAgent(DEFAULT_STATE, 'update-tickets', 'codex'), 'models', 'update-tickets', gpt)
  assert.deepEqual(picked, { ...DEFAULT_STATE, runsOn: { 'update-tickets': 'codex' }, models: { 'update-tickets': gpt } })
  // Another agent: the model that was Codex's is no model of its own.
  assert.deepEqual(withAgent(picked, 'update-tickets', 'claude-code'), { ...DEFAULT_STATE, runsOn: { 'update-tickets': 'claude-code' } })
  // Taken back: no trace of either.
  assert.deepEqual(withAgent(picked, 'update-tickets', undefined), DEFAULT_STATE)
  assert.deepEqual(withPick(picked, 'models', 'update-tickets', undefined), { ...DEFAULT_STATE, runsOn: { 'update-tickets': 'codex' } })
  // Another automation's picks stay.
  const two = withPick(withAgent(picked, 'triage', 'codex'), 'models', 'work-queue', haiku)
  assert.deepEqual(withAgent(two, 'update-tickets', undefined), { ...DEFAULT_STATE, runsOn: { triage: 'codex' }, models: { 'work-queue': haiku } })
  assert.deepEqual(withPick(two, 'models', 'work-queue', { agent: 'claude-code', model: 'sonnet' }).models, { 'update-tickets': gpt, 'work-queue': { agent: 'claude-code', model: 'sonnet' } })
})

test('nothing left of one automation: its switch, publish pick, pace, number of agents, agent provider and model go, the others stay; a state that holds nothing of it is answered as it is', () => {
  const at = '2026-10-09T07:00:00.000Z'
  const state = { ...DEFAULT_STATE, switches: { tidy: at, 'work-queue': at }, publishes: { tidy: 'merge' as const }, paces: { tidy: { every: '5m', since: at }, 'work-queue': { work: true as const } }, agents: { tidy: 3 }, runsOn: { tidy: 'codex' as const }, models: { tidy: { agent: 'codex' as const, model: 'gpt-5.5' }, 'work-queue': { agent: 'claude-code' as const, model: 'haiku' } } }
  assert.deepEqual(withoutAutomation(state, 'tidy'), { ...DEFAULT_STATE, switches: { 'work-queue': at }, paces: { 'work-queue': { work: true } }, models: { 'work-queue': { agent: 'claude-code', model: 'haiku' } } })
  assert.equal(withoutAutomation(state, 'never-heard-of'), state)
  assert.equal(withoutAutomation(DEFAULT_STATE, 'tidy'), DEFAULT_STATE)
})

test("an automation removed since the last tick is removed from that tick's record, the schedule it read and what it decided, and nothing else of the state changes", () => {
  const at = '2026-10-09T07:00:00.000Z'
  const lastTick = { at, note: 'off', decisions: [{ automation: 'tidy', outcome: 'not due' }, { automation: 'work-queue', outcome: 'started r1', session: 'r1' }], schedule: [row('tidy', { every: '1d', onThisComputer: true as const, editable: true as const }), row('work-queue', { when: 'npx queue' })] }
  const state = { ...DEFAULT_STATE, switches: { tidy: at }, lastTick }
  assert.deepEqual(withoutListed(state, 'tidy'), { ...DEFAULT_STATE, switches: { tidy: at }, lastTick: { at, note: 'off', decisions: [{ automation: 'work-queue', outcome: 'started r1', session: 'r1' }], schedule: [row('work-queue', { when: 'npx queue' })] } })
  // A line that says an automation of that name is not listed goes too: its file is gone.
  assert.deepEqual(withoutListed({ ...DEFAULT_STATE, lastTick: { at, decisions: [{ automation: 'tidy', outcome: 'unlisted automation: it has no schedule' }], schedule: [] } }, 'tidy').lastTick, { at, decisions: [], schedule: [] })
  // Nothing of that name on the record, and no record: the state itself, so a caller can tell there is nothing to write.
  assert.equal(withoutListed(state, 'never-heard-of'), state)
  assert.equal(withoutListed(DEFAULT_STATE, 'tidy'), DEFAULT_STATE)
})

test("what an automation kept on this computer was given goes when it goes, and when a skill has its name too: the names given up, and the state with nothing left under a name, a skill's automations with a word included", () => {
  const at = '2026-10-09T07:00:00.000Z'
  const lastTick = { at, decisions: [], schedule: [row('answer-comments', { onThisComputer: true as const }), row('watch-competitor', { onThisComputer: true as const }), row('work-queue')] }
  const kept = { name: 'watch-competitor', text: 'Look.' }
  // Its file was removed, or renamed: the last tick listed it, this one does not.
  assert.deepEqual(namesGivenUp(lastTick, { automations: [kept, { name: 'work-queue' }] }), ['answer-comments'])
  // Still kept here: nothing is given up. A skill that is gone gives nothing up either: its switch can be taken back by hand.
  assert.deepEqual(namesGivenUp(lastTick, { automations: [kept, { name: 'answer-comments', text: 'Answer.' }] }), [])
  // The name went to a skill of the project: given up, so the skill starts off like any that arrives.
  assert.deepEqual(namesGivenUp(lastTick, { automations: [kept, { name: 'answer-comments' }] }), ['answer-comments'])
  // Its file is still there, with a slip that keeps it off the list: its picks wait for the fix.
  assert.deepEqual(namesGivenUp(lastTick, { automations: [kept], unreadable: [{ skill: 'answer-comments', own: true }] }), [])
  // A skill of that name whose schedule cannot be read is no such file.
  assert.deepEqual(namesGivenUp(lastTick, { automations: [kept], unreadable: [{ skill: 'answer-comments' }] }), ['answer-comments'])
  // A name a skill and an automation kept here both have, each named once.
  assert.deepEqual(namesGivenUp(lastTick, { automations: [kept], clashes: ['answer-comments', 'triage'] }), ['answer-comments', 'triage'])
  assert.deepEqual(namesGivenUp(undefined, { automations: [kept] }), [])

  const state = { ...DEFAULT_STATE, switches: { triage: at, 'triage quick': at, 'triage-all': at }, publishes: { 'triage quick': 'merge' as const }, paces: { 'triage consensual': { work: true as const } }, agents: { triage: 3, 'work-queue': 2 }, runsOn: { 'triage quick': 'codex' as const, 'triage-all': 'codex' as const }, models: { 'triage consensual': { agent: 'codex' as const, model: 'haiku' } } }
  assert.deepEqual(withoutName(state, 'triage'), { ...DEFAULT_STATE, switches: { 'triage-all': at }, agents: { 'work-queue': 2 }, runsOn: { 'triage-all': 'codex' } })
  assert.equal(withoutName(state, 'never-heard-of'), state)
})
