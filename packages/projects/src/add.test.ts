import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectId } from './project-id.js'
import { PROJECTS } from './record.js'
import type { ProjectRef } from '@openagt/plugins'
import { memorySettings } from '@openagt/plugins/testing'
import { addFolder, givenFolder } from './add.js'
import { addRepoFolder, listProject, MAX_REPO_FOLDERS, REPO_FOLDERS, removeRepoFolder, unlistProject } from './list.js'

// The list of projects, and a folder added to it: by Add project, and from the folder `openagent`
// was typed in. On real folders; the list in memory.

/** A new folder's first commit needs an author, and git reads the process's environment. */
for (const [key, value] of Object.entries({ GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' })) process.env[key] = value

async function folder(prefix: string): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), prefix)))
}

/** What the modules are told of the projects added, as `<id> <dir>`. */
function told(): { said: string[]; lifecycle: { added: (project: ProjectRef) => Promise<void> } } {
  const said: string[] = []
  return { said, lifecycle: { added: async project => void said.push(`${project.id} ${project.dir}`) } }
}

test('a folder is put on the list once, by its path; taken off by its id, and an id not there changes nothing', async () => {
  const settings = memorySettings()
  const first = await listProject(settings, '/repos/a/', '2026-11-01T00:00:00.000Z')
  assert.deepEqual(first, { record: { id: projectId('/repos/a'), path: '/repos/a', addedAt: '2026-11-01T00:00:00.000Z' }, added: true })
  assert.deepEqual(await listProject(settings, '/repos/a', '2026-11-02T00:00:00.000Z'), { record: first.record, added: false }, 'listed already: the record as it is')
  await Promise.all([listProject(settings, '/repos/b', 'b'), listProject(settings, '/repos/c', 'c')])
  assert.deepEqual((await settings.get(PROJECTS)).map(project => project.path), ['/repos/a', '/repos/b', '/repos/c'], 'two adds at once keep both')
  assert.equal(await unlistProject(settings, 'nope-1'), undefined)
  assert.deepEqual(await unlistProject(settings, first.record.id), first.record)
  assert.deepEqual((await settings.get(PROJECTS)).map(project => project.path), ['/repos/b', '/repos/c'])
})

test('the folders searched for repos: each once, by its absolute path, up to the cap; one taken off goes', async () => {
  const settings = memorySettings()
  await addRepoFolder(settings, '/work/clients/')
  await addRepoFolder(settings, '/work/clients')
  assert.deepEqual(await settings.get(REPO_FOLDERS), ['/work/clients'])
  await removeRepoFolder(settings, '/work/other')
  await removeRepoFolder(settings, '/work/clients')
  assert.deepEqual(await settings.get(REPO_FOLDERS), [])
  for (let i = 0; i < MAX_REPO_FOLDERS + 2; i++) await addRepoFolder(settings, `/f/${i}`)
  assert.equal((await settings.get(REPO_FOLDERS)).length, MAX_REPO_FOLDERS)
})

test('adding a folder makes it a project, an empty folder included, and tells the modules once, as it is put on the list', async () => {
  const dir = await folder('projects-add-')
  const settings = memorySettings()
  const { said, lifecycle } = told()
  try {
    assert.deepEqual(await addFolder({ settings, lifecycle }, dir), { ok: true, path: dir })
    assert.deepEqual(said, [`${projectId(dir)} ${dir}`], 'the modules on in it start their work there')

    assert.deepEqual(await addFolder({ settings, lifecycle }, dir), { ok: true, path: dir })
    assert.equal(said.length, 1, 'added again, it was on the list already: the modules are not told twice')
    assert.deepEqual((await settings.get(PROJECTS)).map(project => project.path), [dir])

    const gone = join(dir, 'nope')
    assert.deepEqual(await addFolder({ settings, lifecycle }, gone), { ok: false, error: `path does not exist or is not a directory: ${gone}` })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("the folder openagent was typed in: the repository it is in is added, once, by its top folder; inside a listed project it is that one; outside a repository, none", async () => {
  const dir = await folder('projects-given-')
  const other = await folder('projects-given-other-')
  const outside = await folder('projects-given-outside-')
  const settings = memorySettings()
  const { said, lifecycle } = told()
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir })
    await mkdir(join(dir, 'src'))
    const given = await givenFolder({ settings, lifecycle }, join(dir, 'src'))
    assert.equal(given?.added, true)
    assert.equal(given?.project.dir, dir)
    assert.equal(given?.project.id, projectId(dir))
    assert.deepEqual(await givenFolder({ settings, lifecycle }, join(dir, 'src')), { project: given!.project, added: false })

    execFileSync('git', ['init', '-q'], { cwd: other })
    assert.equal((await givenFolder({ settings, lifecycle }, other))?.added, true)

    assert.equal(await givenFolder({ settings, lifecycle }, outside), undefined)
    assert.deepEqual((await settings.get(PROJECTS)).map(project => project.path), [dir, other])
    assert.deepEqual(said, [dir, other].map(path => `${projectId(path)} ${path}`), 'the modules are told of each once, as it is added')
  } finally {
    for (const one of [dir, other, outside]) await rm(one, { recursive: true, force: true })
  }
})
