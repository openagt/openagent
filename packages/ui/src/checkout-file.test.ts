import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { safeRepoPath } from './checkout-file.js'

test('safeRepoPath rejects everything that is not a plain repo-relative path', () => {
  assert.equal(safeRepoPath('src/a.ts'), true)
  assert.equal(safeRepoPath('a.ts'), true)
  for (const bad of [
    '',
    '../outside.ts',
    'src/../../outside.ts',
    '/etc/passwd',
    'C:\\Windows\\win.ini',
    '--output=/tmp/pwned', // git would read a leading dash as a flag
    '.git/config',
    '.git\\config',
    '.GIT/config', // macOS and Windows are case-insensitive: this opens the same file
    'nested/.Git/config',
    'src//a.ts',
    'a\0b',
  ]) {
    assert.equal(safeRepoPath(bad), false, `expected ${JSON.stringify(bad)} to be rejected`)
  }
})
