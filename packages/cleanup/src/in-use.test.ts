import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inUse } from './in-use.js'
import { inFolder } from './test-folders.js'

// Whether a process uses a folder, asked of a stand-in for `/proc`: the processes there are the test's.

test('a folder is in use when a process works in it, has a file of it open, runs a program of it, or was given a path in it', () =>
  inFolder(async dir => {
    const folder = join(dir, 'session-1')
    await mkdir(folder)
    const using = async (name: string, { cwd = '/', exe = '/usr/bin/node', args = ['node'], open = [] }: { cwd?: string; exe?: string; args?: string[]; open?: string[] }): Promise<boolean> => {
      const proc = join(dir, `proc-${name}`)
      // A number no process of the test's own has.
      const pid = join(proc, '4194999')
      await mkdir(join(pid, 'fd'), { recursive: true })
      await mkdir(join(proc, 'sys'))
      await symlink(cwd, join(pid, 'cwd'))
      await symlink(exe, join(pid, 'exe'))
      await writeFile(join(pid, 'cmdline'), `${args.join('\0')}\0`)
      for (const [fd, target] of open.entries()) await symlink(target, join(pid, 'fd', String(fd)))
      return inUse([folder], proc)
    }
    assert.equal(await using('none', { args: ['node', '/work/site'], open: ['/dev/null', 'socket:[1]'] }), false)
    assert.equal(await using('works', { cwd: `${folder}/shop` }), true)
    assert.equal(await using('deleted', { cwd: folder }), true)
    assert.equal(await using('runs', { exe: `${folder}/shop/node_modules/.bin/esbuild` }), true)
    assert.equal(await using('open', { open: ['/dev/null', `${folder}/server.log`] }), true)
    assert.equal(await using('given', { args: ['vite', `--root=${folder}/shop`] }), true)
    assert.equal(await using('given-last', { args: ['code', folder] }), true)
    // Another folder whose name begins the same.
    assert.equal(await using('other', { cwd: `${folder}0`, args: ['node', `${folder}0/x`, `${folder}-b`] }), false)
    assert.equal(await inUse([folder], join(dir, 'no-proc')), false, 'where there is no /proc, nothing is found')
  }))
