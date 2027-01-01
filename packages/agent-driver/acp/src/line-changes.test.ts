import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { lineChanges } from './line-changes.js'

test("an edit's lines are counted from the file before and after it", () => {
  assert.deepEqual(lineChanges('a\nb\nc\n', 'a\nB\nc\n'), { added: 1, removed: 1 })
  assert.deepEqual(lineChanges('', 'a\nb\n'), { added: 2, removed: 0 }, 'a new file')
  assert.deepEqual(lineChanges('a\nb\n', ''), { added: 0, removed: 2 }, 'an emptied file')
  assert.deepEqual(lineChanges('a\nb\n', 'a\nb\n'), { added: 0, removed: 0 })
  assert.deepEqual(lineChanges('a\nb\nc\nd\n', 'x\na\nc\nd\ny\n'), { added: 2, removed: 1 }, 'a line kept between two changes is no change')
  assert.deepEqual(lineChanges('a\na\n', 'a\na\na\n'), { added: 1, removed: 0 }, 'the ends do not count one line twice')
})

test('a change too large to compare line by line is counted whole', () => {
  const many = (word: string) => `${word}\nsame\n`.repeat(1_500)
  assert.deepEqual(lineChanges(many('old'), many('new')), { added: 2_999, removed: 2_999 })
})
