import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { existsSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { memorySettings } from '@openagt/hooks/testing'
import { addFolder } from './add.js'
import { browseFolder, expandHome, notAProject } from './browse-folder.js'

// The folders of a folder, as the dashboard's folder browser lists them (#2818): on real folders.

async function home(): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), 'browse-home-')))
}

test('a folder lists its folders and links to folders, sorted as a person reads them, each saying whether a repo is in it; files and broken links are left out', async () => {
  const dir = await home()
  try {
    for (const name of ['shop', 'app10', 'app9', '.config', 'Beta']) await mkdir(join(dir, name))
    await mkdir(join(dir, 'shop', '.git'))
    await writeFile(join(dir, 'app9', '.git'), 'gitdir: ../elsewhere\n')
    await writeFile(join(dir, 'notes.txt'), 'not a folder')
    await symlink(join(dir, 'shop'), join(dir, 'linked'))
    await symlink(join(dir, 'gone'), join(dir, 'broken'))
    const browsed = await browseFolder('~', dir)
    assert.ok(browsed.ok)
    assert.equal(browsed.path, dir)
    assert.equal(browsed.home, dir)
    assert.equal(browsed.separator, sep)
    assert.deepEqual(
      browsed.folders.map(one => [one.name, one.repo]),
      [
        ['.config', false],
        ['app9', true],
        ['app10', false],
        ['Beta', false],
        ['linked', true],
        ['shop', true],
      ],
      'numbers by their value, case aside; a worktree\'s .git file is a repo too; the hidden ones are the page\'s to show',
    )
    assert.equal(browsed.folders.find(one => one.name === 'shop')?.path, join(dir, 'shop'))
    assert.equal(browsed.parent, dirname(dir))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('`~` and `~/…` are the home folder, empty is too; the top of the disk has no folder above it', async () => {
  assert.equal(expandHome('', '/home/me'), '/home/me')
  assert.equal(expandHome('~', '/home/me'), '/home/me')
  assert.equal(expandHome('~/code/', '/home/me'), join('/home/me', 'code'))
  assert.equal(expandHome('/srv/x/', '/home/me'), join('/srv', 'x'))
  const top = await browseFolder('/', '/home/me')
  assert.ok(top.ok)
  assert.equal(top.parent, undefined)
})

test('what cannot be listed is said in words: a folder not there, a file, a folder not open to OpenAgent', async () => {
  const dir = await home()
  try {
    await writeFile(join(dir, 'file'), '')
    assert.deepEqual(await browseFolder(join(dir, 'nope'), dir), { ok: false, error: `There is no folder at ${join(dir, 'nope')}.` })
    assert.deepEqual(await browseFolder(join(dir, 'file'), dir), { ok: false, error: `${join(dir, 'file')} is a file, not a folder.` })
    if (process.getuid?.() !== 0) {
      await mkdir(join(dir, 'closed'))
      await chmod(join(dir, 'closed'), 0o000)
      assert.deepEqual(await browseFolder(join(dir, 'closed'), dir), { ok: false, error: `${join(dir, 'closed')} cannot be read: it is not open to OpenAgent.` })
      await chmod(join(dir, 'closed'), 0o700)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the home folder and the top of the disk cannot be a project, unless a repo is in them; adding refuses them too, so no `git init` runs on a whole home', async () => {
  const dir = await home()
  try {
    assert.equal(await notAProject(dir, dir), 'Your home folder cannot be a project: pick a folder in it.')
    assert.equal(await notAProject('/', dir), existsSync('/.git') ? undefined : 'The top of the disk cannot be a project: pick a folder in it.')
    assert.equal(await notAProject(join(dir, 'x'), dir), undefined, 'a folder in it can')
    const listed = await browseFolder('~', dir)
    assert.ok(listed.ok)
    assert.equal(listed.refused, 'Your home folder cannot be a project: pick a folder in it.')

    const was = process.env.HOME
    process.env.HOME = dir
    try {
      const settings = memorySettings()
      assert.deepEqual(await addFolder({ settings, lifecycle: { added: async () => {} } }, dir), { ok: false, error: 'Your home folder cannot be a project: pick a folder in it.' })
      // A home of dotfiles, a repo already, can be.
      await mkdir(join(dir, '.git'))
      assert.equal(await notAProject(dir, dir), undefined)
      const again = await browseFolder('~', dir)
      assert.ok(again.ok)
      assert.equal(again.refused, undefined)
      assert.equal(again.repo, true)
    } finally {
      process.env.HOME = was
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
