import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { SaidWarning } from '@openagt/hooks'
import { HostServicesContext, INERT_HOST_SERVICES } from '../lib/host-services.js'
import { CriticalStrip } from './CriticalStrip.js'

afterEach(cleanup)

const GH: SaidWarning = { module: 'github', id: 'gh:ann', critical: true, words: 'Agents can use @ann: `gh` is signed in on this computer.' }
const HERE: SaidWarning = { module: 'security', id: 'vm', critical: true, words: "Agents you run here don't run in the VM.", bar: "**NOT SECURE**: agents you run here don't run in the VM.", fix: { label: 'Open the VM', href: 'https://openagent.build' } }

test('it says how many critical warnings there are, and opens the page that says how to fix them', () => {
  const onOpen = vi.fn()
  const { rerender } = render(<CriticalStrip critical={[GH]} pinned={false} onOpen={onOpen} />)
  // Its words in full, their markdown drawn by the module that draws it, here none.
  expect(within(screen.getByRole('alert')).getByTitle('1 critical warning: your agents can access your personal accounts.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'See how to fix it' }))
  expect(onOpen).toHaveBeenCalledWith('secure')
  rerender(<CriticalStrip critical={[GH, { ...GH, id: 'ssh:ann' }]} pinned={false} onOpen={onOpen} />)
  expect(within(screen.getByRole('alert')).getByTitle('2 critical warnings: your agents can access your personal accounts.')).toBeTruthy()
  // Nothing closes it.
  expect(screen.getAllByRole('button')).toHaveLength(1)
})

test('a warning with words of its own for the bar says them, its fix the press', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  const onOpen = vi.fn()
  render(
    <HostServicesContext.Provider value={INERT_HOST_SERVICES}>
      <CriticalStrip critical={[GH, HERE]} pinned={false} onOpen={onOpen} />
    </HostServicesContext.Provider>,
  )
  expect(within(screen.getByRole('alert')).getByTitle("NOT SECURE: agents you run here don't run in the VM.")).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Open the VM' }))
  expect(open).toHaveBeenCalledWith('https://openagent.build', '_blank', 'noreferrer')
  expect(onOpen).not.toHaveBeenCalled()
  open.mockRestore()
})
