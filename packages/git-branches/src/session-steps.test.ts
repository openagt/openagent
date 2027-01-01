import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawn, type ChildProcess } from 'node:child_process'
import { test } from 'node:test'
import { mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git'
import type { ProjectRef } from '@openagt/plugins'
import { memorySettings } from '@openagt/plugins/testing'
import { copiesLine, copyRepos, makeCheckout, projectsToAdd } from './session-steps.js'
import { makePlace, readBranch, reclaim } from './in-session/support.js'
import { dropLeftScratches, openScratch, worktreePath, SESSION_FOLDER_STAYS } from '@openagt/sessions/folder'
import { PROJECTS_ENV, projectsLine, SESSION_ENV } from './add.js'

// git-branches' part of a session, on a real repository: what one step answers, the next is given, as
// sessions does.

const git = nodeGitRunner()

async function project(): Promise<ProjectRef> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-module-')))
  await git(['init', '-q', '-b', 'main'], dir)
  await writeFile(join(dir, 'README.md'), 'hi\n')
  await git(['add', '-A'], dir)
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], dir)
  return { id: 'p', name: 'p', dir }
}

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

const settings = memorySettings()

test('a fresh session: a checkout on a branch of its own, the commit it was made at, the branch the agent renamed, and the checkout kept with what git ignores for its next message, though it committed nothing', async () => {
  const p = await project()
  try {
    const { workspace, facts } = await makeCheckout({ id: 'session1', project: p, settings }, git)
    assert.equal(workspace, worktreePath(p.dir, 'session1'))
    const main = (await git(['rev-parse', 'main'], p.dir)).trim()
    assert.deepEqual(facts, { branch: 'agent-session1', baseCommit: main })

    await git(['branch', '-m', 'agent-fix-it'], workspace)
    assert.equal(await readBranch(workspace, 'agent-session1', git), 'agent-fix-it')

    // What it installed and built: files git ignores, which would go with the checkout.
    await writeFile(join(p.dir, '.git', 'info', 'exclude'), 'node_modules/\n')
    await mkdir(join(workspace, 'node_modules'))
    await writeFile(join(workspace, 'node_modules', 'dep.js'), '')
    assert.deepEqual(await reclaim({ id: 'session1', project: p, workspace, baseCommit: main }, git), { reclaimed: false, reason: 'next-message' })
    assert.equal(await exists(join(worktreePath(p.dir, 'session1'), 'node_modules', 'dep.js')), true, 'the next message goes on with what it installed')
    assert.equal((await git(['branch', '--format=%(refname:short)', '--list', 'agent-fix-it'], p.dir)).trim(), 'agent-fix-it', 'its branch stays with it')
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test('a session given a branch works on it and writes down no start of its own; one that ends waiting keeps its checkout', async () => {
  const p = await project()
  try {
    await git(['branch', 'their-work'], p.dir)
    const { workspace, facts } = await makeCheckout({ id: 'session2', project: p, options: { branch: 'their-work' }, settings }, git)
    assert.deepEqual(facts, { branch: 'their-work' })
    assert.deepEqual(await reclaim({ id: 'session2', project: p, workspace, goesOn: 'waiting' }, git), { reclaimed: false, reason: 'waiting' })
    assert.equal(await exists(worktreePath(p.dir, 'session2')), true)
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test('a continued session goes on in the checkout it kept, from the facts its record kept; one whose branch is gone everywhere gets it made again', async () => {
  const p = await project()
  try {
    const { workspace } = await makeCheckout({ id: 'session3', project: p, settings }, git)
    const resume = { id: 'session3', project: p, resumed: { branch: 'agent-session3' }, settings }
    assert.deepEqual(await makeCheckout(resume, git), { workspace, facts: { branch: 'agent-session3' } }, 'the kept checkout, whose start its record has')

    await git(['worktree', 'remove', '--force', workspace], p.dir)
    await git(['branch', '-D', 'agent-session3'], p.dir)
    const main = (await git(['rev-parse', 'main'], p.dir)).trim()
    assert.deepEqual((await makeCheckout(resume, git)).facts, { branch: 'agent-session3', baseCommit: main, again: true })
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("a continued session whose checkout went, and whose folder something wrote in since, gets its checkout back: never that folder, where git acts on the project's own branch", async () => {
  const p = await project()
  try {
    const { workspace } = await makeCheckout({ id: 'session4', project: p, settings }, git)
    await git(['worktree', 'remove', '--force', workspace], p.dir)
    // A dev server left running writes its cache there again.
    await mkdir(join(workspace, 'node_modules', '.vite'), { recursive: true })
    await writeFile(join(workspace, 'node_modules', '.vite', 'deps.json'), '{}')
    const again = await makeCheckout({ id: 'session4', project: p, resumed: { branch: 'agent-session4' }, settings }, git)
    assert.equal(again.workspace, workspace)
    assert.equal((await git(['rev-parse', '--show-toplevel'], workspace)).trim(), workspace)
    assert.equal(await readBranch(workspace, 'agent-session4', git), 'agent-session4')
    // What was in its place is moved aside, not deleted.
    const [left] = (await readdir(join(workspace, '..'))).filter(name => name.startsWith('.left-'))
    assert.ok(await exists(join(workspace, '..', left!, 'node_modules', '.vite', 'deps.json')))
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test('a session with no project works in a folder of its own, which stays; a session whose checkout was never made has none to reclaim', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-sessions-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const workspace = join(home, 'openagent-sessions', 'session4')
    assert.deepEqual(await makePlace({ id: 'session4', settings }, git), { workspace }, 'a folder with no branch')
    assert.deepEqual(await reclaim({ id: 'session4', workspace }, git), { reclaimed: false, reason: SESSION_FOLDER_STAYS })
    assert.deepEqual(await reclaim({ id: 'session5' }, git), { reclaimed: false, reason: 'no checkout' })
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(home, { recursive: true, force: true })
  }
})

test("a session's commands get its session's scratch folder as their TMPDIR: an empty one goes at its end, one with a file stays with its checkout, and goes with it once nothing it left running uses it", async () => {
  const p = await project()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-scratch-')))
  let server: ChildProcess | undefined
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const folder = join(home, 'openagent-sessions', 'session6')
    const scratch = join(folder, 'tmp')
    const { workspace, facts } = await makeCheckout({ id: 'session6', project: p, settings }, git)
    assert.equal(await openScratch(join(home, 'openagent-sessions'), 'session6'), scratch, 'beside its checkout, in its session folder')
    assert.equal(await exists(scratch), true)
    const ended = { id: 'session6', project: p, workspace, baseCommit: facts?.baseCommit }
    assert.deepEqual(await reclaim(ended, git), { reclaimed: false, reason: 'next-message' })
    assert.equal(await exists(folder), false, 'an empty scratch folder goes, and the session folder it alone was in')

    // Its next leg has it again; a file in it stays while the checkout does.
    await openScratch(join(home, 'openagent-sessions'), 'session6')
    await writeFile(join(scratch, 'shot.png'), 'png')
    await reclaim(ended, git)
    assert.equal(await exists(join(scratch, 'shot.png')), true)

    // Its work merged: the checkout goes. A server it left running serves its scratch folder, which stays till the server stops.
    await writeFile(join(workspace, 'work.txt'), 'x\n')
    await git(['add', '-A'], workspace)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'work'], workspace)
    await git(['merge', '-q', '--ff-only', 'agent-session6'], p.dir)
    server = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: scratch, env: { ...process.env, AGENT_ID: 'session6' }, stdio: 'ignore' })
    await new Promise<void>((done, failed) => server!.once('spawn', done).once('error', failed))
    assert.equal((await reclaim(ended, git)).reclaimed, true)
    assert.equal(await exists(join(scratch, 'shot.png')), true, 'served still: kept')
    const stopped = new Promise(done => server!.once('exit', done))
    server.kill()
    await stopped
    await dropLeftScratches(join(home, 'openagent-sessions'))
    assert.equal(await exists(folder), false, 'the server stopped: the sweep takes it')
  } finally {
    server?.kill()
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(p.dir, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('a session in a project with repos: its checkout of the project, a copy of each repo in a session folder, and its facts name the copies made now', async () => {
  const p = await project()
  const other = await project()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-home-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    // The repo has an origin, as a repo on a git host has: its copy's work can be pushed.
    await git(['init', '-q', '--bare', join(home, 'other-origin.git')], home)
    await git(['remote', 'add', 'origin', join(home, 'other-origin.git')], other.dir)
    const repos = [{ name: 'other', from: other.dir }]
    const { workspace } = await makeCheckout({ id: 'session1', project: p, options: { repos }, settings }, git)
    assert.equal(workspace, worktreePath(p.dir, 'session1'), 'the session works in its checkout of the project')
    const made = await copyRepos('session1', { repos }, git)
    const folder = join(home, 'openagent-sessions', 'session1')
    assert.equal((await git(['branch', '--show-current'], join(folder, 'other'))).trim(), 'agent-session1', 'the copy is on a branch of its own')
    assert.equal((await git(['branch', '--show-current'], other.dir)).trim(), 'main', "the repo's own folder is left on its branch")
    assert.deepEqual(made, { copies: { folder, branch: 'agent-session1', made: repos } })

    // A resumed session has its copy already: nothing is made.
    assert.deepEqual((await copyRepos('session1', { repos }, git))?.copies?.made, [])

    // The session ends with work in its copy: the copy stays. One it never touched goes, and the empty folder with it.
    await writeFile(join(folder, 'other', 'work.txt'), 'x\n')
    await git(['add', '-A'], join(folder, 'other'))
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'work'], join(folder, 'other'))
    await reclaim({ id: 'session1', project: p, workspace }, git)
    assert.equal(await exists(join(folder, 'other')), true, 'a copy with a commit of its own stays')
    // Pushed, its work is still its own: the copy stays, where a resumed session goes on and the work bar reads it.
    await git(['push', '-q', 'origin', 'agent-session1'], join(folder, 'other'))
    await reclaim({ id: 'session1', project: p, workspace }, git)
    assert.equal(await exists(join(folder, 'other')), true, 'a copy whose commit was pushed stays')
    const untouched = { id: 'session2', project: p, workspace: (await makeCheckout({ id: 'session2', project: p, options: { repos }, settings }, git)).workspace }
    await copyRepos('session2', { repos }, git)
    const second = join(home, 'openagent-sessions', 'session2')
    await writeFile(join(second, 'other', 'scratch.txt'), 'x\n')
    await reclaim(untouched, git)
    assert.equal(await exists(join(second, 'other')), true, 'a copy with a file not committed stays')
    await rm(join(second, 'other', 'scratch.txt'))
    await reclaim(untouched, git)
    assert.deepEqual([await exists(join(second, 'other')), await exists(second)], [false, false], 'an untouched copy goes, and the session folder once it is empty')
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(p.dir, { recursive: true, force: true })
    await rm(other.dir, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test("the repos a project adds beside its own (projects' facts) are copied beside the ones picked, a repo picked already once", async () => {
  const p = await project()
  const picked = await project()
  const beside = await project()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-home-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const name = (dir: string) => dir.split('/').pop()!
    const repos = [{ name: name(picked.dir), from: picked.dir }]
    const made = await copyRepos('session1', { repos, beside: [beside.dir, picked.dir] }, git)
    const folder = join(home, 'openagent-sessions', 'session1')
    assert.deepEqual(made?.copies, { folder, branch: 'agent-session1', made: [...repos, { name: name(beside.dir), from: beside.dir }] })
    assert.deepEqual(made?.repos, [...repos, { name: name(beside.dir), from: beside.dir }], 'what the record keeps')
    assert.equal((await git(['branch', '--show-current'], join(folder, name(beside.dir)))).trim(), 'agent-session1')

    // With none picked, the project's alone.
    assert.deepEqual((await copyRepos('session2', { beside: [beside.dir] }, git))?.copies?.made, [{ name: name(beside.dir), from: beside.dir }])
    assert.equal(await copyRepos('session3', {}, git), undefined, 'none of either: nothing')
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    for (const dir of [p.dir, picked.dir, beside.dir, home]) await rm(dir, { recursive: true, force: true })
  }
})

test('the repos a session is given are checked before anything is made: a name that is no folder name, two alike, or a folder that is no repository top refuses it', async () => {
  const p = await project()
  const other = await project()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-home-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    await mkdir(join(other.dir, 'src'))
    const refused = async (repos: { name: string; from: string }[], reason: RegExp) => {
      await assert.rejects(makePlace({ id: 'session9', options: { repos }, settings }, git), reason)
      assert.equal(await exists(join(home, 'openagent-sessions', 'session9')), false, 'no folder was made')
    }
    await refused([{ name: '../escape', from: other.dir }], /not a name for a copy of a repo: \.\.\/escape/)
    await refused([{ name: 'a', from: other.dir }, { name: 'a', from: p.dir }], /not a name for a copy of a repo: a/)
    await refused([{ name: 'src', from: join(other.dir, 'src') }], /is not a git repository/)
    await refused([{ name: 'home', from: home }], /is not a git repository/)
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(p.dir, { recursive: true, force: true })
    await rm(other.dir, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test("a session handed the person's projects has them in its agent's environment, with its id, for its `add` command; one handed none has neither", async () => {
  const projectsGiven = [{ name: 'shop', dir: '/w/shop' }, { name: 'blog', dir: '/w/blog' }]
  const handed = projectsToAdd('session9', { inProject: false, projects: projectsGiven, resumed: false })
  assert.deepEqual(handed.env, { [PROJECTS_ENV]: JSON.stringify(projectsGiven), [SESSION_ENV]: 'session9' })
  assert.deepEqual(projectsToAdd('session10', { inProject: false, projects: [], resumed: false }), { env: {} })
})

test("a fresh session with no project is told the names of the projects it may bring in, the rule to ask when it cannot tell, how to add one, and that a repository that is none of them is cloned, not refused; a project it has a copy of is not offered; a resume and a session in a project are told nothing", async () => {
  const options = { projects: [{ name: 'shop', dir: '/w/shop' }, { name: 'blog', dir: '/w/blog' }], repos: [{ name: 'blog', from: '/w/blog' }] }
  assert.equal(projectsToAdd('session11', { inProject: false, ...options, resumed: false }).tell, projectsLine(['shop']))
  assert.equal(
    projectsLine(['shop', 'blog']),
    "Projects you can bring in: shop, blog. If the work needs one of them and you cannot tell which, ask the person, with the projects as the choices. To work on one, run `branches add \"<name>\"`: it copies the project into this session's folder and prints where. They are not the only repositories you may work on: one that is none of them, clone into this session's folder and work there.",
  )
  assert.equal(projectsToAdd('session11', { inProject: false, ...options, resumed: true }).tell, undefined)
  assert.equal(projectsToAdd('session12', { inProject: true, ...options, resumed: false }).tell, undefined)
})

test('what the agent is told of the copies of its repos: where each is, on which branch, and where it came from', () => {
  const lib = { name: 'lib', from: '/repos/lib' }
  assert.equal(copiesLine({ folder: '/sessions/s1', branch: 'agent-s1', made: [lib] }), 'Context: this session has its own copy of a repo, on the branch agent-s1: /sessions/s1/lib (copied from /repos/lib). Read and change it there, not in the folder copied from.')
  assert.match(copiesLine({ folder: '/s', branch: 'agent-x', made: [lib, { name: 'web', from: '/repos/web' }] }), /copies of repos, on the branch agent-x: \/s\/lib \(copied from \/repos\/lib\), \/s\/web \(copied from \/repos\/web\)\. Read and change them there, not in the folders copied from\.$/)
})
