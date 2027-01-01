import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROJECTS } from '@openagt/plugins'
import { gitignorePath, openagentGitignore } from './openagent-gitignore.js'
import { memorySettings } from '@openagt/plugins/testing'
import { fakeSession } from '@openagt/sessions/testing'
import { fakeApp } from '@openagt/ui/testing'
import projectsModule from './module.js'

// The module's "No project yet", "Not set up: add its folder again", the folder `openagent` was typed in, and its part in a session.

test('"Add your first project" is asked about this computer while the list is empty, and not on a project\'s page', async () => {
  const app = fakeApp({ settings: memorySettings() })
  const attention = projectsModule.ui.attention!
  const [item, ...more] = await attention({}, app)
  assert.deepEqual(more, [])
  assert.equal(item?.id, 'no-project')
  assert.equal(item?.scope, 'computer')
  assert.deepEqual(item?.fix, { label: 'Add a project', action: 'add-project' })
  await app.settings.set(PROJECTS, [{ id: 'app-1', path: '/repos/app', addedAt: '2026-11-01T00:00:00.000Z' }])
  assert.deepEqual(await attention({}, app), [])
  await app.settings.set(PROJECTS, [])
  assert.ok(!(await attention({ project: { id: 'app-1', name: 'app', dir: '/repos/app' } }, app)).some(item => item.id === 'no-project'))
})

test("a listed project whose folder lacks the ignore file adding it writes is not activated, on its page; one that has it says nothing", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'projects-activated-')))
  try {
    const app = fakeApp({ settings: memorySettings() })
    const attention = projectsModule.ui.attention!
    const project = { id: 'app-1', name: 'app', dir }
    assert.deepEqual(await attention({ project }, app), [{ kind: 'note', scope: 'project', id: 'not-activated', words: 'Not set up: add its folder again' }])
    await mkdir(join(dir, '.openagent'), { recursive: true })
    assert.equal((await attention({ project }, app)).length, 1, 'the directory alone is not the mark')
    await writeFile(gitignorePath(dir), openagentGitignore())
    assert.deepEqual(await attention({ project }, app), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the repository `openagent` was typed in is put on the list, and the app told of it once', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'projects-typed-')))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const app = fakeApp({ settings: memorySettings() })
    const added: string[] = []
    const lifecycle = { added: async (project: { dir: string }) => void added.push(project.dir), refusal: async () => undefined, removed: async () => ({ removed: [], kept: [], failed: [] }) }
    const typed = async () => projectsModule.ui.folderGiven!(dir, lifecycle, app)
    assert.deepEqual([(await typed())?.added, (await typed())?.added], [true, false])
    assert.deepEqual((await app.settings.get(PROJECTS)).map(project => project.path), [dir])
    assert.deepEqual(added, [dir])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("before a session's folder is made: in a project, its repository must be here and the repos it adds are copied too; with no project, the ones on the list are offered", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'projects-session-')))
  try {
    const [shop, lib] = [join(dir, 'shop'), join(dir, 'lib')]
    await mkdir(shop)
    await mkdir(lib)
    const settings = memorySettings()
    await settings.set(PROJECTS, [
      { id: 'shop-1', path: shop, addedAt: '2026-11-01T00:00:00.000Z', repos: ['github.com/me/lib'] },
      { id: 'lib-1', path: lib, addedAt: '2026-11-01T00:00:00.000Z' },
    ])
    const project = { id: 'shop-1', name: 'shop', dir: shop }
    const { beforeFolder } = projectsModule.sessions
    await assert.rejects(async () => beforeFolder!(fakeSession({ project, settings })), /shop is not cloned on this computer yet/)
    for (const one of [shop, lib]) execFileSync('git', ['init', '-q'], { cwd: one })
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/me/lib.git'], { cwd: lib })

    const inProject = fakeSession({ project, settings })
    await beforeFolder!(inProject)
    assert.deepEqual([inProject.repos, inProject.projects], [[lib], []])
    const alone = fakeSession({ settings })
    await beforeFolder!(alone)
    assert.deepEqual([alone.repos, alone.projects], [[], [{ name: 'shop', dir: shop }, { name: 'lib', dir: lib }]])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
