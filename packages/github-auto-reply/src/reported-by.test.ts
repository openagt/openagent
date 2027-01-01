import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { bodyOf, reporterLine } from '@openagt/report-bug/body'
import { reportedBy } from './reported-by.js'

const seen = { page: '/settings/safe', browser: 'Chrome 158 on macOS', window: '1512×805', version: '0.69.0' }

test('the reporter is read back from what the report-bug plugin writes, by their username alone (#2973)', () => {
  for (const reporter of [{ name: 'Suleiman Shahbari', login: 'suleimansh' }, { login: 'suleimansh' }, { name: 'Rom (work)', login: 'suleimansh' }]) {
    assert.equal(reportedBy(bodyOf({ text: 'A Sign out button.', seen, reporter })), 'suleimansh')
  }
  assert.equal(reportedBy(bodyOf({ text: 'A Sign out button.', seen, reporter: { name: 'Suleiman' } })), undefined, 'a name alone names nobody')
  assert.equal(reportedBy(bodyOf({ text: 'A Sign out button.', seen, reporter: { name: 'Bob (@rom)' } })), undefined, 'a name cannot pass for a username')
  assert.equal(reportedBy(bodyOf({ text: 'A Sign out button.', seen })), undefined, 'posted as their own account: no line')
})

test('only as the first line, and only in its words', () => {
  assert.equal(reportedBy(`It is empty.\n\n${reporterLine({ login: 'suleimansh' })}`), undefined)
  assert.equal(reportedBy('_Reported by @suleimansh, from somewhere else._'), undefined)
})
