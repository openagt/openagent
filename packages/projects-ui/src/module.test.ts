import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPlugins, defineModule } from '@openagt/plugins'
import { PROJECTS, gitignorePath, openagentGitignore } from '@openagt/projects'
import { memorySettings } from '@openagt/plugins/testing'
import { memoryStore } from '@openagt/local-data/testing'
import type { UiPlugin } from '@openagt/ui/plugin'
import { createApp, fakeApp } from '@openagt/ui/testing'
import projectsModule from './module.js'

// The module's "No project yet", and the folder `openagent` was typed in
// as the app hands it over.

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

test('the folder openagent was typed in is the module\'s to make a project, and the app tells the other modules of one it added', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'projects-typed-in-')))
  const added: string[] = []
  const told = defineModule<UiPlugin>({ name: 'told', ui: { lifecycle: { projectAdded: project => void added.push(project.dir) } } })
  const app = createApp(createPlugins([{ module: projectsModule }, { module: told }], { store: memoryStore() }))
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first'], { cwd: dir })
    const given = await app.folderGiven(dir)
    assert.equal(given?.added, true)
    assert.deepEqual(added, [dir])
    assert.equal((await app.folderGiven(dir))?.added, false)
    assert.deepEqual(added, [dir], 'told once')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
