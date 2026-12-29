import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addProject, projectsLine, projectsOf, projectsToAdd } from '@openagt/git-branches'
import { nodeGitRunner } from '@openagt/git'
import { PROJECTS } from '@openagt/plugins'
import { memorySettings } from '@openagt/plugins/testing'
import { findBeside } from './beside.js'
import { copiesLine, listedProjects, repositoryHere } from './in-run.js'

// The package's part of a run, which sessions calls.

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

test('with "Any projects", two projects of one name are offered as the dashboard names them, by their owner, each name leading to its own folder; the bare name leads to neither (#3080)', async () => {
  const git = nodeGitRunner()
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-same-name-')))
  try {
    const listed = []
    for (const [folder, owner] of [['skills', 'brillout'], ['openagt-skills', 'openagt']] as const) {
      const path = join(dir, folder)
      await mkdir(path)
      for (const args of [['init', '-q', '-b', 'main'], ['config', 'user.name', 'Test'], ['config', 'user.email', 'test@example.com'], ['commit', '-q', '--allow-empty', '-m', owner]]) await git(args, path)
      // Read by its address alone: nothing is fetched from there.
      await git(['remote', 'add', 'origin', `https://github.com/${owner}/skills.git`], path)
      listed.push({ id: folder, path, addedAt: '2026-01-01T00:00:00.000Z' })
    }
    // One the person named, and one whose folder is gone, which is not offered.
    await mkdir(join(dir, 'shop'))
    const settings = memorySettings()
    await settings.set(PROJECTS, [...listed, { id: 'shop', path: join(dir, 'shop'), addedAt: '2026-01-01T00:00:00.000Z', label: 'The shop' }, { id: 'gone', path: join(dir, 'gone'), addedAt: '2026-01-01T00:00:00.000Z' }])
    const { env, tell } = projectsToAdd('run13', { inProject: false, projects: await listedProjects(settings), resumed: false })
    assert.equal(tell, projectsLine(['brillout/skills', 'openagt/skills', 'The shop']))

    const handed = projectsOf(env)
    assert.deepEqual(await addProject(join(dir, 'home'), 'run13', handed, 'skills'), { ok: false, reason: 'unknown-project', project: 'skills', projects: ['brillout/skills', 'openagt/skills', 'The shop'] })
    assert.equal(handed.find(project => project.name === 'openagt/skills')?.dir, join(dir, 'openagt-skills'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
