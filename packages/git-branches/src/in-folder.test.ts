import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { START_FROM, type AppContext, type ProjectRef, type RunContext, type RunFound } from '@openagt/hooks'
import { fakeRun, rpcHost } from '@openagt/hooks/testing'
import { nodeGitRunner } from './git.js'
import { runCli } from './index.js'
import { dropInFolder, isInFolder, leaveFolder, openInFolder, workingInFolder } from './in-folder.js'
import { gitBranchesModule, IN_FOLDER_LINE } from './module.js'
import { checkout, COMMIT_IN_FOLDER_ASK, commit, discard, handoff, removeCheckout, worktree } from './server.js'
import { linkSkillsInFolder } from './skill-links.js'
import { worktreePath } from './worktree.js'

// A run that works in the project's own folder (#2963), on real repositories. Whatever is done to
// the run, the folder keeps what it holds: the person's changes, committed nowhere, are in it.

const git = nodeGitRunner()
const ID = '2026-12-20T10-00-00-000Z'
const IN_FOLDER = { 'git-branches': { worksIn: 'folder' as const } }

/** A project a person is in the middle of: on a branch of theirs, a file changed, one new, one staged, one git ignores. */
async function busyProject(): Promise<ProjectRef> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'in-folder-')))
  await git(['init', '-q', '-b', 'main'], dir)
  await git(['config', 'user.email', 't@t'], dir)
  await git(['config', 'user.name', 't'], dir)
  await writeFile(join(dir, 'README.md'), 'hi\n')
  await writeFile(join(dir, '.gitignore'), 'secret.env\n')
  await git(['add', '-A'], dir)
  await git(['commit', '-q', '-m', 'init'], dir)
  await git(['switch', '-q', '-c', 'my/work'], dir)
  await writeFile(join(dir, 'README.md'), 'hi, changed\n')
  await writeFile(join(dir, 'draft.md'), 'draft\n')
  await writeFile(join(dir, 'staged.md'), 'staged\n')
  await git(['add', 'staged.md'], dir)
  await writeFile(join(dir, 'secret.env'), 'KEY=1\n')
  return { id: 'p', name: 'p', dir }
}

/** All that must stay as it is: the branch out, the commits, the uncommitted files with their text, the ignored one, the branches there are. */
async function stateOf(dir: string): Promise<unknown> {
  return {
    status: await git(['status', '--porcelain', '--branch'], dir),
    head: await git(['rev-parse', 'HEAD'], dir),
    branches: await git(['branch', '--format=%(refname) %(objectname)'], dir),
    files: await Promise.all(['README.md', 'draft.md', 'staged.md', 'secret.env'].map(file => readFile(join(dir, file), 'utf8'))),
  }
}

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false)
const moduleSteps = () => {
  const [checkoutStep, , branch, reclaim] = gitBranchesModule({ git }).hooks['run.step']!
  return { checkoutStep: checkoutStep!, branch: branch!, reclaim: reclaim! }
}

test("a run told to works in the project's folder, on the branch it has out, with a folder of its own beside; its facts name no branch, and its end leaves the project as it was", async () => {
  const p = await busyProject()
  try {
    const before = await stateOf(p.dir)
    const { checkoutStep, branch, reclaim } = moduleSteps()
    const ctx: RunContext = fakeRun({ id: ID, project: p, options: IN_FOLDER })
    // A branch picked for the project's sessions on branches is not this one's.
    await ctx.settings.set(START_FROM, { p: { kind: 'branch', branch: 'main' } })
    await checkoutStep.run(ctx)
    assert.equal(ctx.workspace, p.dir)
    assert.deepEqual(ctx.context.map(told => told.text), [IN_FOLDER_LINE])
    assert.equal(await isInFolder(p.dir, ID), true)
    assert.deepEqual(await workingInFolder(p.dir), [ID])
    assert.deepEqual(await workingInFolder(p.dir, ID), [], 'but itself')
    await branch.run(ctx)
    assert.deepEqual([ctx.facts['git-branches']?.branch, ctx.facts['git-branches']?.baseCommit], [undefined, undefined])

    ctx.outcome = { status: 'done' }
    await reclaim.run(ctx)
    assert.equal(ctx.facts['git-branches']?.reclaimed?.reclaimed, false)
    assert.deepEqual(await workingInFolder(p.dir), [], 'it is at work no more')
    assert.equal(await isInFolder(p.dir, ID), true, 'its own folder stays for its next message')
    assert.deepEqual(await stateOf(p.dir), before, 'git shows nothing of the run, and nothing of the person’s changed')
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("a run in the project's folder starts from no branch: a base or a branch named with it is refused", async () => {
  const p = await busyProject()
  try {
    for (const named of [{ base: 'main' }, { branch: 'main' }]) {
      const ctx = fakeRun({ id: ID, project: p, options: { 'git-branches': { worksIn: 'folder', ...named } } })
      await assert.rejects(async () => moduleSteps().checkoutStep.run(ctx), /it starts from no other/)
    }
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("whatever removes a run removes its own folder alone: the project's folder and all it holds stay", async () => {
  const p = await busyProject()
  try {
    await openInFolder(p.dir, ID, git)
    const before = await stateOf(p.dir)
    const host = rpcHost({ root: p.dir, run: async () => ({ record: { status: 'done', options: IN_FOLDER } }) as unknown as RunFound })
    assert.equal((await discard(host, { agentId: ID })).ok, false)
    assert.deepEqual(await checkout(host, { agentId: ID }), { kept: false }, 'no checkout to remove')
    await removeCheckout(host, { agentId: ID })
    assert.deepEqual(await stateOf(p.dir), before)
    // A record that does not say where the run worked: git in its own folder would act on the project's.
    const unsaid = rpcHost({ root: p.dir, run: async () => ({ record: { status: 'done' } }) as unknown as RunFound })
    assert.deepEqual(await discard(unsaid, { agentId: ID }), { ok: false, error: 'This session has no checkout left to discard changes in.' })
    assert.deepEqual(await stateOf(p.dir), before)
    // The command's own removals.
    for (const args of [['remove', ID], ['remove', ID, '--discard'], ['prune']]) await runCli(args, { cwd: p.dir, stdout: () => {}, stderr: () => {} })
    assert.deepEqual(await stateOf(p.dir), before, 'branches remove and prune')

    await openInFolder(p.dir, ID, git)
    assert.equal(await dropInFolder(p.dir, ID, 'all'), true)
    assert.equal(await exists(worktreePath(p.dir, ID)), false)
    assert.deepEqual(await stateOf(p.dir), before, 'the run deleted')
    assert.equal(await dropInFolder(p.dir, ID, 'all'), false, 'nothing left to drop')

    await openInFolder(p.dir, ID, git)
    const removed = await gitBranchesModule().hooks['app.lifecycle']!.projectRemoved!(p, {} as AppContext, { files: true })
    assert.deepEqual(removed, { removed: [`.branches/agent-${ID}`, '.branches'], kept: [] })
    assert.deepEqual(await stateOf(p.dir), before, 'the project taken off the list with OpenAgent’s files')
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("a checkout is never taken for a run's own folder: it is not dropped as one, nor does its run work in the project's folder", async () => {
  const p = await busyProject()
  try {
    const own = worktreePath(p.dir, ID)
    await git(['worktree', 'add', '-q', '-b', `agent-${ID}`, own], p.dir)
    await writeFile(join(own, 'work.md'), 'work\n')
    assert.equal(await isInFolder(p.dir, ID), false)
    assert.equal(await dropInFolder(p.dir, ID, 'all'), false)
    await assert.rejects(openInFolder(p.dir, ID, git), /has a checkout of its own/)
    assert.equal(await readFile(join(own, 'work.md'), 'utf8'), 'work\n')
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("the runs at work in the project's folder are the ones whose process is alive", async () => {
  const p = await busyProject()
  const other = '2026-12-20T11-00-00-000Z'
  try {
    await openInFolder(p.dir, ID, git, 101)
    await openInFolder(p.dir, other, git, 102)
    assert.deepEqual((await workingInFolder(p.dir, undefined, () => true)).sort(), [ID, other])
    assert.deepEqual(await workingInFolder(p.dir, undefined, pid => pid === 102), [other], 'one whose process died without a word is not')
    await leaveFolder(p.dir, other)
    assert.deepEqual(await workingInFolder(p.dir, undefined, () => true), [ID])
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("what a run in the project's folder leaves to do is what it changed there and did not commit, none of the person's own changes; one that changed nothing leaves nothing; Commit asks it for its own changes alone", async () => {
  const p = await busyProject()
  try {
    const said: unknown[] = []
    const host = rpcHost({ root: p.dir, run: async () => ({ checkout: p.dir, record: { status: 'done', options: IN_FOLDER } }) as unknown as RunFound, say: async (_id: string, line: unknown) => void said.push(line) })
    const pending = async () => (await handoff(host, { agentId: ID }))?.pendingFiles

    // A leg that changed nothing: the person's changes are theirs.
    await openInFolder(p.dir, ID, git)
    assert.deepEqual([await pending(), (await worktree(host, { agentId: ID }))?.checkout], [[], { path: p.dir, dirty: false }])
    await leaveFolder(p.dir, ID, git)
    assert.deepEqual(await pending(), [])

    // A leg that writes a new file and changes one of the person's: both said while it works, and once it ended.
    await openInFolder(p.dir, ID, git)
    await mkdir(join(p.dir, 'src'))
    await writeFile(join(p.dir, 'src', 'new.ts'), 'new\n')
    await writeFile(join(p.dir, 'draft.md'), 'draft, longer now\n')
    assert.deepEqual(await pending(), ['draft.md', 'src/new.ts'])
    assert.deepEqual((await worktree(host, { agentId: ID }))?.checkout, { path: p.dir, dirty: true })
    await leaveFolder(p.dir, ID, git)
    // The person goes on with their own afterwards: it is not the run's.
    await writeFile(join(p.dir, 'later.md'), 'mine\n')
    const left = await handoff(host, { agentId: ID })
    assert.deepEqual([left?.inFolder, left?.branch, left?.pendingFiles, left?.commits], [true, 'my/work', ['draft.md', 'src/new.ts'], []])
    assert.deepEqual(await commit(host, { agentId: ID }), { ok: true })
    assert.deepEqual(said, [{ kind: 'message', text: COMMIT_IN_FOLDER_ASK }])

    await git(['add', 'src/new.ts', 'draft.md'], p.dir)
    await git(['commit', '-q', '-m', 'the run\'s'], p.dir)
    assert.deepEqual(await pending(), [], 'committed, nothing is left')
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("branches status tells the agent it works in the project's folder; an agent with a checkout of its own is told no such thing", async () => {
  const p = await busyProject()
  const previous = process.env['AGENT_ID']
  const status = async (): Promise<Record<string, unknown>> => {
    const out: string[] = []
    await runCli(['status'], { cwd: p.dir, stdout: line => out.push(line), stderr: () => {} })
    return JSON.parse(out.join('\n')) as Record<string, unknown>
  }
  try {
    await openInFolder(p.dir, ID, git)
    process.env['AGENT_ID'] = ID
    const inFolder = await status()
    assert.deepEqual([inFolder['projectFolder'], inFolder['branch'], inFolder['clean']], [true, 'my/work', false])
    process.env['AGENT_ID'] = '2026-12-20T11-00-00-000Z'
    assert.equal('projectFolder' in (await status()), false)
  } finally {
    if (previous === undefined) delete process.env['AGENT_ID']
    else process.env['AGENT_ID'] = previous
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("a run's skills are linked in its own folder, but for the ones the project's folder has itself, for each coding agent", async () => {
  const p = await busyProject()
  const skills = await realpath(await mkdtemp(join(tmpdir(), 'in-folder-skills-')))
  try {
    for (const name of ['queue', 'tickets']) {
      await mkdir(join(skills, name))
      await writeFile(join(skills, name, 'SKILL.md'), `---\nname: ${name}\n---\n`)
    }
    await mkdir(join(p.dir, '.claude', 'skills', 'tickets'), { recursive: true })
    const own = await openInFolder(p.dir, ID, git)
    await linkSkillsInFolder(own, [{ name: 'queue', dir: join(skills, 'queue') }, { name: 'tickets', dir: join(skills, 'tickets') }], git, p.dir)
    const linked = (harness: string, name: string) => exists(join(own, harness, 'skills', name, 'SKILL.md'))
    assert.deepEqual([await linked('.claude', 'queue'), await linked('.agents', 'queue')], [true, true])
    assert.deepEqual([await linked('.claude', 'tickets'), await linked('.agents', 'tickets')], [false, true])
    assert.equal(await exists(join(p.dir, '.agents')), false, "nothing among the project's files")
  } finally {
    await rm(p.dir, { recursive: true, force: true })
    await rm(skills, { recursive: true, force: true })
  }
})
