import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { RunCard } from '@openagt/agent-driver'
import { prsOf } from './server.js'

test("a run's every pull request is read from its record, each once: the earlier ones, the one its card names, its copies'", () => {
  // Session 2026-12-06T02-39-14-231Z: #2518 merged, then #2521 opened; its row named #2521 alone.
  const card = {
    id: 'r',
    status: 'done',
    pr: { number: 2521, url: 'https://github.com/o/r/pull/2521' },
    caller: {
      earlierPrs: [{ number: 2518, url: 'https://github.com/o/r/pull/2518', state: 'merged' }, { number: 2521, url: 'https://github.com/o/r/pull/2521' }, 'not one'],
      copyPrs: [{ repo: 'site', number: 4, url: 'https://github.com/o/site/pull/4', state: 'open' }, { number: 5, url: 'https://github.com/o/x/pull/5' }],
    },
  } as unknown as RunCard
  assert.deepEqual(prsOf(card), [
    { number: 2518, url: 'https://github.com/o/r/pull/2518' },
    { number: 2521, url: 'https://github.com/o/r/pull/2521' },
    { repo: 'site', number: 4, url: 'https://github.com/o/site/pull/4' },
  ])
  assert.deepEqual(prsOf({ id: 'none', status: 'done' } as unknown as RunCard), [])
})
