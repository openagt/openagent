import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { Unreachable } from '../../ui/dashboard/lib/rpc.js'
import { browseTree } from './folder-tree.testing.js'
import { RepoFolders } from './RepoFolders.js'

afterEach(cleanup)

/** Settings › Repos' folders, over a server that keeps `folders` and answers what each press asks. */
function shown(folders: string[]) {
  const listed = { folders }
  const host = fakeHost('@openagt/projects', {
    callComputer: vi.fn(async (name: string, input: object) => {
      if (name === 'repoFolders') return { ok: true as const, output: { folders: listed.folders } }
      if (name === 'browseFolder') return { ok: true as const, output: browseTree((input as { path: string }).path) }
      if (name === 'addFolderToSearch') {
        listed.folders = [...listed.folders, (input as { folder: string }).folder]
        return { ok: true as const, output: { ok: true } }
      }
      if (name === 'removeFolderToSearch') {
        listed.folders = listed.folders.filter(folder => folder !== (input as { folder: string }).folder)
        return { ok: true as const, output: { ok: true } }
      }
      return { ok: false as const, error: `no answer for ${name}` }
    }),
  })
  renderWithHost(<RepoFolders />, host)
  return host
}

test("with no folder added, the section's own press opens the folder browser, as the picker does, and lists the folder taken", async () => {
  const host = shown([])
  expect(await screen.findByText('No folder added yet: only your home folder is searched.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Search another folder…' }))
  fireEvent.click(await screen.findByRole('option', { name: 'oss' }))
  const press = screen.getByRole('button', { name: 'Search this folder' }) as HTMLButtonElement
  await waitFor(() => expect(press.disabled).toBe(false))
  fireEvent.click(press)
  await waitFor(() => expect(host.callComputer).toHaveBeenCalledWith('addFolderToSearch', { folder: '/home/me/oss' }))
  expect(await screen.findByTitle('/home/me/oss')).toBeTruthy()
  expect(screen.queryByRole('dialog', { name: 'Search another folder' })).toBeNull()
})

test('a folder added to search in can be taken off', async () => {
  const host = shown(['/work/clients'])
  expect(await screen.findByTitle('/work/clients')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Remove /work/clients' }))
  await waitFor(() => expect(host.callComputer).toHaveBeenCalledWith('removeFolderToSearch', { folder: '/work/clients' }))
  await waitFor(() => expect(screen.queryByTitle('/work/clients')).toBeNull())
})

test('opened while OpenAgent cannot be reached, the list comes once it can', async () => {
  const callComputer = vi.fn(async () => ({ ok: true as const, output: { folders: ['/work/clients'] } })).mockRejectedValueOnce(new Unreachable())
  renderWithHost(<RepoFolders />, fakeHost('@openagt/projects', { callComputer }))
  expect(await screen.findByTitle('/work/clients', {}, { timeout: 5_000 })).toBeTruthy()
})

test('a list that cannot be read says so', async () => {
  const host = fakeHost('@openagt/projects', { callComputer: vi.fn(async () => ({ ok: false as const, error: 'down' })) })
  renderWithHost(<RepoFolders />, host)
  expect((await screen.findByRole('alert')).textContent).toBe('Could not read which folders are searched.')
})
