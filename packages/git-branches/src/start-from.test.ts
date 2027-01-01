import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { START_FROM } from './start-from.js'

test('where every next session of a project starts, by its id: the local branch or a branch of origin’s, the main branch being no entry; a pick that is not one is dropped', () => {
  const local = { kind: 'local' }
  const published = { kind: 'published', branch: 'local' }
  assert.deepEqual(START_FROM.parse({ 'app-1a2b': local, 'web-3c4d': 'main', '': local, 'api-5e6f': true }), { 'app-1a2b': local })
  assert.deepEqual(START_FROM.parse({ 'app-1a2b': published, 'web-3c4d': local }), { 'app-1a2b': published, 'web-3c4d': local }, 'a branch literally named local is no local pick')
  assert.deepEqual(START_FROM.parse({ 'app-1a2b': 'local' }), {}, 'a bare word is no pick')
  assert.deepEqual(START_FROM.parse({ a: { kind: 'published' }, b: { kind: 'published', branch: '--upload-pack=x' }, c: { kind: 'published', branch: 'a b' }, d: { kind: 'main' } }), {}, 'a pick names a branch')
  assert.deepEqual(START_FROM.parse({ e: { kind: 'branch', branch: 'spike' }, f: { kind: 'branch', branch: 'a b' } }), { e: { kind: 'branch', branch: 'spike' } }, "one of the folder's own branches, by its name")
  assert.equal(START_FROM.parse(['app-1a2b']), undefined)
  assert.equal(START_FROM.parse('local'), undefined)
  const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`p-${i}`, local]))
  assert.equal(Object.keys(START_FROM.parse(many) ?? {}).length, 200, 'bounded')
})

test('on a computer shared by a team, where sessions start is each person’s own', () => {
  assert.equal(START_FROM.perPerson, true)
})
