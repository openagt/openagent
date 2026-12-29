import { useRef, useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { fakeHost, onProjectsChanged, renderWithHost, ShellProjectsContext } from '@openagt/ui/module/testing'

const sendAddProject = vi.hoisted(() => vi.fn())
const sendAddProjectFromAddress = vi.hoisted(() => vi.fn())
// The module's calls of its server, each as the old RPC it took the place of.
vi.mock('./calls.js', () => ({
  addProject: (_host: unknown, path: string) => sendAddProject(path),
  addFromAddress: (_host: unknown, address: string) => sendAddProjectFromAddress(address),
}))

/** Drawn as the dashboard draws the module's piece. */
const render = (ui: ReactElement) => renderWithHost(ui, fakeHost('@openagt/projects-ui'))

const { AddProjectPanel } = await import('./AddProjectPanel.js')

/** Opened here with no control to give focus back to. */
const NO_OPENER = { current: null }

/** The projects as the dashboard lists them, with the one in each of `folders`. */
const listed = (...folders: string[]) => folders.map(path => ({ id: path, path, addedAt: '2026-01-01T00:00:00.000Z', name: path.split('/').pop()! }))

/** The panel as the project picker opens it: from a button, over a page with a message box, and taken away when it closes. "Read again" is the dashboard listing the project. */
function Opened() {
  const [projects, setProjects] = useState(listed())
  const opener = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(true)
  return (
    <ShellProjectsContext.Provider value={projects}>
      <button ref={opener}>Project: shop</button>
      <button onClick={() => setProjects(listed('/Users/dev/here'))}>Read again</button>
      <input aria-label="Prompt" />
      {open && <AddProjectPanel opener={opener} folder="/Users/dev/here" onAdded={() => {}} onClose={() => setOpen(false)} />}
    </ShellProjectsContext.Provider>
  )
}

afterEach(() => {
  cleanup()
  sendAddProject.mockReset()
  sendAddProjectFromAddress.mockReset()
})

describe('AddProjectPanel (#1150)', () => {
  test('a folder handed in is added as the panel opens, with no question first (#2848); while it is, the panel says so and has the keyboard, so Escape closes it', async () => {
    let answer = (_: unknown) => {}
    sendAddProject.mockReturnValue(new Promise(resolve => (answer = resolve)))
    const onClose = vi.fn()
    const onAdded = vi.fn()
    render(<AddProjectPanel opener={NO_OPENER} folder="/Users/dev/here" onAdded={onAdded} onClose={onClose} />)
    expect(sendAddProject).toHaveBeenCalledWith('/Users/dev/here')
    expect(screen.getByRole('status').textContent).toBe('Adding the project…')
    expect(screen.getByTitle('/Users/dev/here')).toBeTruthy()
    expect(screen.queryByText(/trust/)).toBeNull()
    const dialog = screen.getByRole('dialog', { name: 'Add project' })
    expect(document.activeElement).toBe(dialog)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    answer({ ok: true, path: '/Users/dev/here' })
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('/Users/dev/here'))
    expect(sendAddProject).toHaveBeenCalledTimes(1)
  })

  test('added, it asks for no press (#3086): it says the add is on its way until the dashboard lists the project, then closes and hands the keyboard back to the control that opened it', async () => {
    sendAddProject.mockResolvedValue({ ok: true, path: '/Users/dev/here' })
    const changes: unknown[] = []
    const stop = onProjectsChanged(change => void changes.push(change))
    try {
      render(<Opened />)
      await waitFor(() => expect(changes).toEqual([{ added: true }]))
    } finally {
      stop()
    }
    expect(screen.getByRole('status').textContent).toBe('Adding the project…')
    expect(within(screen.getByRole('dialog')).queryByRole('button')).toBeNull()
    fireEvent.click(screen.getByText('Read again'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Project: shop' }))
  })

  test('closing itself after the add, it leaves the keyboard where the person took it meanwhile: the new project\u2019s message box', async () => {
    sendAddProject.mockResolvedValue({ ok: true, path: '/Users/dev/here' })
    render(<Opened />)
    const box = screen.getByRole('textbox', { name: 'Prompt' })
    box.focus()
    fireEvent.click(screen.getByText('Read again'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Handed to the opener, the rest of the sentence went into the project picker's search.
    expect(document.activeElement).toBe(box)
  })

  test('a repo that is a project already closes it at once', async () => {
    sendAddProject.mockResolvedValue({ ok: true, path: '/Users/dev/my-repo' })
    const onClose = vi.fn()
    render(
      <ShellProjectsContext.Provider value={listed('/Users/dev/my-repo')}>
        <AddProjectPanel opener={NO_OPENER} folder="/Users/dev/my-repo" onAdded={() => {}} onClose={onClose} />
      </ShellProjectsContext.Provider>,
    )
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  test('a folder that could not be added says why, and can be tried again', async () => {
    sendAddProject.mockResolvedValueOnce({ ok: false, error: 'path does not exist or is not a directory: /Users/dev/my-repo' })
    const onAdded = vi.fn()
    render(<AddProjectPanel opener={NO_OPENER} folder="/Users/dev/my-repo" onAdded={onAdded} onClose={() => {}} />)
    await screen.findByText(/path does not exist/)
    expect(screen.getByText('The project was not added')).toBeTruthy()
    expect(onAdded).not.toHaveBeenCalled()
    sendAddProject.mockResolvedValueOnce({ ok: true, path: '/Users/dev/my-repo' })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('/Users/dev/my-repo'))
  })

  test('by address, empty: the address typed is cloned and added on one press, which waits until the dashboard lists the project', async () => {
    sendAddProjectFromAddress.mockResolvedValue({ ok: true, path: '/home/openagent/projects/shop' })
    const onAdded = vi.fn()
    render(<AddProjectPanel opener={NO_OPENER} address="" onAdded={onAdded} onClose={() => {}} />)
    expect(sendAddProjectFromAddress).not.toHaveBeenCalled()
    const add = screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement
    expect(add.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/The repository\u2019s address/), { target: { value: '  https://github.com/Ada/shop  ' } })
    fireEvent.click(add)
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('/home/openagent/projects/shop'))
    expect(sendAddProjectFromAddress).toHaveBeenCalledWith('https://github.com/Ada/shop')
    expect(sendAddProject).not.toHaveBeenCalled()
    // A second press while the list is read would clone it again.
    expect(add.textContent).toBe('Cloning…')
    fireEvent.click(add)
    expect(sendAddProjectFromAddress).toHaveBeenCalledTimes(1)
  })

  test('an address handed in is cloned as the panel opens; a clone that fails is said over the address, to be corrected, and Cancel closes', async () => {
    sendAddProjectFromAddress.mockResolvedValue({ ok: false, error: 'This computer has no login that can read github.com/ada/private.' })
    const onClose = vi.fn()
    render(<AddProjectPanel opener={NO_OPENER} address="github.com/ada/private" onAdded={() => {}} onClose={onClose} />)
    expect(screen.getByRole('status').textContent).toBe('Cloning the repository…')
    expect(screen.getByTitle('github.com/ada/private')).toBeTruthy()
    await screen.findByText('This computer has no login that can read github.com/ada/private.')
    expect(sendAddProjectFromAddress).toHaveBeenCalledTimes(1)
    expect((screen.getByLabelText(/The repository\u2019s address/) as HTMLInputElement).value).toBe('github.com/ada/private')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
  })
})
