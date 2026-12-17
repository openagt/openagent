import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { unpushedIn, unpushedWords } from './in-vm.js'

test('the work in the VM pushed nowhere is read off what its script printed, and said in words', () => {
  const found = unpushedIn('2\t1\t0\tshop\n0\t0\t3\tprojects/site with\ttab\n\n')
  assert.deepEqual(found, [
    { folder: 'shop', commits: 2, files: 1, stashes: 0 },
    { folder: 'projects/site with\ttab', commits: 0, files: 0, stashes: 3 },
  ])
  assert.equal(unpushedWords(found[0]!), 'shop: 2 commits not pushed, 1 file not committed')
  assert.equal(unpushedWords({ folder: 'blog', commits: 1, files: 0, stashes: 1 }), 'blog: 1 commit not pushed, 1 stash')
  assert.deepEqual(unpushedIn(''), [])
})
