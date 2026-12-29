import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHooks, defineModule, PROJECTS } from '@openagt/hooks'
import { memorySettings, memoryStore } from '@openagt/hooks/testing'
import type { UiPlugin } from '@openagt/ui/plugin'
import { createApp, fakeApp } from '@openagt/ui/testing'
import { findBeside } from './beside.js'
import { copiesLine, repositoryHere } from './in-run.js'
import projectsModule from './module.js'
import { gitignorePath, openagentGitignore } from './openagent-gitignore.js'

// The package's part of a run, the module's "No project yet", and the folder `openagent` was typed in
// as the app hands it over.

test("a run's project must hold its repository: one listed and not cloned yet says so, and a folder with none says it holds none", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'projects-clone-')))
  const settings = memorySettings()
  try {
    const project = { id: 'shop-1', name: 'shop', dir }
    await assert.rejects(repositoryHere(project, settings), { message: `${dir} holds no repository.` })
    await settings.set(PROJECTS, [{ id: 'shop-1', path: dir, addedAt: '2026-11-01T00:00:00.000Z' }])
    await assert.rejects(repositoryHere(project, settings), { message: `shop is not cloned on this computer yet: start the run once its clone has landed in ${dir}.` })
    execFileSync('git', ['init', '-q'], { cwd: dir })
    await repositoryHere(project, settings)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a session of a project is handed the folders of the repos the project adds beside its own: a project's, a repo found here, else one cloned as the run's account", async () => {
  const settings = memorySettings()
  const project = { id: 'shop-1', name: 'shop', dir: '/work/shop' }
  const repos = ['github.com/me/lib', 'github.com/me/docs', 'github.com/vikejs/vike']
  await settings.set(PROJECTS, [
    { id: 'shop-1', path: '/work/shop', addedAt: '2026-11-27T00:00:00.000Z', repos },
    { id: 'lib-1', path: '/work/lib', addedAt: '2026-11-27T00:00:00.000Z' },
  ])
  const cloned: { address: string; env: Record<string, string> }[] = []
  const addresses: Record<string, string> = { '/work/shop': 'github.com/me/shop', '/work/lib': 'github.com/me/lib' }
  const beside = {
    addressOf: async (dir: string) => addresses[dir],
    // The project's own folder is found too, and is no repo beside it; a found repo that is a project's already is the project's.
    found: async () => [{ path: '/work/shop', url: 'https://github.com/me/shop.git' }, { path: '/elsewhere/lib', url: 'https://github.com/me/lib.git' }, { path: '/home/me/docs', url: 'git@github.com:Me/Docs.git' }, { path: '/home/me/notes' }],
    clone: async (address: string, access: { env: Record<string, string> }) => (cloned.push({ address, env: access.env }), { ok: true as const, path: `/home/me/projects/${address.split('/').pop()}`, cloned: true }),
  }
  assert.deepEqual(await findBeside(project, { settings, env: { GIT_CONFIG_COUNT: '0' } }, beside), ['/work/lib', '/home/me/docs', '/home/me/projects/vike'], "in the project's order")
  assert.deepEqual(cloned, [{ address: 'github.com/vikejs/vike', env: { GIT_CONFIG_COUNT: '0' } }])

  // A repo that cannot be cloned refuses the run, saying which; a project that adds none is handed nothing.
  const refused = { ...beside, clone: async () => ({ ok: false as const, error: 'no account can read it' }) }
  await assert.rejects(findBeside(project, { settings, env: {} }, refused), { message: 'github.com/vikejs/vike, a repo this project adds beside its own, could not be cloned to this computer: no account can read it' })
  assert.deepEqual(await findBeside({ id: 'lib-1', dir: '/work/lib' }, { settings, env: {} }, beside), [])
})

test('what the agent is told of the copies of its repos: where each is, on which branch, and where it came from', () => {
  const lib = { name: 'lib', from: '/repos/lib' }
  assert.equal(copiesLine({ folder: '/sessions/s1', branch: 'agent-s1', made: [lib] }), 'Context: this session has its own copy of a repo, on the branch agent-s1: /sessions/s1/lib (copied from /repos/lib). Read and change it there, not in the folder copied from.')
  assert.match(copiesLine({ folder: '/s', branch: 'agent-x', made: [lib, { name: 'web', from: '/repos/web' }] }), /copies of repos, on the branch agent-x: \/s\/lib \(copied from \/repos\/lib\), \/s\/web \(copied from \/repos\/web\)\. Read and change them there, not in the folders copied from\.$/)
})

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
  const app = createApp(createHooks([{ module: projectsModule }, { module: told }], { store: memoryStore() }))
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
