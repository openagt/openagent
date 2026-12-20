import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { reportedBy, reportedByLine } from './reported-by.js'

test('a report posted for someone opens with who reported it', () => {
  assert.equal(reportedByLine({ name: 'Suleiman Shahbari', login: 'suleimansh' }), "_Reported by Suleiman Shahbari (@suleimansh), from OpenAgent's dashboard._")
  assert.equal(reportedByLine({ login: 'suleimansh' }), "_Reported by @suleimansh, from OpenAgent's dashboard._")
  assert.equal(reportedByLine({ name: 'Suleiman' }), "_Reported by Suleiman, from OpenAgent's dashboard._")
  assert.equal(reportedByLine({}), undefined)
})

test('the reporter is read back from the first line, by their username alone', () => {
  for (const reporter of [{ name: 'Suleiman Shahbari', login: 'suleimansh' }, { login: 'suleimansh' }, { name: 'Rom (work)', login: 'suleimansh' }]) {
    assert.equal(reportedBy(`${reportedByLine(reporter)}\n\nThe Designs tab is empty.`), 'suleimansh')
  }
  assert.equal(reportedBy(`${reportedByLine({ name: 'Suleiman' })}\n\nIt is empty.`), undefined, 'a name alone names nobody')
  assert.equal(reportedBy(`${reportedByLine({ name: 'Bob (@rom)' })}\n\nIt is empty.`), undefined, 'a name cannot pass for a username')
  assert.equal(reportedBy(`It is empty.\n\n${reportedByLine({ login: 'suleimansh' })}`), undefined, 'only as the first line')
  assert.equal(reportedBy("_Reported by @suleimansh, from somewhere else._"), undefined)
})
