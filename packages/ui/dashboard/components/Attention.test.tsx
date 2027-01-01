import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Attention } from '../../src/index.js'
import { forgetRemembered } from '../lib/use-async.js'
import { ModulesContext, mountedOf, type MountedAction } from '../lib/use-modules.js'

// What a project needs (`ui.attention` items about the project), under the box of its "New agent
// session" page: each item's words in a quiet line, and its fix, a module's action (`attention.fix`).

const attention = vi.hoisted(() => ({ onAttention: vi.fn() }))
vi.mock('../rpc/attention.js', () => attention)
const { ProjectItemsLine } = await import('./Attention.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  attention.onAttention.mockReset()
})

const BEHIND: Attention = { module: 'tools', kind: 'setup', scope: 'project', id: 'behind', words: 'The folder is 2 commits behind main.', fix: { label: 'Pull', action: 'update' } }

/** The page, with the module `tools` bringing the action `update`, answering `run`. */
function page(run: () => Promise<{ ok: true; said?: string } | { ok: false; error: string }>, Dialog?: MountedAction<'attention.fix'>['Dialog']) {
  const update: MountedAction<'attention.fix'> = { place: 'attention.fix', id: 'update', label: 'Pull', run, ...(Dialog ? { Dialog } : {}), package: '@me/tools', module: 'tools', projects: ['p1'] }
  return render(
    <ModulesContext.Provider value={mountedOf({ actions: { 'attention.fix': [update] } })}>
      <ProjectItemsLine projectId="p1" />
    </ModulesContext.Provider>,
  )
}

test("a project's items are said with their words, and nothing else is: an item about this computer or a session is drawn elsewhere", async () => {
  attention.onAttention.mockResolvedValue({ items: [BEHIND, { ...BEHIND, id: 'other', scope: 'computer', words: 'Not here' }, { ...BEHIND, id: 'run', scope: 'session', words: 'Nor here' }], whole: true })
  page(async () => ({ ok: true }))
  expect(await screen.findByText('The folder is 2 commits behind main.')).toBeTruthy()
  expect(attention.onAttention).toHaveBeenCalledWith('p1', undefined)
  expect(screen.queryByText('Not here')).toBeNull()
  expect(screen.queryByText('Nor here')).toBeNull()
})

test('its fix runs the module’s action, and the line goes once the item is gone', async () => {
  attention.onAttention.mockResolvedValueOnce({ items: [BEHIND], whole: true }).mockResolvedValue({ items: [], whole: true })
  const run = vi.fn(async () => ({ ok: true as const }))
  page(run)
  fireEvent.click(await screen.findByRole('button', { name: 'Pull' }))
  await waitFor(() => expect(screen.queryByText('The folder is 2 commits behind main.')).toBeNull())
  expect(run).toHaveBeenCalledWith(expect.anything(), { projectId: 'p1', item: 'behind' })
})

test('a fix with a dialog of its own opens it for its item', async () => {
  attention.onAttention.mockResolvedValue({ items: [BEHIND], whole: true })
  page(async () => ({ ok: true }), ({ on }) => <div role="dialog">Pull {on.item}?</div>)
  fireEvent.click(await screen.findByRole('button', { name: 'Pull' }))
  expect(screen.getByRole('dialog').textContent).toBe('Pull behind?')
})

test('a fix done says what it did where its item was: the line does not just go', async () => {
  attention.onAttention.mockResolvedValueOnce({ items: [BEHIND], whole: true }).mockResolvedValue({ items: [], whole: true })
  page(async () => ({ ok: true, said: 'The folder is up to date.' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Pull' }))
  await waitFor(() => expect(screen.queryByText('The folder is 2 commits behind main.')).toBeNull())
  expect(screen.getByRole('status').textContent).toBe('The folder is up to date.')
})

test('a fix that fails says its words, and the line stays', async () => {
  attention.onAttention.mockResolvedValue({ items: [BEHIND], whole: true })
  page(async () => ({ ok: false, error: 'fatal: Not possible to fast-forward, aborting.' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Pull' }))
  expect((await screen.findByRole('alert')).textContent).toContain('fatal: Not possible to fast-forward, aborting.')
  expect(screen.getByText('The folder is 2 commits behind main.')).toBeTruthy()
})
