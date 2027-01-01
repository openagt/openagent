import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { StartPlace } from '@openagt/sessions/server'
import { makeWorld, waitFor, release, git } from './harness.js'

// The session lifecycle stories (README.md): what a user sees between clicking Start and reading the
// recorded session's row — through the same RPCs the dashboard calls, this computer's sessions, and a
// real detached session process with the fake driver in the agent seat.

/** What git-branches' server part answers about a session, as the project's row above its message box calls it. */
async function branchesRead<T>(rpc: Awaited<ReturnType<typeof makeWorld>>['rpc'], projectId: string, name: 'worktree' | 'handoff', sessionId: string): Promise<T> {
  const said = await rpc.callModule(projectId, '@openagt/git-branches', name, { sessionId })
  assert.ok(said.ok, `${name}: ${said.ok ? '' : said.error}`)
  return said.output as T
}

/** Where a session works, as git-branches reads it. */
type Worktree = { checkout?: { path: string; dirty: boolean }; branch?: string } | null

test("start a session, watch it live, and read the recorded row when it ends", async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const sessionId = await world.startSession(project, 'Add a login page and commit it', { options: { 'agent-driver': { driver: 'codex', model: 'gpt-5' }, 'git-branches': { base: 'main' } }, publish: 'merge' })
    const tail = await world.tailSession(project, sessionId)

    // The session's process got the prompt and the person's picks, and the id the sessions answered is the
    // session's. The session is detached, so the recorded call is the only place this contract is
    // observable. The project has no git host package, so no pull request can be opened: the
    // level picked, merge, is handed over as the furthest the project goes, the branch.
    const call = (await world.hostCalls())[0]!
    assert.deepEqual(call, { call: 'start', id: sessionId, prompt: 'Add a login page and commit it', driver: 'codex', model: 'gpt-5', publish: 'branch', base: 'main' })

    // The feed is the session's own diary, tailed from the moment of the Start, before the session's
    // checkout exists: the agent's reply, then the end.
    const end = await waitFor(() => tail.events.find(e => e.kind === 'end'), 'the end event')
    assert.equal(end.kind === 'end' && end.ok, true)
    assert.ok(tail.events.some(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text.includes('Add a login page')), 'the agent\'s reply reached the feed')
    tail.stop()

    // The sidebar row settles to done, carrying what the list renders: the prompt as the label,
    // the branch the work is on, and the coding agent and model the session's card names.
    const meta = await world.waitSession(project, sessionId, 'done')
    assert.equal(meta.intent, 'Add a login page and commit it')
    assert.equal(meta.branch, `agent-${sessionId}`)
    assert.equal(meta.driver, 'codex')
    assert.equal(meta.model, 'gpt-5')

    // The session's tool kept the checkout, its work not merged yet (#2416), and published nothing: a
    // message sent to the session later goes on there, and the branch is on this computer only.
    await world.waitRecorded(project, sessionId)
    const kept = await world.folder(project, sessionId)
    assert.ok(kept, 'the checkout stays with the work the session committed')
    assert.ok((await git(project.cwd, 'branch', '--list', `agent-${sessionId}`)).includes(`agent-${sessionId}`), 'the session\'s branch is still here')
    assert.equal((await git(project.cwd, 'ls-remote', '--heads', 'origin')).includes(`agent-${sessionId}`), false, 'and not on origin')
    // Its project's row says what is true of the session: its own checkout, clean, on its branch. Never
    // the user's own checkout's branch and "clean".
    assert.deepEqual(await branchesRead<Worktree>(rpc, project.id, 'worktree', sessionId), { checkout: { path: kept, dirty: false }, branch: `agent-${sessionId}` })
    // Remove worktree, in the session's menu, takes it: then only the branch its record names is left to say.
    const removed = await rpc.callModule(project.id, '@openagt/git-branches', 'removeCheckout', { sessionId })
    assert.equal(removed.ok && (removed.output as { ok: boolean }).ok, true, `remove failed: ${JSON.stringify(removed)}`)
    await world.waitRetired(project, sessionId)
    assert.deepEqual(await branchesRead<Worktree>(rpc, project.id, 'worktree', sessionId), { branch: `agent-${sessionId}` })

    // The recorded session replays the story the live tail told, and the cross-project surfaces list it.
    const replay = await waitFor(async () => {
      const events = await world.log(project, sessionId)
      return events.some(e => e.kind === 'end') ? events : undefined
    }, 'the recorded replay to carry the whole diary')
    assert.ok(replay.some(e => e.kind === 'driver' && e.event.type === 'text'))
    const activity = await world.activity()
    assert.ok(activity.items.some(a => a.sessionId === sessionId && a.kind === 'finished' && a.status === 'done'))
    // The feed also names the project as read whole, which is what lets the browser's notifier tell
    // this apart from a poll that simply could not reach it (#1625).
    assert.ok(activity.whole.includes(project.id))
    assert.ok((await world.sessions(project)).some(r => r.id === sessionId))

    // The project's row reads the branch off the repository: it exists, and it is not pushed.
    const handoff = await waitFor(async () => {
      const panel = await branchesRead<{ exists: boolean; branch: string; pushed: boolean } | null>(rpc, project.id, 'handoff', sessionId)
      return panel?.exists ? panel : undefined
    }, 'the panel to report the branch')
    assert.equal(handoff.branch, `agent-${sessionId}`)
    assert.equal(handoff.pushed, false, 'the session published nothing')
  } finally {
    await world.close()
  }
})

test('two sessions at once, each in its own checkout (#736)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    // Both sessions hold before their first turn, so both are provably working at the same time. A
    // person's Start has no cap: the click is the brake.
    const sessionA = await world.startSession(project, 'hold: first feature')
    const sessionB = await world.startSession(project, 'hold: second feature')
    assert.notEqual(sessionA, sessionB)
    await world.waitSession(project, sessionA, 'running')
    await world.waitSession(project, sessionB, 'running')

    // Both rows are live in the sidebar, and each names its own checkout under the project's
    // worktrees dir — the user's checkout is neither.
    const sessions = await world.sessions(project)
    assert.equal(sessions.filter(r => [sessionA, sessionB].includes(r.id) && r.status === 'running').length, 2)
    const [wtA, wtB] = [await world.folder(project, sessionA), await world.folder(project, sessionB)]
    assert.ok(wtA && wtB, 'each session reports a checkout of its own')
    assert.notEqual(wtA, wtB)
    assert.notEqual(wtA, project.cwd)

    // Each goes on and finishes on its own.
    for (const sessionId of [sessionA, sessionB]) {
      await release(project, sessionId)
      assert.equal((await world.waitSession(project, sessionId, 'done')).status, 'done')
    }
  } finally {
    await world.close()
  }
})

test("the Changes and Files panes find a session's work: in its checkout while it works and while it keeps it, on its branch once the checkout is removed", async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    /** What a pane's function answers about the session, as the page calls it. */
    const pane = async (pkg: '@openagt/ui-pane-changes' | '@openagt/ui-pane-files', name: 'session' | 'tree', sessionId: string): Promise<Record<string, unknown>> => {
      const said = await rpc.callModule(project.id, pkg, name, { sessionId })
      assert.ok(said.ok, `${pkg} ${name}: ${said.ok ? '' : said.error}`)
      return said.output as Record<string, unknown>
    }
    const sessionId = await world.startSession(project, 'hold: commit the work')
    await world.waitSession(project, sessionId, 'running')
    const checkout = await world.folder(project, sessionId)
    assert.ok(checkout, 'the session works in a checkout of its own')

    // Working: a file it wrote and has not committed is read where it is, in its checkout.
    await writeFile(join(checkout, 'draft.txt'), 'a draft\n')
    const working = await pane('@openagt/ui-pane-changes', 'session', sessionId)
    assert.equal(working['source'], 'checkout')
    assert.deepEqual(Object.keys(working['changes'] as object), ['draft.txt'])
    assert.equal(working['to'], `agent-${sessionId}`, 'between the branch it started from and its own')
    const tree = await pane('@openagt/ui-pane-files', 'tree', sessionId)
    assert.equal(tree['source'], 'checkout')
    assert.ok((tree['files'] as string[]).includes('draft.txt'))

    // Done: it committed its work, and its checkout stays while that is not merged (#2416): its work is still read there.
    await rm(join(checkout, 'draft.txt'))
    await release(project, sessionId)
    await world.waitSession(project, sessionId, 'done')
    await world.waitRecorded(project, sessionId)
    const kept = await pane('@openagt/ui-pane-changes', 'session', sessionId)
    assert.equal(kept['source'], 'checkout')
    assert.deepEqual(Object.keys(kept['changes'] as object), ['work.txt'])
    // The checkout removed (Remove worktree): its work is read on its branch.
    const removed = await rpc.callModule(project.id, '@openagt/git-branches', 'removeCheckout', { sessionId })
    assert.equal(removed.ok && (removed.output as { ok: boolean }).ok, true, `remove failed: ${JSON.stringify(removed)}`)
    await world.waitRetired(project, sessionId)
    const ended = await pane('@openagt/ui-pane-changes', 'session', sessionId)
    assert.equal(ended['source'], 'branch')
    assert.deepEqual(Object.keys(ended['changes'] as object), ['work.txt'])
    const files = await pane('@openagt/ui-pane-files', 'tree', sessionId)
    assert.equal(files['source'], 'branch')
    assert.ok((files['files'] as string[]).includes('work.txt'))
  } finally {
    await world.close()
  }
})

test('a checkout git can no longer read, as one being removed, still answers with the session\'s branch', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const sessionId = await world.startSession(project, 'hold: a change')
    await world.waitSession(project, sessionId, 'running')
    const path = (await branchesRead<Worktree>(rpc, project.id, 'worktree', sessionId))?.checkout?.path
    assert.ok(path, 'the session has a checkout')
    // What the session's clean-up leaves for a moment: the folder is there, git cannot read it. An
    // answer without the branch put the project's row above the message box away until the next read.
    // A checkout's `.git` is a file naming where its repository is: pointed nowhere, git fails
    // there rather than reading the project's own checkout above it.
    const gitFile = join(path, '.git')
    const was = await readFile(gitFile, 'utf8')
    await writeFile(gitFile, 'gitdir: /nowhere\n')
    assert.deepEqual(await branchesRead<Worktree>(rpc, project.id, 'worktree', sessionId), { branch: `agent-${sessionId}` })
    // Gone first, as a removal may take it: never the project's own branch, which git reads then.
    // The sessions no longer find it there, so there is no branch to say: the row keeps the one it said.
    await rm(gitFile)
    const gone = await branchesRead<Worktree>(rpc, project.id, 'worktree', sessionId)
    assert.equal(gone?.checkout, undefined)
    assert.notEqual(gone?.branch, 'main', "never the project's own branch")
    await writeFile(gitFile, was)
    await release(project, sessionId)
    await world.waitSession(project, sessionId, 'done')
  } finally {
    await world.close()
  }
})

test("a start the sessions refuse says why, and nothing is started", async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    // The sessions' own refusal is what the person reads.
    assert.deepEqual(await world.callSessions(project.id, 'start', { prompt: 'refuse this one' }), { ok: false, error: 'the project has no such command' })
    assert.deepEqual(await world.sessions(project), [], 'nothing was started')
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

    const held = await world.startSession(project, 'hold: a long one', inFolder)
    await world.waitSession(project, held, 'running')
    assert.deepEqual(await world.callSessions<StartPlace>(project.id, 'worksIn'), { place: 'folder', others: 1 }, 'the launcher says another works there')
    const edits = await world.startSession(project, 'edit the readme', inFolder)
    await world.waitSession(project, edits, 'done')
    await world.waitRecorded(project, edits)
    assert.match(await readFile(join(project.cwd, 'README.md'), 'utf8'), /Edited by the demo's agent/)
    assert.equal(await readFile(join(project.cwd, 'mine.txt'), 'utf8'), 'not committed\n')
    const left = await branchesRead<{ inFolder?: true; pendingFiles?: string[] }>(rpc, project.id, 'handoff', edits)
    assert.deepEqual([left.inFolder, left.pendingFiles], [true, ['README.md']], "the session's change, not the person's")
    assert.equal((await world.session(project, edits))?.branch, undefined, 'its record names no branch')

    await release(project, held)
    await world.waitSession(project, held, 'done')
    await world.waitRecorded(project, held)
    for (const id of [held, edits]) assert.deepEqual(await world.callSessions(project.id, 'remove', { sessionId: id }), { ok: true })
    assert.match(await readFile(join(project.cwd, 'README.md'), 'utf8'), /Edited by the demo's agent/)
    assert.equal(await readFile(join(project.cwd, 'mine.txt'), 'utf8'), 'not committed\n')
    assert.deepEqual([(await git(project.cwd, 'rev-parse', 'HEAD')).trim(), await git(project.cwd, 'branch', '--format=%(refname:short)')], [head, branches])
  } finally {
    await world.close()
  }
})
