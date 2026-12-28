import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { checkPath, COMPUTER, isStorePath, isUnder, PERSON, projectScope, scopeKey, SESSIONS } from './store.js'

test('a store takes relative paths separated by /, without empty, . or .. parts', () => {
  for (const path of ['a.json', 'tickets/a.md', '.openagent/settings.json']) assert.ok(isStorePath(path), path)
  for (const path of ['', '/etc/passwd', 'a//b', './a', 'a/../b', '..', 'a\\b', 'a/']) assert.ok(!isStorePath(path), JSON.stringify(path))
  assert.equal(checkPath('', { dir: true }), '', "a folder may be the scope's top")
  assert.throws(() => checkPath(''), /is no path in a store/)
  assert.ok(isUnder('tickets/a.md', 'tickets') && isUnder('tickets', 'tickets') && isUnder('a', ''))
  assert.ok(!isUnder('tickets-old/a.md', 'tickets'), 'a folder whose name starts the same is another folder')
})

test('a scope in one word: a project is its repository on every computer, or its folder when it has no remote', () => {
  assert.deepEqual([PERSON, COMPUTER, SESSIONS].map(scopeKey), ['person', 'computer', 'sessions'])
  assert.equal(scopeKey(projectScope({ dir: '/home/me/shop', remote: 'github.com/acme/shop' })), 'project:github.com/acme/shop')
  assert.equal(scopeKey(projectScope({ dir: '/home/me/notes' })), 'project:local/home/me/notes')
  assert.equal(scopeKey(projectScope({ dir: '/x', remote: 'host/../../etc' })), 'project:host/etc', 'an address never leads out of the projects')
})
