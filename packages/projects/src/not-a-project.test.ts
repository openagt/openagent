import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { memorySettings } from '@openagt/plugins/testing'
import { addFolder } from './add.js'
import { notAProject } from './not-a-project.js'

test('the home folder and the top of the disk cannot be a project, unless a repo is in them; adding refuses them too, so no `git init` runs on a whole home', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'not-a-project-')))
  try {
    assert.equal(await notAProject(dir, dir), 'Your home folder cannot be a project: pick a folder in it.')
    assert.equal(await notAProject('/', dir), existsSync('/.git') ? undefined : 'The top of the disk cannot be a project: pick a folder in it.')
    assert.equal(await notAProject(join(dir, 'x'), dir), undefined, 'a folder in it can')

    const was = process.env.HOME
    process.env.HOME = dir
    try {
      const settings = memorySettings()
      assert.deepEqual(await addFolder({ settings, lifecycle: { added: async () => {} } }, dir), { ok: false, error: 'Your home folder cannot be a project: pick a folder in it.' })
      // A home of dotfiles, a repo already, can be.
      await mkdir(join(dir, '.git'))
      assert.equal(await notAProject(dir, dir), undefined)
    } finally {
      process.env.HOME = was
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
