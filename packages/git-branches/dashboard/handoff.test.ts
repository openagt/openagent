import { describe, expect, test, vi } from 'vitest'
import type { ModuleCallResult } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import type { Handoff } from '../src/handoff.js'
import { handoffActions, nextSteps } from './handoff.js'

// The next steps of an ended session's work (`chat.handoff`): what each is offered as, for what the
// branch holds, and what a press asks of the module's server part.

/** A branch that holds one commit, on a repo with a remote, not pushed yet. */
const worked: Handoff = {
  branch: 'agent-fix-footer',
  exists: true,
  base: 'origin/main',
  commits: [{ sha: 'a'.repeat(40), short: 'aaaaaaa', subject: 'fix the footer' }],
  files: [{ path: 'src/footer.ts', insertions: 15, deletions: 3, binary: false }],
  insertions: 15,
  deletions: 3,
  empty: false,
  hasRemote: true,
  pushed: false,
  merged: false,
}

const offered = (handoff: Handoff | null, repo?: string) => Object.keys(nextSteps(handoff, repo))

describe('nextSteps', () => {
  test('a branch with a remote is offered its push, until it is pushed; the pull request is the git host module’s', () => {
    expect(nextSteps(worked).push).toEqual({ title: 'Pushes the branch agent-fix-footer', rank: 60 })
    expect(nextSteps({ ...worked, pushed: true })).toEqual({})
    expect(nextSteps(null)).toEqual({})
  })

  test('commits never pushed can be discarded: under the arrow, asked nothing, since nothing of them goes', () => {
    const steps = nextSteps(worked)
    expect(Object.keys(steps)).toEqual(['push', 'set-aside'])
    expect(steps['set-aside']?.rank).toBe(80)
    expect(steps['set-aside']?.confirm).toBeUndefined()
    expect(steps['set-aside']?.danger).toBeUndefined()
    // Once discarded, its steps are still there to take, and the bar says the branch is kept.
    const aside = nextSteps({ ...worked, setAside: true })
    expect(aside.push).toEqual(steps.push)
    expect(aside['set-aside']).toEqual({ noteOnly: true, note: 'Discarded. The branch is kept.' })
    // Work that went somewhere, or has nowhere to go, has nothing to discard.
    expect(offered({ ...worked, pushed: true })).toEqual([])
    expect(offered({ ...worked, hasRemote: false })).toEqual(['merge'])
  })

  test('a session in the project’s folder is offered Commit alone, for all that is uncommitted there: no discard, no push', () => {
    const inFolder: Handoff = { ...worked, inFolder: true, branch: 'my/work', commits: [], files: [], empty: true, hasRemote: false }
    expect(nextSteps({ ...inFolder, pendingFiles: ['a.ts', 'b.ts', 'c.ts'] })).toEqual({ commit: { note: "3 files changed in the project's folder.", title: 'a.ts\nb.ts\nc.ts', rank: 10 } })
    expect(nextSteps({ ...inFolder, pendingFiles: ['a.ts'] }).commit?.note).toBe("1 file changed in the project's folder.")
    expect(nextSteps({ ...inFolder, pendingFiles: [] })).toEqual({})
  })

  test('work left uncommitted comes first: named, its commit asked of the agent, and its discard under the arrow, asked first', () => {
    const steps = nextSteps({ ...worked, commits: [], empty: true, pendingFiles: ['a.ts', 'b.ts', 'c.ts'] })
    expect(Object.keys(steps)).toEqual(['commit', 'discard'])
    expect(steps.commit).toEqual({ note: 'a.ts, b.ts and 1 more left uncommitted.', title: 'a.ts\nb.ts\nc.ts', rank: 10 })
    expect(steps.discard?.danger).toBe(true)
    expect(steps.discard?.confirm?.confirmLabel).toBe('Discard')
    expect(nextSteps({ ...worked, pendingFiles: ['a.ts'] }).commit?.note).toBe('a.ts left uncommitted.')
    expect(nextSteps({ ...worked, pendingFiles: ['a.ts'] }).discard?.confirm?.description).toBe('a.ts is reset to the last commit, and new files are deleted. This cannot be undone.')
  })

  test('what is left to say with nothing to press: landed, merged, a branch gone, commits that cancel out; a session that changed nothing says nothing', () => {
    expect(nextSteps({ ...worked, landed: true })).toEqual({ merge: { noteOnly: true, note: 'Merged into the main branch.' } })
    expect(nextSteps({ ...worked, merged: true })).toEqual({ merge: { noteOnly: true, note: 'Merged into main.' } })
    expect(nextSteps({ ...worked, merged: true, base: 'b'.repeat(40) }).merge?.note).toBe('Merged into the main branch.')
    expect(nextSteps({ ...worked, exists: false })).toEqual({ push: { noteOnly: true, note: 'The branch no longer exists: nothing to publish.' } })
    expect(nextSteps({ ...worked, exists: false, unchanged: true })).toEqual({})
    expect(nextSteps({ ...worked, empty: true }).push?.note).toBe('Nothing to publish: the commits cancel out.')
    expect(nextSteps({ ...worked, empty: true, hasRemote: false }).push?.note).toBe('Nothing to merge: the commits cancel out.')
    expect(nextSteps({ ...worked, empty: true, commits: [] })).toEqual({})
  })

  test("no remote: the project's branch is merged on this computer; a copy goes back to the folder it was copied from, or stays where it is", () => {
    expect(nextSteps({ ...worked, base: 'main', hasRemote: false })).toEqual({ merge: { note: 'Not merged into main yet.', rank: 20 } })
    const copy = { ...worked, base: 'main', hasRemote: false, copiedFrom: { path: '/me/app', hasBranch: false } }
    expect(offered(copy, 'app')).toEqual(['merge', 'only-add'])
    expect(nextSteps(copy, 'app').merge).toEqual({ note: 'Not merged into main yet.', title: 'Merges agent-fix-footer into main in /me/app', rank: 20 })
    // The folder has the branch now: the merge is the one step left.
    expect(offered({ ...copy, copiedFrom: { path: '/me/app', hasBranch: true } }, 'app')).toEqual(['merge'])
    expect(nextSteps({ ...copy, copiedFrom: { path: '/me/app', hasBranch: true } }, 'app').merge?.note).toBe('In the original folder, not merged into main yet.')
    expect(nextSteps({ ...copy, merged: true }, 'app').merge).toEqual({ noteOnly: true, note: 'Merged into the original folder.', title: 'Merged into the main branch of /me/app' })
    const { copiedFrom: _, ...cloned } = copy
    expect(nextSteps(cloned, 'app')).toEqual({ merge: { noteOnly: true, note: 'No remote: the work stays in this copy.' } })
  })
})

describe('the presses', () => {
  const action = (id: string) => handoffActions.find(each => each.id === id)!
  const pressing = () => {
    const asked: [string, object][] = []
    const call = vi.fn(async (_projectId: string, name: string, input: object): Promise<ModuleCallResult> => {
      asked.push([name, input])
      return name === 'handoff' ? { ok: true, output: worked } : { ok: true, output: { ok: true } }
    })
    return { host: fakeHost('@openagt/git-branches', { call }), asked }
  }

  test('each press asks the server part its step, of the session or of the copy it is on', async () => {
    const { host, asked } = pressing()
    const session = { projectId: 'p1', sessionId: 'r1' }
    const copy = { ...session, repo: 'app' }
    await action('commit').run!(host, session)
    await action('merge').run!(host, session)
    await action('merge').run!(host, copy)
    await action('only-add').run!(host, copy)
    await action('push').run!(host, copy)
    await action('discard').run!(host, session)
    await action('set-aside').run!(host, session)
    await action('set-aside').run!(host, copy)
    expect(asked).toEqual([
      ['commit', { sessionId: 'r1' }],
      ['merge', { sessionId: 'r1' }],
      ['bring', { sessionId: 'r1', repo: 'app', merge: true }],
      ['bring', { sessionId: 'r1', repo: 'app' }],
      ['push', { sessionId: 'r1', repo: 'app' }],
      ['discard', { sessionId: 'r1' }],
      ['setAside', { sessionId: 'r1' }],
      ['setAside', { sessionId: 'r1', repo: 'app' }],
    ])
  })

  test('each is offered as the branch read now says, one read answering them all', async () => {
    const { host, asked } = pressing()
    const on = { projectId: 'p1', sessionId: 'r-offers' }
    const offers = await Promise.all(handoffActions.map(each => each.offer!(host, on)))
    expect(offers.map(offer => offer !== undefined)).toEqual(handoffActions.map(each => each.id === 'push' || each.id === 'set-aside'))
    expect(asked).toEqual([['handoff', { sessionId: 'r-offers' }]])
  })

  test("an earlier pull request's row is offered none of the branch's steps, nor is the branch read for it: they are the last request's row's", async () => {
    const { host, asked } = pressing()
    const offers = await Promise.all(handoffActions.map(each => each.offer!(host, { projectId: 'p1', sessionId: 'r-earlier', pr: 2515 })))
    expect(offers.every(offer => offer === undefined)).toBe(true)
    expect(asked).toEqual([])
  })
})
