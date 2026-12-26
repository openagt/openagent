import { strict as assert } from 'node:assert'
import { spawn, type ChildProcess } from 'node:child_process'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from './git.js'
import { PROJECTS, RunOrder, type AppContext, type GitBranchesFacts, type ProjectRef, type RunContext, type RunStep, type RunSummary } from '@openagt/hooks'
import { fakeApp, fakeRun } from '@openagt/hooks/testing'
import { gitBranchesModule } from './module.js'
import { dropLeftScratches, openScratch, SCRATCH_GOES } from './scratch.js'
import { addSessionRepos, SESSION_FOLDER_STAYS } from './session-folder.js'
import { addProject, PROJECTS_ENV, projectsLine, projectsOf, SESSION_ENV } from './add.js'
import { worktreePath } from './worktree.js'

// git-branches as a module: its steps, run alone on a real repository, each reading and writing
// the run's context as the pipeline hands it from one step to the next.

const git = nodeGitRunner()

async function project(): Promise<ProjectRef> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-module-')))
  await git(['init', '-q', '-b', 'main'], dir)
  await writeFile(join(dir, 'README.md'), 'hi\n')
  await git(['add', '-A'], dir)
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], dir)
  return { id: 'p', name: 'p', dir }
}

const steps = (): Record<'checkout' | 'projects' | 'branch' | 'reclaim', RunStep> => {
  const [checkout, projects, branch, reclaim] = gitBranchesModule({ git }).hooks['run.step'] ?? []
  return { checkout: checkout!, projects: projects!, branch: branch!, reclaim: reclaim! }
}

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)

/** The run's git-branches facts as they are now: read through a call, so an assert on them earlier narrows nothing. */
const factsOf = (ctx: RunContext): GitBranchesFacts | undefined => ctx.facts['git-branches']

test('its steps stand where a checkout is made, its branch read back, and the checkout reclaimed', () => {
  assert.deepEqual(
    (gitBranchesModule().hooks['run.step'] ?? []).map(step => [step.order, step.name]),
    [
      [RunOrder.WORKSPACE, 'make the checkout'],
      [RunOrder.CONTEXT, 'tell the agent its projects'],
      [RunOrder.RECORD - 20, 'read the branch back'],
      [RunOrder.CLEANUP, 'reclaim the checkout'],
    ],
  )
})

test('a fresh run: a checkout on a branch of its own, the commit it was made at, the branch the agent renamed, and the checkout kept with what git ignores for its next message, though it committed nothing', async () => {
  const p = await project()
  try {
    const { checkout, branch, reclaim } = steps()
    const ctx: RunContext = fakeRun({ id: 'run1', project: p })
    await checkout.run(ctx)
    assert.equal(ctx.workspace, worktreePath(p.dir, 'run1'))
    const main = (await git(['rev-parse', 'main'], p.dir)).trim()
    assert.deepEqual(ctx.facts['git-branches'], { branch: 'agent-run1', baseCommit: main })

    await git(['branch', '-m', 'agent-fix-it'], ctx.workspace!)
    await branch.run(ctx)
    assert.equal(factsOf(ctx)?.branch, 'agent-fix-it')

    // What it installed and built: files git ignores, which would go with the checkout.
    await writeFile(join(p.dir, '.git', 'info', 'exclude'), 'node_modules/\n')
    await mkdir(join(ctx.workspace!, 'node_modules'))
    await writeFile(join(ctx.workspace!, 'node_modules', 'dep.js'), '')
    ctx.outcome = { status: 'done' }
    await reclaim.run(ctx)
    assert.deepEqual(factsOf(ctx)?.reclaimed, { reclaimed: false, reason: 'next-message' })
    assert.equal(await exists(join(worktreePath(p.dir, 'run1'), 'node_modules', 'dep.js')), true, 'the next message goes on with what it installed')
    assert.equal((await git(['branch', '--format=%(refname:short)', '--list', 'agent-fix-it'], p.dir)).trim(), 'agent-fix-it', 'its branch stays with it')
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test('a run given a branch works on it and writes down no start of its own; one that ends waiting keeps its checkout', async () => {
  const p = await project()
  try {
    await git(['branch', 'their-work'], p.dir)
    const { checkout, reclaim } = steps()
    const ctx = fakeRun({ id: 'run2', project: p, options: { 'git-branches': { branch: 'their-work' } } })
    await checkout.run(ctx)
    assert.deepEqual(ctx.facts['git-branches'], { branch: 'their-work' })
    ctx.outcome = { status: 'waiting', question: 'Ship it?' }
    await reclaim.run(ctx)
    assert.deepEqual(factsOf(ctx)?.reclaimed, { reclaimed: false, reason: 'waiting' })
    assert.equal(await exists(worktreePath(p.dir, 'run2')), true)
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test('a continued run goes on in the checkout it kept, from the facts its record kept; one whose branch is gone everywhere gets it made again', async () => {
  const p = await project()
  try {
    const { checkout } = steps()
    const first = fakeRun({ id: 'run3', project: p })
    await checkout.run(first)
    const kept = first.facts['git-branches']!

    const again = fakeRun({ id: 'run3', project: p, resume: { text: 'more' }, facts: { 'git-branches': { ...kept } } })
    await checkout.run(again)
    assert.equal(again.workspace, first.workspace)
    assert.deepEqual(again.facts['git-branches'], kept, 'the kept checkout, as the record has it')

    await git(['worktree', 'remove', '--force', first.workspace!], p.dir)
    await git(['branch', '-D', 'agent-run3'], p.dir)
    const remade = fakeRun({ id: 'run3', project: p, resume: { text: 'more' }, facts: { 'git-branches': { branch: 'agent-run3', baseCommit: 'f'.repeat(40) } } })
    await checkout.run(remade)
    assert.deepEqual(remade.facts['git-branches'], { branch: 'agent-run3', baseCommit: (await git(['rev-parse', 'main'], p.dir)).trim(), again: true })
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test('a run with no project works in a folder of its own, which stays; a run whose checkout was never made has none to reclaim', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-sessions-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const { checkout, branch, reclaim } = steps()
    const ctx = fakeRun({ id: 'run4' })
    await checkout.run(ctx)
    assert.equal(ctx.workspace, join(home, 'openagent-sessions', 'run4'))
    assert.equal(ctx.env['TMPDIR'], join(home, 'openagent-sessions', 'run4', 'tmp'), 'its scratch folder is in its folder')
    await branch.run(ctx)
    assert.equal(ctx.facts['git-branches'], undefined, 'a folder with no branch')
    ctx.outcome = { status: 'done' }
    await reclaim.run(ctx)
    assert.deepEqual(factsOf(ctx)?.reclaimed, { reclaimed: false, reason: SESSION_FOLDER_STAYS })

    const failed = fakeRun({ id: 'run5', outcome: { status: 'failed', error: 'make the checkout: no' } })
    await reclaim.run(failed)
    assert.deepEqual(factsOf(failed)?.reclaimed, { reclaimed: false, reason: 'no checkout' })
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(home, { recursive: true, force: true })
  }
})

test("a run's commands get its session's scratch folder as their TMPDIR: an empty one goes at its end, one with a file stays with its checkout, and goes with it once nothing it left running uses it", async () => {
  const p = await project()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-scratch-')))
  let server: ChildProcess | undefined
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const { checkout, reclaim } = steps()
    const folder = join(home, 'openagent-sessions', 'run6')
    const scratch = join(folder, 'tmp')
    const ctx: RunContext = fakeRun({ id: 'run6', project: p })
    await checkout.run(ctx)
    assert.equal(ctx.env['TMPDIR'], scratch, 'beside its checkout, in its session folder')
    assert.equal(await exists(scratch), true)
    ctx.outcome = { status: 'done' }
    await reclaim.run(ctx)
    assert.deepEqual(factsOf(ctx)?.reclaimed, { reclaimed: false, reason: 'next-message' })
    assert.equal(await exists(folder), false, 'an empty scratch folder goes, and the session folder it alone was in')

    // Its next leg has it again; a file in it stays while the checkout does.
    const again: RunContext = fakeRun({ id: 'run6', project: p, resume: { text: 'more' }, facts: ctx.facts })
    await checkout.run(again)
    await writeFile(join(scratch, 'shot.png'), 'png')
    again.outcome = { status: 'done' }
    await reclaim.run(again)
    assert.equal(await exists(join(scratch, 'shot.png')), true)

    // Its work merged: the checkout goes. A server it left running serves its scratch folder, which stays till the server stops.
    await writeFile(join(again.workspace!, 'work.txt'), 'x\n')
    await git(['add', '-A'], again.workspace!)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'work'], again.workspace!)
    await git(['merge', '-q', '--ff-only', 'agent-run6'], p.dir)
    server = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { cwd: scratch, env: { ...process.env, AGENT_ID: 'run6' }, stdio: 'ignore' })
    await new Promise<void>((done, failed) => server!.once('spawn', done).once('error', failed))
    await reclaim.run(again)
    assert.equal(factsOf(again)?.reclaimed?.reclaimed, true)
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

test('a run in a project with repos: its checkout of the project, a copy of each repo in a session folder, and its facts name the copies made now', async () => {
  const p = await project()
  const other = await project()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-home-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    // The repo has an origin, as a repo on a git host has: its copy's work can be pushed.
    await git(['init', '-q', '--bare', join(home, 'other-origin.git')], home)
    await git(['remote', 'add', 'origin', join(home, 'other-origin.git')], other.dir)
    const { checkout, reclaim } = steps()
    const repos = [{ name: 'other', from: other.dir }]
    const ctx: RunContext = fakeRun({ id: 'run1', project: p, options: { 'git-branches': { repos } } })
    await checkout.run(ctx)
    assert.equal(ctx.workspace, worktreePath(p.dir, 'run1'), 'the run works in its checkout of the project')
    const folder = join(home, 'openagent-sessions', 'run1')
    assert.equal((await git(['branch', '--show-current'], join(folder, 'other'))).trim(), 'agent-run1', 'the copy is on a branch of its own')
    assert.equal((await git(['branch', '--show-current'], other.dir)).trim(), 'main', "the repo's own folder is left on its branch")
    assert.deepEqual(ctx.facts['git-branches']?.copies, { folder, branch: 'agent-run1', made: repos })

    // A resumed run has its copy already: nothing is made.
    const resumed: RunContext = fakeRun({ id: 'run1', project: p, options: { 'git-branches': { repos } }, resume: { text: 'go on' }, facts: ctx.facts })
    await checkout.run(resumed)
    assert.deepEqual(resumed.facts['git-branches']?.copies?.made, [])

    // The run ends with work in its copy: the copy stays. One it never touched goes, and the empty folder with it.
    await writeFile(join(folder, 'other', 'work.txt'), 'x\n')
    await git(['add', '-A'], join(folder, 'other'))
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'work'], join(folder, 'other'))
    resumed.outcome = { status: 'done' }
    await reclaim.run(resumed)
    assert.equal(await exists(join(folder, 'other')), true, 'a copy with a commit of its own stays')
    // Pushed, its work is still its own: the copy stays, where a resumed run goes on and the work bar reads it.
    await git(['push', '-q', 'origin', 'agent-run1'], join(folder, 'other'))
    await reclaim.run(resumed)
    assert.equal(await exists(join(folder, 'other')), true, 'a copy whose commit was pushed stays')
    const untouched: RunContext = fakeRun({ id: 'run2', project: p, options: { 'git-branches': { repos } } })
    await checkout.run(untouched)
    const second = join(home, 'openagent-sessions', 'run2')
    await writeFile(join(second, 'other', 'scratch.txt'), 'x\n')
    untouched.outcome = { status: 'done' }
    await reclaim.run(untouched)
    assert.equal(await exists(join(second, 'other')), true, 'a copy with a file not committed stays')
    await rm(join(second, 'other', 'scratch.txt'))
    await reclaim.run(untouched)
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
    const { checkout } = steps()
    const name = (dir: string) => dir.split('/').pop()!
    const repos = [{ name: name(picked.dir), from: picked.dir }]
    const ctx: RunContext = fakeRun({ id: 'run1', project: p, options: { 'git-branches': { repos } }, facts: { projects: { beside: [beside.dir, picked.dir] } } })
    await checkout.run(ctx)
    const folder = join(home, 'openagent-sessions', 'run1')
    assert.deepEqual(ctx.facts['git-branches']?.copies, { folder, branch: 'agent-run1', made: [...repos, { name: name(beside.dir), from: beside.dir }] })
    assert.deepEqual(ctx.facts['git-branches']?.repos, [...repos, { name: name(beside.dir), from: beside.dir }], 'what the record keeps')
    assert.equal((await git(['branch', '--show-current'], join(folder, name(beside.dir)))).trim(), 'agent-run1')

    // With none picked, the project's alone.
    const alone: RunContext = fakeRun({ id: 'run2', project: p, facts: { projects: { beside: [beside.dir] } } })
    await checkout.run(alone)
    assert.deepEqual(alone.facts['git-branches']?.copies?.made, [{ name: name(beside.dir), from: beside.dir }])
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    for (const dir of [p.dir, picked.dir, beside.dir, home]) await rm(dir, { recursive: true, force: true })
  }
})

test('the repos a run is given are checked before anything is made: a name that is no folder name, two alike, or a folder that is no repository top refuses it', async () => {
  const p = await project()
  const other = await project()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-home-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    await mkdir(join(other.dir, 'src'))
    const { checkout } = steps()
    const refused = async (repos: { name: string; from: string }[], reason: RegExp) => {
      const ctx = fakeRun({ id: 'run9', options: { 'git-branches': { repos } } })
      await assert.rejects(async () => checkout.run(ctx), reason)
      assert.equal(ctx.workspace, undefined, 'no folder was made')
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

test("a finished run's work left on this machine is what waits on the person: its commits never pushed, as its project's runs say it", async () => {
  const p = await project()
  const origin = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-origin-')))
  try {
    await git(['init', '-q', '--bare', origin], origin)
    await git(['remote', 'add', 'origin', origin], p.dir)
    await git(['push', '-q', 'origin', 'main'], p.dir)
    await git(['fetch', '-q', 'origin'], p.dir)
    await git(['remote', 'set-head', 'origin', 'main'], p.dir)
    await git(['checkout', '-q', '-b', 'agent-run1'], p.dir)
    await writeFile(join(p.dir, 'cart.txt'), 'cart\n')
    await git(['add', '-A'], p.dir)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'cart'], p.dir)
    await git(['checkout', '-q', 'main'], p.dir)
    const done: RunSummary = { id: 'run1', host: 'here', status: 'done', startedAt: '2026-07-16T00:00:00Z', endedAt: '2026-07-16T01:00:00Z', prompt: 'add the cart', branch: 'agent-run1' }
    const attention = gitBranchesModule({ git }).hooks['app.attention']!
    const items = await attention({ project: p }, fakeApp({ runs: async project => (project?.id === p.id ? [done] : []) }))
    assert.deepEqual(
      items.filter(item => item.kind === 'waiting').map(item => [item.id, item.words, item.detail, item.run]),
      [['unpushed:run1', 'Needs push', '1 commit', 'run1']],
    )
  } finally {
    await rm(p.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})

test("a session with no project whose copy of a project holds a commit never pushed waits on the person, as a project's run does", async () => {
  const p = await project()
  const origin = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-origin-')))
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-sessions-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    await git(['init', '-q', '--bare', origin], origin)
    await git(['remote', 'add', 'origin', origin], p.dir)
    await git(['push', '-q', 'origin', 'main'], p.dir)
    // The agent's `add`, mid-session: a copy of the project in the session's folder, on the session's branch.
    const added = await addSessionRepos(join(home, 'openagent-sessions'), 'run7', [], [p.dir], git)
    const copy = join(added.path, added.made[0]!.name)
    await writeFile(join(copy, 'date.txt'), 'December\n')
    await git(['add', '-A'], copy)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'date'], copy)
    const done: RunSummary = { id: 'run7', host: 'here', status: 'done', startedAt: '2026-12-02T20:31:36Z', endedAt: '2026-12-02T20:33:00Z', prompt: 'add the date', options: { 'git-branches': { repos: added.repos } } }
    const attention = gitBranchesModule({ git }).hooks['app.attention']!
    const items = await attention({}, fakeApp({ runs: async project => (project === undefined ? [done] : []) }))
    assert.deepEqual(
      items.filter(item => item.kind === 'waiting').map(item => [item.id, item.words, item.detail, item.run]),
      [['unpushed:run7', 'Needs push', '1 commit', 'run7']],
    )
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(p.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test("a session handed the person's projects has them in its agent's environment, with its id, for its `add` command; one handed none has neither", async () => {
  const { projects } = steps()
  const projectsGiven = [{ name: 'shop', dir: '/w/shop' }, { name: 'blog', dir: '/w/blog' }]
  const handed: RunContext = fakeRun({ id: 'run9', options: { 'git-branches': { projects: projectsGiven } } })
  await projects.run(handed)
  assert.deepEqual(handed.env, { [PROJECTS_ENV]: JSON.stringify(projectsGiven), [SESSION_ENV]: 'run9' })
  const none: RunContext = fakeRun({ id: 'run10' })
  await projects.run(none)
  assert.deepEqual([none.env, none.context], [{}, []])
})

test("a fresh session with no project is told the names of the projects it may bring in, the rule to ask when it cannot tell, how to add one, and that a repository that is none of them is cloned, not refused; a project it has a copy of is not offered; a resume and a run in a project are told nothing", async () => {
  const { projects } = steps()
  const given = { 'git-branches': { projects: [{ name: 'shop', dir: '/w/shop' }, { name: 'blog', dir: '/w/blog' }], repos: [{ name: 'blog', from: '/w/blog' }] } }
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-folder-')))
  const fresh: RunContext = fakeRun({ id: 'run11', options: given, workspace: folder })
  await projects.run(fresh)
  assert.deepEqual(fresh.context, [{ text: projectsLine(['shop']) }])
  // Nothing is linked in its folder: its agent has the `branches` command on its PATH (the skills module's step).
  assert.equal(await exists(join(folder, 'node_modules')), false)
  await rm(folder, { recursive: true, force: true })
  assert.equal(
    projectsLine(['shop', 'blog']),
    "Projects you can bring in: shop, blog. If the work needs one of them and you cannot tell which, ask the person, with the projects as the choices. To work on one, run `branches add \"<name>\"`: it copies the project into this session's folder and prints where. They are not the only repositories you may work on: one that is none of them, clone into this session's folder and work there.",
  )
  const resumed: RunContext = fakeRun({ id: 'run11', options: given, resume: { text: 'go on' } })
  await projects.run(resumed)
  assert.deepEqual(resumed.context, [])
  const inProject: RunContext = fakeRun({ id: 'run12', project: { id: 'p', name: 'p', dir: '/w/p' }, options: given })
  await projects.run(inProject)
  assert.deepEqual(inProject.context, [])
})

test('with "Any projects", two projects of one name are offered as the dashboard names them, by their owner, each name leading to its own folder; the bare name leads to neither (#3080)', async () => {
  const { projects } = steps()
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
    const ctx = fakeRun({ id: 'run13' })
    await ctx.settings.set(PROJECTS, [...listed, { id: 'shop', path: join(dir, 'shop'), addedAt: '2026-01-01T00:00:00.000Z', label: 'The shop' }, { id: 'gone', path: join(dir, 'gone'), addedAt: '2026-01-01T00:00:00.000Z' }])
    await projects.run(ctx)
    assert.deepEqual(ctx.context, [{ text: projectsLine(['brillout/skills', 'openagt/skills', 'The shop']) }])

    const handed = projectsOf(ctx.env)
    assert.deepEqual(await addProject(join(dir, 'home'), 'run13', handed, 'skills'), { ok: false, reason: 'unknown-project', project: 'skills', projects: ['brillout/skills', 'openagt/skills', 'The shop'] })
    assert.equal(handed.find(project => project.name === 'openagt/skills')?.dir, join(dir, 'openagt-skills'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('while the app runs, a scratch folder left in use by a session whose checkout went goes once nothing uses it', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-sweep-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = base
  const app = new AbortController()
  try {
    const home = join(base, 'openagent-sessions')
    await writeFile(join(await openScratch(home, 'left'), 'shot.png'), 'png')
    await writeFile(join(home, 'left', SCRATCH_GOES), '')
    await writeFile(join(await openScratch(home, 'kept'), 'shot.png'), 'png')
    await gitBranchesModule().hooks['app.lifecycle']!.started!({ signal: app.signal } as AppContext)
    for (let i = 0; i < 100 && (await exists(join(home, 'left'))); i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(await exists(join(home, 'left')), false)
    assert.equal(await exists(join(home, 'kept', 'tmp', 'shot.png')), true, "a session's own stays")
  } finally {
    app.abort()
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(base, { recursive: true, force: true })
  }
})
