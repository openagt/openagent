import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { limitWindowWords, switchedAccountPrompt, switchedNotice } from './go-on.js'
import type { SessionEvent } from './session-event.js'
import { callDetail, olderFrom, reachingBack, windowBefore, windowOf, withoutLongTexts } from './log-window.js'

// The part of a session's log its page is sent: its end, the batch before a place, and no call's long texts.

const prompt = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
const said = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })
const call = (id: string): SessionEvent => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: `run ${id}`, whole: `run ${id}\nwith every line of it`, id } })
const printed = (id: string, text = `what ${id} printed`): SessionEvent => ({ kind: 'driver', event: { type: 'output', id, text } })
const edited = (id: string, path: string): SessionEvent => ({ kind: 'driver', event: { type: 'output', id, text: 'The file was updated.', changed: [{ path, added: 2, removed: 1 }] } })
const result = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'result', text } })
const spent = (costUsd: number): SessionEvent => ({ kind: 'usage', costUsd })

/** A turn: its prompt, `steps` calls with what each printed, the agent's answer, and the turn's end and cost. */
function turn(n: number, steps: number): SessionEvent[] {
  const calls = Array.from({ length: steps }, (_, at) => [call(`t${n}c${at}`), printed(`t${n}c${at}`)]).flat()
  return [prompt(`prompt ${n}`), ...calls, said(`answer ${n}`), result(`answer ${n}`), spent(1)]
}

/** Ten turns of 100 lines each. */
const LOG = Array.from({ length: 10 }, (_, n) => turn(n + 1, 48)).flat()

test('a page opens on the last turns of a long log, whole turns of them, not on the log from its first line', () => {
  const window = windowOf(LOG)
  assert.equal(window.from, 800, 'two turns: one alone is under the fewest lines a page is sent')
  assert.deepEqual(window.events[0], prompt('prompt 9'))
  assert.equal(window.events.length, 200)
  assert.equal(window.turns, 8, 'the prompts before it')
})

test('a short log is sent whole, and so is one with only a few lines before its last turns', () => {
  const short = [...turn(1, 10), ...turn(2, 10)]
  assert.equal(olderFrom(short), 0)
  // 30 lines, then two turns of 100.
  const withRest = [...turn(1, 13), ...turn(2, 48), ...turn(3, 48)]
  assert.equal(olderFrom(withRest), 0, 'no batch of 30 lines of its own')
})

test('the batch before a place is the turns before it, up to that place', () => {
  const older = windowBefore(LOG, 800)
  assert.equal(older.from, 600)
  assert.equal(older.events.length, 200)
  assert.deepEqual(older.events[0], prompt('prompt 7'))
  assert.equal(older.turns, 6)
  // Down to the log's first line, and nothing before it.
  assert.equal(windowBefore(LOG, 200).from, 0)
  assert.deepEqual(windowBefore(LOG, 0).events, [])
})

test('the batch reaches up to where the lines the page holds start, when that is after the place', () => {
  const older = windowBefore(LOG, 800, 900)
  assert.equal(older.from, 600)
  assert.equal(older.events.length, 300)
})

test('a turn of a thousand steps is cut at a message of the agent, never sent whole', () => {
  const steps = Array.from({ length: 500 }, (_, at) => [call(`c${at}`), printed(`c${at}`), ...(at % 50 === 49 ? [said(`progress ${at}`)] : [])]).flat()
  const long = [prompt('do it all'), ...steps]
  const from = olderFrom(long)
  assert.ok(long.length - from <= 400, `at most 400 lines, got ${long.length - from}`)
  assert.ok(long.length - from >= 120)
  const first = long[from]!
  assert.ok(first.kind === 'driver' && first.event.type === 'text', 'cut at a message, so no call is parted from its steps')
})

test('calls come without what they printed, and say so; what each was given comes whole, which the chat judges a turn by', () => {
  const { events } = windowOf([prompt('go'), call('a'), printed('a'), said('done')], 0)
  assert.deepEqual(events[1], call('a'))
  assert.deepEqual(events[2], { kind: 'driver', event: { type: 'output', id: 'a', text: '', held: true } })
  assert.ok(!JSON.stringify(events).includes('what a printed'))
})

test('an output keeps what the chat reads without opening its row: that it failed, and the files it changed', () => {
  const failed: SessionEvent = { kind: 'driver', event: { type: 'output', id: 'a', text: 'boom', failed: true, exitCode: 2, changed: [{ path: 'a.ts', added: 1, removed: 0 }] } }
  assert.deepEqual(withoutLongTexts(failed), { kind: 'driver', event: { type: 'output', id: 'a', text: '', held: true, failed: true, exitCode: 2, changed: [{ path: 'a.ts', added: 1, removed: 0 }] } })
  // An output that printed nothing holds nothing back.
  const quiet = printed('q', '')
  assert.equal(withoutLongTexts(quiet), quiet)
})

test('what the page counts of the lines before its window comes with it: each turn\'s end and cost, without the texts', () => {
  const { earlier } = windowOf(LOG)
  assert.deepEqual(earlier.filter(e => e.kind === 'usage').length, 8)
  const ends = earlier.filter(e => e.kind === 'driver' && e.event.type === 'result')
  assert.equal(ends.length, 8)
  assert.ok(ends.every(e => e.kind === 'driver' && e.event.type === 'result' && e.event.text === ''))
  assert.equal(earlier.length, 16, 'no prompt, no call, no message of the turns before')
})

test('a window comes with every message sent before it: its place, its turn, when and by whom, and how the agent\'s last words before the next start', () => {
  const { from, sent } = windowOf(LOG)
  assert.equal(sent.length, 8)
  assert.ok(sent.every(one => one.at < from))
  assert.deepEqual(sent[0], { at: 0, turn: 1, text: 'prompt 1', answer: 'answer 1' })
  assert.deepEqual(sent[7], { at: 700, turn: 8, text: 'prompt 8', answer: 'answer 8' })

  const steer = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'steered', text } })
  const log = [prompt('fix it'), said('looking'), steer('the logout too'), said('y'.repeat(400)), call('c1'), prompt('open a PR'), said('opened')]
  // The window starts in the second message's turn: its answer is in the window, and is cut.
  assert.deepEqual(windowOf(log, 4).sent, [{ at: 0, turn: 1, text: 'fix it', answer: 'looking' }, { at: 2, text: 'the logout too', answer: 'y'.repeat(300) }])
  assert.deepEqual(windowOf(log, 0).sent, [])
  const at = '2026-12-18T10:00:00.000Z'
  const by = { login: 'ada' }
  const signed: SessionEvent[] = [{ at, kind: 'driver', event: { type: 'start', prompt: 'fix it', by } }, { at, kind: 'driver', event: { type: 'steered', text: 'the logout too', by } }, prompt('open a PR')]
  assert.deepEqual(windowOf(signed, 2).sent, [{ at: 0, turn: 1, text: 'fix it', sentAt: at, by }, { at: 1, text: 'the logout too', sentAt: at, by }])
  // The batch before a place says the ones before itself, and two windows joined say the earlier one's.
  assert.deepEqual(windowBefore(LOG, 200).sent, [])
  assert.deepEqual(reachingBack(windowOf(LOG), windowBefore(LOG, 800, 800)).sent.map(one => one.at), [0, 100, 200, 300, 400, 500])
})

test('a window that cuts a turn comes with that turn\'s prompt, and none of its steps before the cut', () => {
  const log = [...turn(1, 5), prompt('the long one'), call('e1'), edited('e1', 'src/a.ts'), call('p1'), printed('p1'), said('half way'), call('p2'), printed('p2')]
  const at = log.findIndex(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text === 'half way')
  const window = windowOf(log, at)
  assert.equal(window.turns, 2)
  const ofTurn = window.earlier.filter(e => e.kind === 'driver' && (e.event.type === 'start' || e.event.type === 'output'))
  assert.deepEqual(ofTurn, [prompt('the long one')])
})

test('a window comes with what the agent had loaded last before it, so its first message says only what changed since', () => {
  const loaded = (path: string): SessionEvent => ({ kind: 'driver', event: { type: 'loaded', given: [{ label: 'Files', items: [{ name: path }] }] } })
  const log = [prompt('one'), loaded('a.md'), prompt('two'), loaded('b.md'), prompt('three'), loaded('c.md')]
  assert.deepEqual(windowOf(log, 4).earlier, [loaded('b.md')])
  assert.deepEqual(windowOf(log, 0).earlier, [])
})

test('a page opens on the turn a usage limit stopped, not on the prompt OpenAgent went on with on another account', () => {
  const steps = (n: number, from: number) => Array.from({ length: n }, (_, at) => [call(`s${from + at}`), printed(`s${from + at}`)]).flat()
  const notice: SessionEvent = { kind: 'driver', event: { type: 'notice', message: switchedNotice({ from: 'Dani', to: 'Dani_4', agent: 'Claude' }) } }
  const goOn = prompt(switchedAccountPrompt('Claude'))
  const log = [...LOG.slice(0, 800), prompt('prompt 9'), ...steps(20, 0), notice, goOn, ...steps(60, 20), said('answer 9'), result('answer 9'), spent(1)]
  const window = windowOf(log)
  assert.equal(window.from, 800, 'the switch\'s notice, which names the accounts, comes with the prompt after it')
  assert.ok(window.events.includes(notice) && window.events.includes(goOn))
})

test('two windows of one log that meet are one, and two that do not are not joined', () => {
  const end = windowOf(LOG)
  const older = windowBefore(LOG, end.from)
  const joined = reachingBack(end, older)
  assert.equal(joined.from, 600)
  assert.equal(joined.turns, 6)
  assert.equal(joined.events.length, 400)
  assert.equal(joined.events[200], end.events[0], 'its own lines are the same ones')
  // Overlapping: the later window's lines are kept for the part both hold.
  assert.equal(reachingBack(end, windowBefore(LOG, 800, 900)).events.length, 400)
  // A window that ends before the other starts leaves a hole: not joined.
  assert.equal(reachingBack(end, windowBefore(LOG, 600)), end)
  assert.equal(reachingBack(older, end), older, 'nor one that starts later')
})

test('what a call printed is read by its id', () => {
  assert.deepEqual(callDetail(LOG, 't3c7'), { output: 'what t3c7 printed' })
  assert.deepEqual(callDetail(LOG, 'no-such-call'), {})
})

test("a limit's window in a sentence is never one of its agent's own names for it", () => {
  assert.deepEqual(['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_overage_included', 'thirty_day'].map(limitWindowWords), ['five-hour', 'weekly', 'weekly Opus', 'weekly model', 'thirty-day'])
})
