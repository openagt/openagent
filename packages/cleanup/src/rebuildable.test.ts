import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { git } from '@openagt/sessions/testing'
import { rebuildableIn } from './rebuildable.js'
import { aged, daysAgo, files, inFolder, NOW, repository } from './test-folders.js'

// Which folders of a session's folder an install or a build makes again, asked of real repositories: what git ignores
// and tracks is git's to say.

const found = async (dir: string): Promise<string[]> => (await rebuildableIn(dir, 14, NOW.getTime())).map(path => relative(dir, path)).sort()

test('what git ignores and an install or a build made goes; what is tracked, not ignored, or ignored by another name stays', () =>
  inFolder(async dir => {
    const repo = join(dir, 'shop')
    await repository(repo, ['node_modules', 'dist', '.env', 'notes/', '.venv', 'target'])
    await files(repo, ['node_modules/a/index.js', 'packages/web/node_modules/b/index.js', 'packages/web/dist/app.js', '.env', 'notes/plan.md', 'build/by-hand.js', '.venv/bin/python', '.venv/CACHEDIR.TAG', 'src/index.ts'])
    // One whose `dist` holds a file it tracks.
    await files(repo, ['tools/dist/kept.js', 'tools/dist/built.js'])
    await git(['add', '-f', 'tools/dist/kept.js'], repo)
    await aged(dir, daysAgo(20))
    assert.deepEqual(await found(dir), ['shop/.venv', 'shop/node_modules', 'shop/packages/web/dist', 'shop/packages/web/node_modules'])
  }))

test('a repository worked in lately, one within another, and a link are left as they are', () =>
  inFolder(async dir => {
    const [old, fresh] = [join(dir, 'old'), join(dir, 'fresh')]
    for (const repo of [old, fresh]) {
      await repository(repo, ['node_modules', 'dist', '.branches'])
      await files(repo, ['node_modules/a/index.js', 'dist/app.js'])
    }
    // A repository someone keeps in a folder of build output.
    await repository(join(old, 'dist', 'site'), [])
    await git(['worktree', 'add', '-q', '-b', 'second', join(old, '.branches', 'second')], old)
    await files(join(old, '.branches', 'second'), ['node_modules/a/index.js'])
    await symlink(join(fresh, 'node_modules'), join(dir, 'node_modules'))
    await aged(dir, daysAgo(20))
    // A commit, a checkout or an add writes the index.
    await utimes(join(fresh, '.git', 'index'), daysAgo(3), daysAgo(3))
    assert.deepEqual(await found(dir), ['old/.branches/second/node_modules', 'old/node_modules'])
  }))

test('a folder with a file written lately stays, and in none that git can read only node_modules goes', () =>
  inFolder(async dir => {
    await files(dir, ['tmp/probe/node_modules/a/index.js', 'tmp/probe/dist/app.js', 'tmp/used/node_modules/a/index.js'])
    // A copy something half deleted.
    const broken = join(dir, 'broken')
    await repository(broken, ['node_modules', 'dist'])
    await files(broken, ['node_modules/a/index.js', 'dist/app.js'])
    await rm(join(broken, '.git', 'HEAD'))
    await aged(dir, daysAgo(20))
    await writeFile(join(dir, 'tmp/used/node_modules/.cache'), 'now')
    assert.deepEqual(await found(dir), ['broken/node_modules', 'tmp/probe/node_modules'])
    assert.deepEqual(await found(join(dir, 'nowhere')), [])
  }))
