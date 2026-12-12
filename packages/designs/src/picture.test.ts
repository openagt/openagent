import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { HOST_RULES } from './picture.js'

test("a board's picture fetches nothing but its web fonts: every name is not found but Google Fonts'", () => {
  assert.equal(HOST_RULES, 'MAP * ~NOTFOUND, EXCLUDE fonts.googleapis.com, EXCLUDE fonts.gstatic.com')
})
