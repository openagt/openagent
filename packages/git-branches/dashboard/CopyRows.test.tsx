import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, mountedOf, renderWithHost, type MountedAction } from '@openagt/ui/module/testing'
import type { Handoff } from '../src/handoff.js'
import { COPIES_WORKING_MS, CopyRows } from './CopyRows.js'

// The session's copies of repos in the panel of its work (`chat.part` at `work`): a row per copy that holds
// work, read off the copy's own branch, with the next steps the modules offer for that copy.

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

let held: Record<string, Handoff> = {}
const call = vi.fn(async (_projectId: string, name: string, input: { repo?: string }): Promise<ModuleCallResult> => {
  if (name === 'copies') return { ok: true, output: Object.keys(held) }
  if (name === 'handoff') return { ok: true, output: held[input.repo ?? ''] ?? null }
  return { ok: false, error: `no ${name} here` }
})
const host = fakeHost('@openagt/git-branches', { call: call as never })

// A module's next step for a copy: offered for the copy it is asked about, by its name.
const offeredFor: string[] = []
const step: MountedAction<'chat.handoff'> = {
  place: 'chat.handoff',
  id: 'step',
  label: 'Take it further',
  offer: async (_host, on) => (offeredFor.push(on.repo ?? ''), {}),
  run: async () => ({ ok: true }),
  package: '@me/steps',
  module: 'steps',
  projects: ['p1'],
}
const modules = mountedOf({ actions: { 'chat.handoff': [step] } })

afterEach(() => {
  cleanup()
  forgetRemembered()
  call.mockClear()
  offeredFor.length = 0
  held = {}
})

test("a copy's row reads the copy's own branch: its name, its branch, what it holds, and the next steps offered for that copy", async () => {
  held = { 'oa-newuser': worked }
  renderWithHost(<CopyRows projectId="p1" sessionId="session-1" working={false} ended saving={false} />, host, modules)
  const row = await screen.findByRole('group', { name: /: its work$/ })
  expect(call).toHaveBeenCalledWith('p1', 'copies', { sessionId: 'session-1' })
  expect(call).toHaveBeenCalledWith('p1', 'handoff', { sessionId: 'session-1', repo: 'oa-newuser' })
  expect(row.getAttribute('aria-label')).toBe('oa-newuser: its work')
  expect(within(row).getByText('oa-newuser')).toBeTruthy()
  expect(await within(row).findByRole('button', { name: 'Take it further' })).toBeTruthy()
  expect(offeredFor).toContain('oa-newuser')
})

test("a copy's next steps are asked again as its request moves: one just merged is not offered a merge", async () => {
  held = { site: worked }
  const open = [{ repo: 'site', number: 2, url: 'https://github.com/me/site/pull/2', state: 'open' as const }]
  const view = renderWithHost(<CopyRows projectId="p1" sessionId="session-3" working={false} ended saving={false} copyPrs={open} />, host, modules)
  // A row with a request has its steps in its chevron's menu, named by the next one.
  await screen.findByRole('button', { name: 'Next steps: Take it further' })
  const asked = offeredFor.length
  view.rerender(<CopyRows projectId="p1" sessionId="session-3" working={false} ended saving={false} copyPrs={[{ ...open[0]!, state: 'merged' }]} />)
  await waitFor(() => expect(offeredFor.length).toBeGreaterThan(asked))
})

test('a copy with no work has no row; while the agent works, a copy it changed says how many files so far and offers no step yet', async () => {
  held = { empty: { ...worked, commits: [], files: [], insertions: 0, deletions: 0, empty: true }, site: worked }
  renderWithHost(<CopyRows projectId="p1" sessionId="session-1" working={false} ended saving={false} />, host, modules)
  await waitFor(() => expect(screen.getAllByRole('group', { name: /: its work$/ })).toHaveLength(1))
  expect(screen.getByRole('group', { name: /: its work$/ }).getAttribute('aria-label')).toBe('site: its work')
  cleanup()
  forgetRemembered()
  call.mockClear()
  held = { empty: held.empty!, site: { ...worked, pendingFiles: ['src/footer.ts', 'README.md'] } }
  renderWithHost(<CopyRows projectId="p1" sessionId="session-2" working ended={false} saving={false} />, host, modules)
  const row = await screen.findByRole('group', { name: 'site: its work' })
  expect(within(row).getByText('2 files')).toBeTruthy()
  expect(screen.getAllByRole('group', { name: /: its work$/ })).toHaveLength(1)
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(within(row).queryByRole('button', { name: 'Take it further' })).toBeNull()
})

test('a copy the agent adds while it works (`add`) gets its row without waiting for the turn to end', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    renderWithHost(<CopyRows projectId="p1" sessionId="session-1" working ended={false} saving={false} />, host, modules)
    await waitFor(() => expect(call).toHaveBeenCalledWith('p1', 'copies', { sessionId: 'session-1' }))
    expect(screen.queryByRole('group', { name: /: its work$/ })).toBeNull()
    held = { 'test-project': { ...worked, commits: [], files: [], insertions: 0, deletions: 0, empty: true, pendingFiles: ['index.html'] } }
    await vi.advanceTimersByTimeAsync(COPIES_WORKING_MS + 100)
    const row = await screen.findByRole('group', { name: 'test-project: its work' })
    expect(within(row).getByText('1 file')).toBeTruthy()
  } finally {
    vi.useRealTimers()
  }
})

test("a copy's row has the pull request the session's record keeps for that copy", async () => {
  held = { 'oa-newuser': worked, site: worked }
  renderWithHost(<CopyRows projectId="p1" sessionId="session-1" working={false} ended saving={false} copyPrs={[{ repo: 'oa-newuser', number: 9, url: 'https://github.com/me/oa-newuser/pull/9', state: 'open' }]} />, host, modules)
  const row = await screen.findByRole('group', { name: 'oa-newuser #9: its work' })
  expect(within(row).getByRole('link', { name: 'oa-newuser #9' }).getAttribute('href')).toBe('https://github.com/me/oa-newuser/pull/9')
  expect(within(await screen.findByRole('group', { name: 'site: its work' })).queryByRole('link')).toBeNull()
})

test("a copy with two pull requests has a row for each: the copy's row has the one of the branch it is on, the other its own row with its branch, its number and its own step (vikejs/vike#3857 and #3858, #2577)", async () => {
  held = { vike: { ...worked, branch: 'agent-session' } }
  const copyPrs = [
    { repo: 'vike', number: 3857, url: 'https://github.com/vikejs/vike/pull/3857', branch: 'agent-session', state: 'open' as const },
    { repo: 'vike', number: 3858, url: 'https://github.com/vikejs/vike/pull/3858', branch: 'agent-previous-page-context-hydration', state: 'open' as const },
  ]
  const asked: unknown[] = []
  const stepOf: MountedAction<'chat.handoff'> = { ...step, offer: async (_host, on) => (asked.push(on), {}) }
  renderWithHost(<CopyRows projectId="p1" sessionId="session-4" working={false} ended saving={false} copyPrs={copyPrs} />, host, mountedOf({ actions: { 'chat.handoff': [stepOf] } }))
  expect(await screen.findByRole('group', { name: 'vike #3857: its work' })).toBeTruthy()
  expect(await screen.findByRole('group', { name: 'vike #3858: its work' })).toBeTruthy()
  expect(screen.getAllByRole('group', { name: /: its work$/ })).toHaveLength(2)
  await waitFor(() => expect(asked).toContainEqual({ projectId: 'p1', sessionId: 'session-4', repo: 'vike', pr: 3858 }))
  // Either row may ask first.
  await waitFor(() => expect(asked).toContainEqual({ projectId: 'p1', sessionId: 'session-4', repo: 'vike' }))
})

test("a copy whose branch holds no work still has a row for each of its requests", async () => {
  held = { vike: { ...worked, commits: [], files: [], insertions: 0, deletions: 0, empty: true } }
  const copyPrs = [{ repo: 'vike', number: 3858, url: 'https://github.com/vikejs/vike/pull/3858', branch: 'agent-previous-page-context-hydration', state: 'merged' as const }]
  renderWithHost(<CopyRows projectId="p1" sessionId="session-5" working={false} ended saving={false} copyPrs={copyPrs} />, host, modules)
  expect(await screen.findByRole('group', { name: 'vike #3858: its work' })).toBeTruthy()
  expect(screen.getAllByRole('group', { name: /: its work$/ })).toHaveLength(1)
})

test("a request of the session's in a repo the session has no copy of (cloned outside it, #2664) has its own row: its repo, its number and its state, with no count and no step", async () => {
  held = { 'release-me': worked }
  const copyPrs = [
    { repo: 'release-me', number: 55, url: 'https://github.com/me/release-me/pull/55', state: 'open' as const },
    { repo: 'vike-react', number: 217, url: 'https://github.com/vikejs/vike-react/pull/217', branch: 'agent-fix', state: 'merged' as const },
    { repo: 'docs', number: 27, url: 'https://github.com/me/docs/pull/27', state: 'open' as const },
  ]
  renderWithHost(<CopyRows projectId="p1" sessionId="session-6" working={false} ended saving={false} copyPrs={copyPrs} />, host, modules)
  expect(await screen.findByRole('group', { name: 'release-me #55: its work' })).toBeTruthy()
  const merged = await screen.findByRole('group', { name: 'vike-react #217: its work' })
  expect(within(merged).getByRole('link', { name: 'vike-react #217' }).getAttribute('href')).toBe('https://github.com/vikejs/vike-react/pull/217')
  expect(within(merged).getByText('Merged')).toBeTruthy()
  const open = screen.getByRole('group', { name: 'docs #27: its work' })
  expect(screen.getAllByRole('group', { name: /: its work$/ })).toHaveLength(3)
  await new Promise(resolve => setTimeout(resolve, 20))
  expect(offeredFor).not.toContain('docs')
  expect(within(open).queryByRole('button')).toBeNull()
  expect(call).not.toHaveBeenCalledWith('p1', 'handoff', expect.objectContaining({ repo: 'docs' }))
})
