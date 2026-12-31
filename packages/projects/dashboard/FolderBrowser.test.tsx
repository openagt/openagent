import { useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { Unreachable } from '../../ui/dashboard/lib/rpc.js'
import { browseTree, HOME_REFUSED } from './folder-tree.testing.js'

const browseFolder = vi.hoisted(() => vi.fn())
const addFolderToSearch = vi.hoisted(() => vi.fn())
vi.mock('./calls.js', () => ({
  browseFolder: (_host: unknown, path: string) => browseFolder(path),
  addFolderToSearch: (_host: unknown, folder: string) => addFolderToSearch(folder),
}))

const { completed, FolderBrowser, SearchFolderDialog, splitTyped } = await import('./FolderBrowser.js')

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** The browser as a dialog holds it, its field's words kept beside it. */
function Browser({ pickRepos = false, refuseTop = false, start = '~/', onChoose }: { pickRepos?: boolean; refuseTop?: boolean; start?: string; onChoose: (folder: string) => void }) {
  const [typed, setTyped] = useState(start)
  return <FolderBrowser typed={typed} onTyped={setTyped} press="Add" pickRepos={pickRepos} refuseTop={refuseTop} escape="back" onChoose={onChoose} />
}

function shown(props: Partial<Parameters<typeof Browser>[0]> = {}) {
  browseFolder.mockImplementation(async (path: string) => browseTree(path))
  const onChoose = vi.fn()
  renderWithHost(<Browser onChoose={onChoose} {...props} />, fakeHost('@openagt/projects'))
  return onChoose
}

const field = () => screen.getByRole('combobox', { name: 'Folder' }) as HTMLInputElement
const rows = () => screen.queryAllByRole('option').map(row => row.textContent)
const add = () => screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement

describe('FolderBrowser (#2818)', () => {
  test('what is typed is the folder it names and the start of a name in it', () => {
    expect(splitTyped('~/code/sh')).toEqual({ folder: '~/code/', name: 'sh' })
    expect(splitTyped('~/')).toEqual({ folder: '~/', name: '' })
    expect(splitTyped('~')).toEqual({ folder: '~', name: '' })
    expect(splitTyped('/')).toEqual({ folder: '/', name: '' })
    expect(splitTyped('C:\\Users\\me\\co')).toEqual({ folder: 'C:\\Users\\me\\', name: 'co' })
  })

  test('Tab makes of the start of a name the whole one, or as much as the names that start so have in common', () => {
    expect(completed('co', ['Code', 'notes'])).toEqual({ name: 'Code', whole: true })
    expect(completed('v', ['vike-react', 'Vike-vue', 'oss'])).toEqual({ name: 'vike-', whole: false })
    expect(completed('vike-', ['vike-react', 'vike-vue'])).toBeUndefined()
    // One name is the start of another: there is nothing to add to it.
    expect(completed('vike', ['vike', 'vike-vue'])).toBeUndefined()
    expect(completed('x', ['Code'])).toBeUndefined()
    expect(completed('', ['Code'])).toBeUndefined()
    // An emoji is taken whole or not at all.
    expect(completed('a', ['a🎉x', 'a🎈y'])).toBeUndefined()
  })

  test('Tab completes the folder being typed and lists what is in it; with nothing to complete it goes on to the press', async () => {
    shown()
    await screen.findByRole('option', { name: 'oss' })
    fireEvent.change(field(), { target: { value: '~/o' } })
    expect(fireEvent.keyDown(field(), { key: 'Tab' }), 'the focus stays in the field').toBe(false)
    expect(field().value).toBe('~/oss/')
    await screen.findByRole('option', { name: /vike/ })
    expect(fireEvent.keyDown(field(), { key: 'Tab' })).toBe(true)
    fireEvent.change(field(), { target: { value: '~/oss/v' } })
    expect(fireEvent.keyDown(field(), { key: 'Tab', shiftKey: true }), 'Shift+Tab goes back, as anywhere').toBe(true)
    expect(field().value).toBe('~/oss/v')
    expect(fireEvent.keyDown(field(), { key: 'Tab' })).toBe(false)
    expect(field().value).toBe('~/oss/vike/')
  })

  test('opened while OpenAgent cannot be reached, it reads the folder again until it can', async () => {
    shown()
    cleanup()
    browseFolder.mockRejectedValueOnce(new Unreachable())
    renderWithHost(<Browser onChoose={() => {}} />, fakeHost('@openagt/projects'))
    expect(await screen.findByRole('option', { name: 'oss' }, { timeout: 5_000 })).toBeTruthy()
  })

  test('Shift with Home or End selects the path, as in any field', async () => {
    shown()
    await screen.findByRole('option', { name: 'oss' })
    for (const key of ['Home', 'End']) expect(fireEvent.keyDown(field(), { key, shiftKey: true })).toBe(true)
  })

  test('it opens at the home folder: the folder above first, then its folders, the hidden ones left out, a repo said so', async () => {
    shown()
    expect(field().value).toBe('~/')
    await screen.findByRole('option', { name: /oss/ })
    expect(rows()).toEqual(['..', 'notesGit repo', 'oss'])
    expect(browseFolder).toHaveBeenCalledWith('~/')
  })

  test('the home folder is not a project: Add is off there, and says why', async () => {
    shown({ refuseTop: true })
    await screen.findByText(HOME_REFUSED)
    expect(add().disabled).toBe(true)
  })

  test('a press on a folder goes into it, and Add takes the folder in the field', async () => {
    const onChoose = shown({ refuseTop: true })
    fireEvent.click(await screen.findByRole('option', { name: 'oss' }))
    await waitFor(() => expect(field().value).toBe('~/oss/'))
    await screen.findByRole('option', { name: /vike/ })
    expect(rows()).toEqual(['..', 'lib', 'vikeGit repo'])
    await waitFor(() => expect(add().disabled).toBe(false))
    fireEvent.click(add())
    expect(onChoose).toHaveBeenCalledWith('/home/me/oss')
    // `..` goes back up.
    fireEvent.click(screen.getByRole('option', { name: '..' }))
    await waitFor(() => expect(field().value).toBe('~/'))
  })

  test('where it picks repos, a press on a folder that holds one takes it; elsewhere it goes into it', async () => {
    const onChoose = shown({ pickRepos: true })
    fireEvent.click(await screen.findByRole('option', { name: /notes/ }))
    expect(onChoose).toHaveBeenCalledWith('/home/me/notes')
    cleanup()
    const other = shown()
    fireEvent.click(await screen.findByRole('option', { name: /notes/ }))
    await waitFor(() => expect(field().value).toBe('~/notes/'))
    expect(other).not.toHaveBeenCalled()
  })

  test('what is typed after the last slash filters the folders; a dot shows the hidden ones; a name typed whole is the folder Add takes, on Enter', async () => {
    const onChoose = shown()
    await screen.findByRole('option', { name: 'oss' })
    fireEvent.change(field(), { target: { value: '~/oss/v' } })
    await waitFor(() => expect(rows()).toEqual(['vikeGit repo']))
    // A name typed only in part names no folder.
    expect(add().disabled).toBe(true)
    fireEvent.change(field(), { target: { value: '~/.' } })
    await waitFor(() => expect(rows()).toEqual(['.config']))
    fireEvent.change(field(), { target: { value: '~/oss/lib' } })
    await waitFor(() => expect(add().disabled).toBe(false))
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
    expect(onChoose, 'the Enter that composes a character').not.toHaveBeenCalled()
    fireEvent.keyDown(field(), { key: 'Enter' })
    expect(onChoose).toHaveBeenCalledWith('/home/me/oss/lib')
  })

  test('the arrows highlight a row, which Enter goes into; Ctrl+Enter takes the folder in the field whatever is highlighted', async () => {
    const onChoose = shown({ start: '~/oss/' })
    await screen.findByRole('option', { name: 'lib' })
    await waitFor(() => expect(add().disabled).toBe(false))
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    fireEvent.keyDown(field(), { key: 'ArrowDown' })
    await waitFor(() => expect(screen.getByRole('option', { name: 'lib' }).hasAttribute('data-highlighted')).toBe(true))
    fireEvent.keyDown(field(), { key: 'Enter', ctrlKey: true })
    expect(onChoose).toHaveBeenCalledWith('/home/me/oss')
    fireEvent.keyDown(field(), { key: 'Enter' })
    await waitFor(() => expect(field().value).toBe('~/oss/lib/'))
    expect(onChoose).toHaveBeenCalledTimes(1)
  })

  test('a folder that is not there is said so, and nothing can be taken', async () => {
    shown({ start: '~/nowhere/' })
    await screen.findByText('There is no folder at /home/me/nowhere.')
    expect(add().disabled).toBe(true)
  })
})

describe('SearchFolderDialog', () => {
  test('"Search this folder" adds the folder in the field to those searched, and closes', async () => {
    browseFolder.mockImplementation(async (path: string) => browseTree(path))
    addFolderToSearch.mockResolvedValue({ ok: true })
    const onAdded = vi.fn()
    const onClose = vi.fn()
    renderWithHost(<SearchFolderDialog opener={{ current: null }} onAdded={onAdded} onClose={onClose} />, fakeHost('@openagt/projects'))
    fireEvent.click(await screen.findByRole('option', { name: 'oss' }))
    await waitFor(() => expect(field().value).toBe('~/oss/'))
    const press = screen.getByRole('button', { name: 'Search this folder' }) as HTMLButtonElement
    await waitFor(() => expect(press.disabled).toBe(false))
    fireEvent.click(press)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(addFolderToSearch).toHaveBeenCalledWith('/home/me/oss')
    expect(onAdded).toHaveBeenCalled()
  })

  test('a folder refused is said, and the dialog stays', async () => {
    browseFolder.mockImplementation(async (path: string) => browseTree(path))
    addFolderToSearch.mockResolvedValue({ ok: false, error: 'There is no folder at /home/me.' })
    const onClose = vi.fn()
    renderWithHost(<SearchFolderDialog opener={{ current: null }} onAdded={() => {}} onClose={onClose} />, fakeHost('@openagt/projects'))
    await screen.findByRole('option', { name: 'oss' })
    // The home folder is searched already, but nothing stops it being named.
    const press = screen.getByRole('button', { name: 'Search this folder' }) as HTMLButtonElement
    await waitFor(() => expect(press.disabled).toBe(false))
    fireEvent.click(press)
    await screen.findByText('There is no folder at /home/me.')
    expect(onClose).not.toHaveBeenCalled()
  })
})
