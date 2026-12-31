import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { projectFiles } from './project-files.js'
import type { GitRunner } from '@openagt/git'

const CWD = '/proj'

/** A git that lists `files`, `deleted` of them gone from the disk. */
const listing = (files: string, deleted = ''): GitRunner => async args => (args.includes('--deleted') ? deleted : files)

test('projectFiles parses NUL-separated output, deduped + sorted', async () => {
  const calls: { args: string[]; cwd: string }[] = []
  const agent: GitRunner = async (args, cwd) => {
    calls.push({ args, cwd })
    // git -z output ends with a trailing NUL.
    return args.includes('--deleted') ? '' : 'src/b.ts\0README.md\0src/a.ts\0'
  }
  const files = await projectFiles(CWD, agent)
  assert.deepEqual(files, ['README.md', 'src/a.ts', 'src/b.ts'])
  assert.deepEqual(calls, [
    { args: ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd: CWD },
    { args: ['ls-files', '-z', '--deleted'], cwd: CWD },
  ])
})

test('projectFiles drops the trailing empty entry from the final NUL', async () => {
  const files = await projectFiles(CWD, listing('only.ts\0'))
  assert.deepEqual(files, ['only.ts'])
})

test('projectFiles de-dupes a path that appears twice', async () => {
  const files = await projectFiles(CWD, listing('dup.ts\0dup.ts\0other.ts\0'))
  assert.deepEqual(files, ['dup.ts', 'other.ts'])
})

test('projectFiles leaves out a file deleted on disk, which git lists until that is committed', async () => {
  assert.deepEqual(await projectFiles(CWD, listing('gone.ts\0kept.ts\0', 'gone.ts\0')), ['kept.ts'])
})

test('projectFiles yields [] when git fails', async () => {
  const files = await projectFiles(CWD, async () => {
    throw new Error('not a git repository')
  })
  assert.deepEqual(files, [])
})
