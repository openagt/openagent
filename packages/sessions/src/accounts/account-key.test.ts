import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { accountKey } from './account-key.js'

test('an account keeps its key when it is renamed', () => {
  assert.equal(accountKey({ own: true, name: 'This computer' }), 'own')
  assert.equal(accountKey({ own: false, added: '2026-12-01T10:00:00Z', name: 'Dani' }), accountKey({ own: false, added: '2026-12-01T10:00:00Z', name: 'Daniela' }))
  assert.equal(accountKey({ own: false, name: 'Dani' }), 'Dani')
})
