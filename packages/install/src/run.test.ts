import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { asAdmin, quoted } from './run.js'

test('quoted keeps any value one word, quotes included', () => {
  for (const value of ["it's", 'a b', '$HOME', '"x"', "''"]) assert.equal(execFileSync('/bin/sh', ['-c', `printf '%s' ${quoted(value)}`], { encoding: 'utf8' }), value)
})

test('a computer with no `sudo` is said to have none, with what to do', async () => {
  const before = process.env['PATH']
  process.env['PATH'] = '/not/here'
  try {
    await assert.rejects(asAdmin({ says: 'Asks for the password', script: 'exit 1' }, { out: () => {}, err: () => {} }), { message: 'it needs `sudo` to act as the administrator, and this computer has none. Install sudo, then run this again.' })
  } finally {
    process.env['PATH'] = before
  }
})
