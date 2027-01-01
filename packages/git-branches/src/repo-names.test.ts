import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { isCopyName, nameRepos } from './repo-names.js'

test('no copy of a repo is named as the scratch folder', () => {
  assert.deepEqual(
    nameRepos(['/work/tmp', '/work/site']).map(repo => repo.name),
    ['tmp-2', 'site'],
  )
})

test('a repo whose name starts with a dot is copied without it, told apart from one that has the name already', () => {
  const names = nameRepos(['/work/dotfiles', '/work/.dotfiles', '/work/.github']).map(repo => repo.name)
  assert.deepEqual(names, ['dotfiles', 'dotfiles-2', 'github'])
  assert.ok(names.every(isCopyName))
})
