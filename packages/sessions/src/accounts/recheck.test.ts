import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentAccount, RotatedTurn, UsageWindow } from '@openagt/agent-driver'
import { addAccount, markLimited, OWN_NAME, readAccounts } from './accounts.js'
import { readingHasRoom } from './recheck.js'
import { accountRotation, UsageLimitError } from './rotation.js'
import { testLogins } from './test-logins.js'

// An account a limit keeps out is asked of its agent before a session passes it over: the limit
// may be gone before the time it said (the person moved to a bigger plan).

const HOUR = 60 * 60_000
const NOW = Date.parse('2026-10-22T12:00:00Z')
const ROOM: UsageWindow[] = [{ window: 'five_hour', percentUsed: 4 }, { window: 'seven_day', percentUsed: 30 }]
const FULL: UsageWindow[] = [{ window: 'five_hour', percentUsed: 100, resetsAt: NOW + HOUR }, { window: 'seven_day', percentUsed: 30 }]

function withFile(body: (path: string) => Promise<void>): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'accounts-recheck-'))
    try {
      await body(join(dir, 'accounts.json'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

/** A turn that runs on whatever account it is given, saying which; a limit stops the first turn on an account of `limitedOn`. */
function turnOn(ran: string[], limitedOn: string[] = []): RotatedTurn {
  return {
    current: {},
    text: 'go',
    opts: {},
    emit: () => {},
    stopped: () => false,
    continueFrom: () => {},
    run: async (account: AgentAccount) => {
      ran.push(account.name)
      return limitedOn.includes(account.name) && ran.filter(name => name === account.name).length === 1 ? { limited: true, resetsAt: NOW + 2 * HOUR } : { limited: false, turn: { text: `done on ${account.name}` } }
    },
  }
}

/** The agent's accounts, answering how full each is with `reading` and saying who was asked, and since when. */
function reading(answer: (account: AgentAccount) => UsageWindow[] | undefined) {
  const asked: [string, number | undefined][] = []
  const logins = testLogins('claude', {
    usage: async (account, _env, since) => {
      asked.push([account.name, since])
      return answer(account)
    },
  })
  return { logins, asked }
}

test('a reading has room when no window is used up, or the one used up has reset', () => {
  assert.equal(readingHasRoom(ROOM, NOW), true)
  assert.equal(readingHasRoom(FULL, NOW), false)
  assert.equal(readingHasRoom(FULL, NOW + HOUR), true)
  assert.equal(readingHasRoom([{ window: 'five_hour', percentUsed: 100 }], NOW + 10 * HOUR), false, 'no reset said: still used up')
  assert.equal(readingHasRoom([], NOW), false, 'a reading of nothing says nothing')
  assert.equal(readingHasRoom([...ROOM, { window: 'seven_day_opus', percentUsed: 100 }], NOW), true, "one model's own week, used up, keeps no other model out")
})

test('a session on an account a limit kept out stays on it when its agent says it has room again (a bigger plan): no one else\'s account is taken', withFile(async path => {
  addAccount('Dani', 'd', path)
  markLimited(OWN_NAME, NOW + 2 * HOUR, NOW - HOUR, path)
  const { logins, asked } = reading(() => ROOM)
  const ran: string[] = []
  const turn = await accountRotation(logins, { several: true, path, now: () => NOW }).turn({}, turnOn(ran))
  assert.equal(turn.text, `done on ${OWN_NAME}`)
  assert.deepEqual(ran, [OWN_NAME])
  assert.deepEqual(asked, [[OWN_NAME, NOW - HOUR]], 'asked for a reading since the limit was hit')
  const own = readAccounts(path).find(account => account.name === OWN_NAME)!
  assert.equal(own.limitedUntil, undefined, 'free on the list: the launcher says so too')
  assert.equal(own.limitedAt, undefined)
}))

test('one still at its limit, or whose agent cannot say, is passed over and stays limited', withFile(async path => {
  addAccount('Dani', 'd', path)
  addAccount('Rom', 'r', path)
  markLimited(OWN_NAME, NOW + 2 * HOUR, NOW - HOUR, path)
  markLimited('Dani', NOW + 3 * HOUR, NOW - HOUR, path)
  const { logins, asked } = reading(account => (account.name === OWN_NAME ? FULL : undefined))
  const ran: string[] = []
  await accountRotation(logins, { several: true, path, now: () => NOW }).turn({}, turnOn(ran))
  assert.deepEqual(ran, ['Rom'])
  assert.deepEqual(asked.map(([name]) => name), [OWN_NAME, 'Dani'], 'both asked at once')
  assert.deepEqual(readAccounts(path).map(account => [account.name, account.limitedUntil]), [
    [OWN_NAME, NOW + 2 * HOUR],
    ['Dani', NOW + 3 * HOUR],
    ['Rom', undefined],
  ])
}))

test('a free account is not asked; one the limit just stopped in this turn is not asked again, the next one is', withFile(async path => {
  addAccount('Dani', 'd', path)
  markLimited('Dani', NOW + 2 * HOUR, NOW - HOUR, path)
  // Its agent says room for every one: what it says of the own login is from before this turn's limit.
  const { logins, asked } = reading(() => ROOM)
  const ran: string[] = []
  const turn = await accountRotation(logins, { several: true, path, now: () => NOW }).turn({}, turnOn(ran, [OWN_NAME]))
  assert.deepEqual(ran, [OWN_NAME, 'Dani'])
  assert.equal(turn.text, 'done on Dani')
  assert.deepEqual(asked, [['Dani', NOW - HOUR]])
  assert.equal(readAccounts(path).find(account => account.name === OWN_NAME)?.limitedUntil, NOW + 2 * HOUR)
}))

test('every account still at its limit, as its agent says: the turn cannot go on', withFile(async path => {
  addAccount('Dani', 'd', path)
  markLimited(OWN_NAME, NOW + 2 * HOUR, NOW - HOUR, path)
  markLimited('Dani', NOW + HOUR, NOW - HOUR, path)
  const { logins } = reading(() => FULL)
  const ran: string[] = []
  await assert.rejects(accountRotation(logins, { several: true, path, now: () => NOW }).turn({}, turnOn(ran)), (error: unknown) => error instanceof UsageLimitError && /Dani's is free again in 1 h/.test(error.message))
  assert.deepEqual(ran, [])
}))
