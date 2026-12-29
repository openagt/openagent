import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { projectFiles } from './project-files.js'
import type { GitRunner } from '@openagt/git'

const CWD = '/proj'

test('projectFiles parses NUL-separated output, deduped + sorted', async () => {
  const calls: { args: string[]; cwd: string }[] = []
  const agent: GitRunner = async (args, cwd) => {
    calls.push({ args, cwd })
    // git -z output ends with a trailing NUL.
    return 'src/b.ts\0README.md\0src/a.ts\0'
  }
  const files = await projectFiles(CWD, agent)
  assert.deepEqual(files, ['README.md', 'src/a.ts', 'src/b.ts'])
  assert.deepEqual(calls, [
    { args: ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd: CWD },
  ])
})

test('projectFiles drops the trailing empty entry from the final NUL', async () => {
  const files = await projectFiles(CWD, async () => 'only.ts\0')
  assert.deepEqual(files, ['only.ts'])
})

test('projectFiles de-dupes a path that appears twice', async () => {
  const files = await projectFiles(CWD, async () => 'dup.ts\0dup.ts\0other.ts\0')
  assert.deepEqual(files, ['dup.ts', 'other.ts'])
})

test('projectFiles yields [] when git fails', async () => {
  const files = await projectFiles(CWD, async () => {
    throw new Error('not a git repository')
  })
  assert.deepEqual(files, [])
})
