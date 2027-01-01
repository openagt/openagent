import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { pickIn, pickWhere, publishLevelOf, takesBranch } from './publish-levels.js'

test('among the levels offered, the pick in force is the one saved, else Commit, else the furthest offered short of the saved one', () => {
  assert.equal(pickIn('pr', ['nothing', 'commit', 'branch', 'pr']), 'pr')
  assert.equal(pickIn(undefined, ['nothing', 'commit', 'branch']), 'commit')
  assert.equal(pickIn('merge', ['nothing', 'commit', 'branch']), 'branch')
  assert.equal(pickIn('branch', ['nothing', 'commit']), 'commit')
})

test("in the project's own folder a session starts at the folder; on a branch of its own at the pick saved, Commit with none, Off for the folder saved where it is not offered", () => {
  assert.equal(pickWhere(undefined, 'folder'), 'folder')
  assert.equal(pickWhere('nothing', 'folder'), 'folder')
  assert.equal(pickWhere(undefined, 'branch'), 'commit')
  assert.equal(pickWhere('merge', 'branch'), 'merge')
  assert.equal(pickWhere('folder', 'branch'), 'nothing')
  assert.equal(pickIn('folder', ['nothing', 'commit', 'branch', 'pr']), 'nothing')
  assert.equal(pickIn('nothing', ['folder', 'commit', 'branch', 'pr'], 'folder'), 'folder')
})

test('every level takes a branch of its own; the project\'s folder and Off take none', () => {
  assert.deepEqual(['folder', 'nothing', 'commit', 'branch', 'pr', 'merge'].map(pick => takesBranch(pick as never)), [false, false, true, true, true, true])
  assert.equal(takesBranch(undefined), false)
})

test('the project\'s folder and Off hand the session no level; every other pick is its own level', () => {
  assert.equal(publishLevelOf('folder'), undefined)
  assert.equal(publishLevelOf('nothing'), undefined)
  assert.equal(publishLevelOf('commit'), 'commit')
  assert.equal(publishLevelOf('branch'), 'branch')
  assert.equal(publishLevelOf('pr'), 'pr')
  assert.equal(publishLevelOf('merge'), 'merge')
})
