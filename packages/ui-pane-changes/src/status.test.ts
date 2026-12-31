import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFileStatuses } from './status.js'

const fakeGit = (out: string) => async () => out

test('readFileStatuses maps porcelain codes to untracked/added/modified/deleted', async () => {
  const out = [' M src/a.ts', '?? src/new.ts', ' D src/gone.ts', 'A  src/added.ts', 'AM src/added-then-edited.ts', 'AD src/added-then-gone.ts', 'R  src/renamed.ts', 'old.ts', '?? src/last.ts', ''].join('\0')
  const map = await readFileStatuses('/repo', fakeGit(out))
  assert.deepEqual(map, {
    'src/a.ts': 'modified',
    'src/new.ts': 'untracked',
    'src/gone.ts': 'deleted',
    'src/added.ts': 'added', // a new file staged: "A", as git marks it
    'src/added-then-edited.ts': 'added',
    'src/added-then-gone.ts': 'deleted',
    'src/renamed.ts': 'modified', // a rename dots the new path
    'src/last.ts': 'untracked',
  })
})

test('readFileStatuses yields {} when git fails (not a repo)', async () => {
  const map = await readFileStatuses('/repo', async () => {
    throw new Error('fatal: not a git repository')
  })
  assert.deepEqual(map, {})
})
