import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fakeRun } from '@openagt/hooks/testing'
import { HEADER_LINE, tellHeader } from './session-link.js'

// Everything an agent posts on GitHub links its session (#3035), with one header (#3052): what the agent is told of it.

/** What a run is told, all of it. */
function told(given: Parameters<typeof fakeRun>[0]): string[] {
  const run = fakeRun(given)
  tellHeader(run)
  return run.context.map(part => part.text)
}

test('an agent is told to open what it posts with its header, which commands write it, and which one prints it for the rest', () => {
  assert.deepEqual(told({ facts: { github: { account: 'brillout-agent' } } }), [HEADER_LINE])
  assert.match(HEADER_LINE, /`github open`.*`github comment`.*write the header for you\. In what you post any other way.*`github header`/)
})

test("a run that works as no account of OpenAgent's is told nothing: what it posts is the person's own", () => {
  assert.deepEqual(told({ facts: {} }), [])
})
