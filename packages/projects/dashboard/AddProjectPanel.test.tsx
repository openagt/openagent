import { useRef, useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { fakeHost, onProjectsChanged, renderWithHost } from '@openagt/ui/module/testing'

const sendAddProject = vi.hoisted(() => vi.fn())
const sendAddProjectFromAddress = vi.hoisted(() => vi.fn())
// The module's calls of its server, each as the old RPC it took the place of.
vi.mock('./calls.js', () => ({
  addProject: (_host: unknown, path: string) => sendAddProject(path),
  addFromAddress: (_host: unknown, address: string) => sendAddProjectFromAddress(address),
}))

/** Drawn as the dashboard draws the module's piece. */
const render = (ui: ReactElement) => renderWithHost(ui, fakeHost('@openagt/projects'))

const { AddProjectPanel } = await import('./AddProjectPanel.js')

/** Opened here with no control to give focus back to. */
const NO_OPENER = { current: null }

/** The panel as the project picker opens it: from a button, over a page with a message box, and taken away when it closes. */
function Opened() {
  const opener = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(true)
  return (
    <>
      <button ref={opener}>Project: shop</button>
      <input aria-label="Prompt" />
      {open && <AddProjectPanel opener={opener} folder="/Users/dev/here" onAdded={() => {}} onClose={() => setOpen(false)} />}
    </>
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
    answer({ ok: true, alreadyActivated: false })
    await screen.findByText('Project added')
    expect(onAdded).toHaveBeenCalledWith('/Users/dev/here')
    expect(sendAddProject).toHaveBeenCalledTimes(1)
  })

  test('closed, it hands the keyboard back to the control that opened it', async () => {
    sendAddProject.mockResolvedValue({ ok: true, alreadyActivated: false })
    render(<Opened />)
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Project: shop' }))
  })

  test('closing itself after the add, it leaves the keyboard where the person took it meanwhile: the new project\u2019s message box', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      sendAddProject.mockResolvedValue({ ok: true, alreadyActivated: false })
      render(<Opened />)
      await screen.findByText('Project added')
      // The project's page opens under the note, and its message box takes the caret: the person types.
      const box = screen.getByRole('textbox', { name: 'Prompt' })
      box.focus()
      await act(() => vi.advanceTimersByTimeAsync(2500))
      expect(screen.queryByRole('dialog')).toBeNull()
      // Handed to the opener, the rest of the sentence went into the project picker's search.
      expect(document.activeElement).toBe(box)
    } finally {
      vi.useRealTimers()
    }
  })

  test('a repo that was already a project reads "Already added"', async () => {
    sendAddProject.mockResolvedValue({ ok: true, alreadyActivated: true })
    render(<AddProjectPanel opener={NO_OPENER} folder="/Users/dev/my-repo" onAdded={() => {}} onClose={() => {}} />)
    await screen.findByText('Already added')
  })

  test('a folder that could not be added says why, and can be tried again', async () => {
    sendAddProject.mockResolvedValueOnce({ ok: false, error: 'path does not exist or is not a directory: /Users/dev/my-repo' })
    const onAdded = vi.fn()
    render(<AddProjectPanel opener={NO_OPENER} folder="/Users/dev/my-repo" onAdded={onAdded} onClose={() => {}} />)
    await screen.findByText(/path does not exist/)
    expect(screen.getByText('The project was not added')).toBeTruthy()
    expect(onAdded).not.toHaveBeenCalled()
    sendAddProject.mockResolvedValueOnce({ ok: true, alreadyActivated: false })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Project added')
    expect(onAdded).toHaveBeenCalledWith('/Users/dev/my-repo')
  })

  test('by address, empty: the address typed is cloned and added on one press, and where it went is said', async () => {
    sendAddProjectFromAddress.mockResolvedValue({ ok: true, alreadyActivated: false, path: '/home/openagent/projects/shop' })
    const onAdded = vi.fn()
    render(<AddProjectPanel opener={NO_OPENER} address="" onAdded={onAdded} onClose={() => {}} />)
    expect(sendAddProjectFromAddress).not.toHaveBeenCalled()
    const add = screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement
    expect(add.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/The repository\u2019s address/), { target: { value: '  https://github.com/Ada/shop  ' } })
    fireEvent.click(add)
    await screen.findByText('Project added')
    expect(sendAddProjectFromAddress).toHaveBeenCalledWith('https://github.com/Ada/shop')
    expect(sendAddProject).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Add project' }).textContent).toContain('It is in /home/openagent/projects/shop.')
    expect(onAdded).toHaveBeenCalledWith('/home/openagent/projects/shop')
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
    expect(screen.queryByText('Project added')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
  })

  test('once added, the shell is told the list changed', async () => {
    sendAddProject.mockResolvedValue({ ok: true, alreadyActivated: false })
    const changes: unknown[] = []
    const stop = onProjectsChanged(change => void changes.push(change))
    try {
      render(<AddProjectPanel opener={NO_OPENER} folder="/Users/dev/here" onAdded={() => {}} onClose={() => {}} />)
      await screen.findByText('Project added')
      expect(changes).toEqual([{ added: true }])
    } finally {
      stop()
    }
  })
})
