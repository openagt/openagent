import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import report from './module.js'

test('report is a plugin kept per person, named as a person reads it', () => {
  assert.equal(report.name, 'report')
  assert.deepEqual([report.plugin?.scope, report.plugin?.label], ['person', 'Report a bug'])
})
