import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeWorld, waitFor, release, git } from './harness.js'
import { onAgent, onAgents, onActivity, onRecentAgents, onRunCheckout } from '../dashboard-rpc/reads.js'
import { sendDeleteAgent, sendStart } from '../dashboard-rpc/control.js'
import { onWorksIn } from '../dashboard-rpc/projects.js'
import { callModule } from '../dashboard-rpc/module-calls.js'

// The run lifecycle stories (README.md): what a user sees between clicking Start and reading the
// recorded run's row — through the same RPCs the dashboard calls, this computer's run host, and a
// real detached run process with the fake driver in the agent seat.

/** What git-branches' server part answers about a run, as the project's row above its message box calls it. */
async function branchesRead<T>(rpc: Awaited<ReturnType<typeof makeWorld>>['rpc'], projectId: string, name: 'worktree' | 'handoff', agentId: string): Promise<T> {
  const said = await rpc(callModule)(projectId, '@openagt/git-branches', name, { agentId })
  assert.ok(said.ok, `${name}: ${said.ok ? '' : said.error}`)
  return said.output as T
}

/** Where a run works, as git-branches reads it. */
type Worktree = { checkout?: { path: string; dirty: boolean }; branch?: string } | null

test("start a run on this computer's host, watch it live, and read the recorded row when it ends", async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const agentId = await world.startAgent(project, 'Add a login page and commit it', { options: { 'agent-driver': { driver: 'codex', model: 'gpt-5' }, 'git-branches': { base: 'main' } }, publish: 'merge' })
    const tail = await world.tailAgent(project, agentId)

    // The run's process got the prompt and the person's picks, and the id the host answered is the
    // run's. The run is detached, so the recorded call is the only place this contract is
    // observable. The project has no git host package, so no pull request can be opened: the
    // level picked, merge, is handed over as the furthest the project goes, the branch.
    const call = (await world.hostCalls())[0]!
    assert.deepEqual(call, { call: 'start', id: agentId, prompt: 'Add a login page and commit it', driver: 'codex', model: 'gpt-5', publish: 'branch', base: 'main' })

    // The feed is the run's own diary, tailed from the moment of the Start, before the run's
    // checkout exists: the agent's reply, then the end.
    const end = await waitFor(() => tail.events.find(e => e.kind === 'end'), 'the end event')
    assert.equal(end.kind === 'end' && end.ok, true)
    assert.ok(tail.events.some(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text.includes('Add a login page')), 'the agent\'s reply reached the feed')
    tail.stop()

    // The sidebar row settles to done, carrying what the list renders: the prompt as the label,
    // the branch the work is on, and the coding agent and model the run's card names.
    const meta = await world.waitAgent(project, agentId, 'done')
    assert.equal(meta.intent, 'Add a login page and commit it')
    assert.equal(meta.branch, `agent-${agentId}`)
    assert.equal(meta.driver, 'codex')
    assert.equal(meta.model, 'gpt-5')

    // The run's tool kept the checkout, its work not merged yet (#2416), and published nothing: a
    // message sent to the run later goes on there, and the branch is on this machine only.
    await world.waitRecorded(project, agentId)
    const kept = await rpc(onRunCheckout)(project.id, agentId)
    assert.ok(kept, 'the checkout stays with the work the run committed')
    assert.ok((await git(project.cwd, 'branch', '--list', `agent-${agentId}`)).includes(`agent-${agentId}`), 'the run\'s branch is still here')
    assert.equal((await git(project.cwd, 'ls-remote', '--heads', 'origin')).includes(`agent-${agentId}`), false, 'and not on origin')
    // Its project's row says what is true of the run: its own checkout, clean, on its branch. Never
    // the user's own checkout's branch and "clean".
    assert.deepEqual(await branchesRead<Worktree>(rpc, project.id, 'worktree', agentId), { checkout: { path: kept, dirty: false }, branch: `agent-${agentId}` })
    // Remove worktree, in the session's menu, takes it: then only the branch its record names is left to say.
    const removed = await rpc(callModule)(project.id, '@openagt/git-branches', 'removeCheckout', { agentId })
    assert.equal(removed.ok && (removed.output as { ok: boolean }).ok, true, `remove failed: ${JSON.stringify(removed)}`)
    await world.waitRetired(project, agentId)
    assert.deepEqual(await branchesRead<Worktree>(rpc, project.id, 'worktree', agentId), { branch: `agent-${agentId}` })

    // The recorded run replays the story the live tail told, and the cross-project surfaces list it.
    const replay = await waitFor(async () => {
      const { events } = await rpc(onAgent)(project.id, agentId)
      return events.some(e => e.kind === 'end') ? events : undefined
    }, 'the recorded replay to carry the whole diary')
    assert.ok(replay.some(e => e.kind === 'driver' && e.event.type === 'text'))
    const activity = await rpc(onActivity)()
    assert.ok(activity.items.some(a => a.agentId === agentId && a.kind === 'finished' && a.status === 'done'))
    // The feed also names the project as read whole, which is what lets the browser's notifier tell
    // this apart from a poll that simply could not reach it (#1625).
    assert.ok(activity.whole.includes(project.id))
    assert.ok((await rpc(onRecentAgents)(50)).some(r => r.projectId === project.id && r.agent.id === agentId))

    // The project's row reads the branch off the repository: it exists, and it is not pushed.
    const handoff = await waitFor(async () => {
      const panel = await branchesRead<{ exists: boolean; branch: string; pushed: boolean } | null>(rpc, project.id, 'handoff', agentId)
      return panel?.exists ? panel : undefined
    }, 'the panel to report the branch')
    assert.equal(handoff.branch, `agent-${agentId}`)
    assert.equal(handoff.pushed, false, 'the run published nothing')
  } finally {
    await world.close()
  }
})

test('two runs at once, each in its own checkout (#736)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    // Both runs hold before their first turn, so both are provably working at the same time. A
    // person's Start has no cap: the click is the brake.
    const runA = await world.startAgent(project, 'hold: first feature')
    const runB = await world.startAgent(project, 'hold: second feature')
    assert.notEqual(runA, runB)
    await world.waitAgent(project, runA, 'running')
    await world.waitAgent(project, runB, 'running')

    // Both rows are live in the sidebar, and each names its own checkout under the project's
    // worktrees dir — the user's checkout is neither.
    const agents = await rpc(onAgents)(project.id)
    assert.equal(agents.filter(r => [runA, runB].includes(r.id) && r.status === 'running').length, 2)
    const [wtA, wtB] = [await rpc(onRunCheckout)(project.id, runA), await rpc(onRunCheckout)(project.id, runB)]
    assert.ok(wtA && wtB, 'each run reports a checkout of its own')
    assert.notEqual(wtA, wtB)
    assert.notEqual(wtA, project.cwd)

    // Each goes on and finishes on its own.
    for (const agentId of [runA, runB]) {
      await release(project, agentId)
      assert.equal((await world.waitAgent(project, agentId, 'done')).status, 'done')
    }
  } finally {
    await world.close()
  }
})

test("the Changes and Files panes find a run's work through this computer's host: in its checkout while it works and while it keeps it, on its branch once the checkout is removed", async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    /** What a pane's function answers about the run, as the page calls it. */
    const pane = async (pkg: '@openagt/ui-pane-changes' | '@openagt/ui-pane-files', name: 'run' | 'tree', agentId: string): Promise<Record<string, unknown>> => {
      const said = await rpc(callModule)(project.id, pkg, name, { agentId })
      assert.ok(said.ok, `${pkg} ${name}: ${said.ok ? '' : said.error}`)
      return said.output as Record<string, unknown>
    }
    const agentId = await world.startAgent(project, 'hold: commit the work')
    await world.waitAgent(project, agentId, 'running')
    const checkout = await rpc(onRunCheckout)(project.id, agentId)
    assert.ok(checkout, 'the run works in a checkout of its own')

    // Working: a file it wrote and has not committed is read where it is, in its checkout.
    await writeFile(join(checkout, 'draft.txt'), 'a draft\n')
    const working = await pane('@openagt/ui-pane-changes', 'run', agentId)
    assert.equal(working['source'], 'checkout')
    assert.deepEqual(Object.keys(working['changes'] as object), ['draft.txt'])
    assert.equal(working['to'], `agent-${agentId}`, 'between the branch it started from and its own')
    const tree = await pane('@openagt/ui-pane-files', 'tree', agentId)
    assert.equal(tree['source'], 'checkout')
    assert.ok((tree['files'] as string[]).includes('draft.txt'))

    // Done: it committed its work, and its checkout stays while that is not merged (#2416): its work is still read there.
    await rm(join(checkout, 'draft.txt'))
    await release(project, agentId)
    await world.waitAgent(project, agentId, 'done')
    await world.waitRecorded(project, agentId)
    const kept = await pane('@openagt/ui-pane-changes', 'run', agentId)
    assert.equal(kept['source'], 'checkout')
    assert.deepEqual(Object.keys(kept['changes'] as object), ['work.txt'])
    // The checkout removed (Remove worktree): its work is read on its branch.
    const removed = await rpc(callModule)(project.id, '@openagt/git-branches', 'removeCheckout', { agentId })
    assert.equal(removed.ok && (removed.output as { ok: boolean }).ok, true, `remove failed: ${JSON.stringify(removed)}`)
    await world.waitRetired(project, agentId)
    const ended = await pane('@openagt/ui-pane-changes', 'run', agentId)
    assert.equal(ended['source'], 'branch')
    assert.deepEqual(Object.keys(ended['changes'] as object), ['work.txt'])
    const files = await pane('@openagt/ui-pane-files', 'tree', agentId)
    assert.equal(files['source'], 'branch')
    assert.ok((files['files'] as string[]).includes('work.txt'))
  } finally {
    await world.close()
  }
})

test('a checkout git can no longer read, as one being removed, still answers with the run\'s branch', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const agentId = await world.startAgent(project, 'hold: a change')
    await world.waitAgent(project, agentId, 'running')
    const path = (await branchesRead<Worktree>(rpc, project.id, 'worktree', agentId))?.checkout?.path
    assert.ok(path, 'the run has a checkout')
    // What the run's clean-up leaves for a moment: the folder is there, git cannot read it. An
    // answer without the branch put the project's row above the message box away until the next read.
    // A checkout's `.git` is a file naming where its repository is: pointed nowhere, git fails
    // there rather than reading the project's own checkout above it.
    const gitFile = join(path, '.git')
    const was = await readFile(gitFile, 'utf8')
    await writeFile(gitFile, 'gitdir: /nowhere\n')
    assert.deepEqual(await branchesRead<Worktree>(rpc, project.id, 'worktree', agentId), { branch: `agent-${agentId}` })
    // Gone first, as a removal may take it: never the project's own branch, which git reads then.
    // The working run's host no longer finds it there, so there is no branch to say: the row keeps the one it said.
    await rm(gitFile)
    const gone = await branchesRead<Worktree>(rpc, project.id, 'worktree', agentId)
    assert.equal(gone?.checkout, undefined)
    assert.notEqual(gone?.branch, 'main', "never the project's own branch")
    await writeFile(gitFile, was)
    await release(project, agentId)
    await world.waitAgent(project, agentId, 'done')
  } finally {
    await world.close()
  }
})

test("a start the host refuses says why, and nothing is started", async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    // The host's own refusal is what the person reads.
    assert.deepEqual(await rpc(sendStart)(project.id, 'refuse this one'), { ok: false, error: 'the project has no such command' })
    assert.deepEqual(await rpc(onAgents)(project.id), [], 'nothing was started')
  } finally {
    await world.close()
  }
})

test("two sessions in the project's folder: beside the person's uncommitted changes, with no branch and no commit, each stopped and deleted on its own, and all their changes left there (#2963)", async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const inFolder = { options: { 'git-branches': { worksIn: 'folder' as const } } }
    await writeFile(join(project.cwd, 'mine.txt'), 'not committed\n')
    const head = (await git(project.cwd, 'rev-parse', 'HEAD')).trim()
    const branches = await git(project.cwd, 'branch', '--format=%(refname:short)')

    const held = await world.startAgent(project, 'hold: a long one', inFolder)
    await world.waitAgent(project, held, 'running')
    assert.deepEqual(await rpc(onWorksIn)(project.id), { place: 'folder', others: 1 }, 'the launcher says another works there')
    const edits = await world.startAgent(project, 'edit the readme', inFolder)
    await world.waitAgent(project, edits, 'done')
    await world.waitRecorded(project, edits)
    assert.match(await readFile(join(project.cwd, 'README.md'), 'utf8'), /Edited by the demo's agent/)
    assert.equal(await readFile(join(project.cwd, 'mine.txt'), 'utf8'), 'not committed\n')
    const left = await branchesRead<{ inFolder?: true; pendingFiles?: string[] }>(rpc, project.id, 'handoff', edits)
    assert.deepEqual([left.inFolder, ['README.md', 'mine.txt'].every(file => left.pendingFiles?.includes(file))], [true, true], "the session's change and the person's")
    assert.equal((await rpc(onAgents)(project.id)).find(agent => agent.id === edits)?.branch, undefined, 'its record names no branch')

    await release(project, held)
    await world.waitAgent(project, held, 'done')
    await world.waitRecorded(project, held)
    for (const id of [held, edits]) assert.deepEqual(await rpc(sendDeleteAgent)(project.id, id), { ok: true })
    assert.match(await readFile(join(project.cwd, 'README.md'), 'utf8'), /Edited by the demo's agent/)
    assert.equal(await readFile(join(project.cwd, 'mine.txt'), 'utf8'), 'not committed\n')
    assert.deepEqual([(await git(project.cwd, 'rev-parse', 'HEAD')).trim(), await git(project.cwd, 'branch', '--format=%(refname:short)')], [head, branches])
  } finally {
    await world.close()
  }
})
