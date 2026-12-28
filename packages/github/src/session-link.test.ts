import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { HEADER_LINE } from './session-link.js'

// Everything an agent posts on GitHub links its session (#3035), with one header (#3052): what the agent is told of it.

test('an agent is told to open what it posts with its header, which commands write it, and which one prints it for the rest', () => {
  assert.match(HEADER_LINE, /`github open`.*`github comment`.*write the header for you\. In what you post any other way.*`github header`/)
})
