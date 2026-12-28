import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { picksIn, saidOf, type Picks } from './said.js'

const options = [{ id: 'l', label: 'Lint' }, { id: 't', label: 'Types, strict' }, { id: 'e', label: 'E2E' }]

test('what the agent is told of the picks reads back as the same picks', () => {
  const several: [Picks, string][] = [
    [{ picked: ['l', 'e'] }, 'Lint, E2E'],
    [{ picked: ['t'] }, 'Types, strict'],
    [{ picked: ['l', 't'], words: 'and the docs, too' }, 'Lint, Types, strict, and the docs, too'],
    [{ picked: [], words: 'Linting only' }, 'Linting only'],
    [{ picked: [] }, '(none)'],
  ]
  for (const [picks, said] of several) {
    assert.equal(saidOf({ options }, picks), said)
    assert.deepEqual(picksIn({ options, multi: true }, said), picks)
  }
  assert.deepEqual(picksIn({ options }, 'E2E'), { picked: ['e'] })
  assert.deepEqual(picksIn({ options }, 'Lint, E2E'), { picked: [], words: 'Lint, E2E' })
})
