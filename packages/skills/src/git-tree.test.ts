import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { GitRunner } from '@openagt/hooks'
import { gitAt } from './git-tree.js'

const git: GitRunner = async (args, cwd) =>
  (await promisify(execFile)('git', ['-c', 'user.name=tester', '-c', 'user.email=tester@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd })).stdout

test('what git answers about the commit a ref names is kept while the ref stays, and asked again once it moved; a ref by a short name is asked each time', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-skills-git-at-')))
  try {
    const root = join(dir, 'shop')
    await mkdir(root)
    await git(['init', '-q', '--bare', '-b', 'main', join(dir, 'origin.git')], dir)
    await git(['init', '-q', '-b', 'main'], root)
    await git(['remote', 'add', 'origin', join(dir, 'origin.git')], root)
    const land = async (file: string): Promise<void> => {
      await writeFile(join(root, file), `${file}\n`)
      await git(['add', '-A'], root)
      await git(['commit', '-q', '-m', file], root)
      await git(['push', '-q', 'origin', 'main'], root)
    }
    await land('one.md')
    const asked: string[] = []
    const counted: GitRunner = (args, cwd) => (asked.push(args.join(' ')), git(args, cwd))
    const main = 'refs/remotes/origin/main'
    const list = (ref: string): Promise<string> => gitAt(ref, counted)(['ls-tree', '--name-only', ref], root)
    assert.equal(await list(main), 'one.md\n')
    assert.equal(await list(main), 'one.md\n')
    assert.equal(asked.length, 1, 'the second ask started no git')
    await land('two.md')
    assert.equal(await list(main), 'one.md\ntwo.md\n')
    assert.equal(asked.length, 2)
    await list('origin/main')
    await list('origin/main')
    assert.equal(asked.length, 4, 'no file to watch for a short name')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
