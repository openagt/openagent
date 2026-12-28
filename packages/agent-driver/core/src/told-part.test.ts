import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { joinParts, splitParts } from './told-part.js'

test('the parts told an agent are one text, an empty line between two, and come apart again as they were, each with its plugin, also one with empty lines of its own', () => {
  const parts = [{ text: 'Found:\n\n[1]', plugin: '@openagt/scheduled-agents' }, { text: 'Your pushes go to a fork.' }, { text: 'A person reads this.', plugin: '@openagt/ask' }]
  const { attached, attachedParts } = joinParts(parts)
  assert.equal(attached, 'Found:\n\n[1]\n\nYour pushes go to a fork.\n\nA person reads this.')
  assert.deepEqual(splitParts(attached!, attachedParts), parts)
})

test('no part is no text, and a text nothing says the parts of is one', () => {
  assert.deepEqual(joinParts([]), {})
  assert.deepEqual(splitParts('One.\n\nTwo.'), [{ text: 'One.\n\nTwo.' }])
})
