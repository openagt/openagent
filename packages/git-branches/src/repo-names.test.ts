import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { nameRepos } from './repo-names.js'

test('no copy of a repo is named as the scratch folder', () => {
  assert.deepEqual(
    nameRepos(['/work/tmp', '/work/site']).map(repo => repo.name),
    ['tmp-2', 'site'],
  )
})
