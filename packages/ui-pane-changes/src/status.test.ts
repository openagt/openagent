import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readFileStatuses } from './status.js'

const fakeGit = (out: string) => async () => out

test('readFileStatuses maps porcelain codes to untracked/added/modified/deleted', async () => {
  const out = [' M src/a.ts', '?? src/new.ts', ' D src/gone.ts', 'A  src/added.ts', 'AM src/added-then-edited.ts', 'AD src/added-then-gone.ts', '?? cloned/', '?? src/last.ts', ''].join('\0')
  const map = await readFileStatuses('/repo', fakeGit(out))
  assert.deepEqual(map, {
    'src/a.ts': 'modified',
    'src/new.ts': 'untracked',
    'src/gone.ts': 'deleted',
    'src/added.ts': 'added', // a new file staged: "A", as git marks it
    'src/added-then-edited.ts': 'added',
    'src/added-then-gone.ts': 'deleted',
    cloned: 'untracked', // a repository of its own, which git ends with a slash
    'src/last.ts': 'untracked',
  })
})

test('a file moved with `git mv` and not committed is its old name deleted and its new one added, as once it is committed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'file-status-'))
  try {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir })
    git('init', '-q')
    await writeFile(join(dir, 'old.ts'), 'const a = 1\n')
    git('add', '-A')
    git('commit', '-qm', 'a')
    git('mv', 'old.ts', 'new.ts')
    assert.deepEqual(await readFileStatuses(dir), { 'old.ts': 'deleted', 'new.ts': 'added' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('readFileStatuses yields {} when git fails (not a repo)', async () => {
  const map = await readFileStatuses('/repo', async () => {
    throw new Error('fatal: not a git repository')
  })
  assert.deepEqual(map, {})
})
