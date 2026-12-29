import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROJECTS } from '@openagt/plugins'
import { gitignorePath, openagentGitignore } from '@openagt/projects'
import { memorySettings } from '@openagt/plugins/testing'
import { fakeApp } from '@openagt/ui/testing'
import projectsModule from './module.js'

// The module's "No project yet", "Not activated", and the folder `openagent` was typed in.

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
    assert.deepEqual(await attention({ project }, app), [{ kind: 'note', scope: 'project', id: 'not-activated', words: 'Not activated' }])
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
