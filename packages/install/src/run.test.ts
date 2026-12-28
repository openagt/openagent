import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { quoted } from './run.js'

test('quoted keeps any value one word, quotes included', () => {
  for (const value of ["it's", 'a b', '$HOME', '"x"', "''"]) assert.equal(execFileSync('/bin/sh', ['-c', `printf '%s' ${quoted(value)}`], { encoding: 'utf8' }), value)
})
