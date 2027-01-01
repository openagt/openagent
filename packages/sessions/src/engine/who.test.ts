import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fromLine } from './who.js'

const SULEIMAN = { login: 'suleimansh', name: 'Suleiman Shahbari', id: 13323859, owner: true, owners: ['suleimansh'] }
const ROM = { login: 'brillout', name: 'Rom' }

test("a message says who it is from when that is not whom the session was started for, and in a session nobody started, always: its commits name the humans who prompted them (#2941)", () => {
  assert.equal(fromLine(ROM, SULEIMAN), 'This message is from Rom (@brillout), not from Suleiman Shahbari (@suleimansh), whom this session was started for.')
  assert.equal(fromLine({ login: 'suleimansh' }, SULEIMAN), undefined)
  assert.equal(fromLine(ROM, undefined), 'This message is from Rom (@brillout).')
  assert.equal(fromLine({ openagent: 'scheduler', automation: 'reply', for: 'brillout' }, undefined), undefined, "OpenAgent's own is from nobody")
  assert.equal(fromLine(undefined, undefined), undefined, 'a computer of one person')
})
