import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { CleanupSettings } from './CleanupSettings.js'
import type { CleanupRead, Pressed } from './calls.js'

// The module's server part as a test answers it: what is saved on this computer, and what a press answers.
let read: CleanupRead
let answer: Pressed
const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
  if (name === 'state') return { ok: true, output: read }
  if (name === 'save' && answer.ok) read = { ...read, ...input }
  if (name === 'start' && answer.ok) read = { ...read, cleaning: true }
  return { ok: true, output: answer }
})
const sent = (name: string) => callComputer.mock.calls.filter(([called]) => called === name).map(([, input]) => input)
const render = () => renderWithHost(<CleanupSettings />, fakeHost('@openagt/cleanup', { callComputer }))
const days = () => screen.getByLabelText('Delete build folders: after how many days unused') as HTMLInputElement
const months = () => screen.getByLabelText('Delete session folders: after how many months unused') as HTMLInputElement
const entireMonths = () => screen.getByLabelText('Delete entire sessions: after how many months unused') as HTMLInputElement
const GB = 1024 ** 3
const DISK = { path: '/home/ann/.openagent-sessions', totalBytes: 132 * GB, freeBytes: 90 * GB, openagentBytes: 5.8 * GB }
const parts = () => within(screen.getByRole('list', { name: 'Disk usage' })).getAllByRole('listitem').map(part => part.textContent)
const ago = (hours: number) => new Date(Date.now() - hours * 60 * 60_000).toISOString()

beforeEach(() => {
  read = { rebuildable: true, rebuildableDays: 14, whole: false, wholeMonths: 3, entire: false, entireMonths: 12, cleaning: false, disks: [DISK], measuring: false }
  answer = { ok: true }
  callComputer.mockClear()
})
afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('Settings › Cleanup', () => {
  test('the page says what it is for; each kind has its switch and its period in one row, the period of one that is off waiting for it', async () => {
    render()
    const rebuildable = await screen.findByRole('switch', { name: 'Delete build folders' })
    expect(screen.getByText(/^Save disk space/)).toBeTruthy()
    const whole = screen.getByRole('switch', { name: 'Delete session folders' })
    expect([rebuildable, whole].map(one => one.getAttribute('aria-checked'))).toEqual(['true', 'false'])
    expect([days(), months()].map(one => [one.value, one.disabled])).toEqual([['14', false], ['3', true]])
    expect(screen.getByText('Uses the delete parameters above. No cleanup yet.')).toBeTruthy()
    fireEvent.click(whole)
    await waitFor(() => expect(sent('save')).toEqual([{ whole: true }]))
    await waitFor(() => expect(months().disabled).toBe(false))
  })

  test('how full the disk is stands over the rest: a bar, and the size of each of its parts; what OpenAgent uses is a part once measured', async () => {
    render()
    expect(await screen.findByText('42 GB of 132 GB used')).toBeTruthy()
    expect(parts()).toEqual(['OpenAgent 5.8 GB', 'Everything else 36 GB', 'Free 90 GB'])
    const shares = ['OpenAgent: 5.8 GB', 'Everything else: 36 GB', 'Free: 90 GB'].map(title => Number(screen.getByTitle(title).style.flexGrow))
    expect(shares.map(share => Math.round(share * 132 * 10) / 10)).toEqual([5.8, 36.2, 90])
    cleanup()
    forgetRemembered()
    const { openagentBytes: _, ...unmeasured } = DISK
    read = { ...read, disks: [unmeasured], measuring: true }
    render()
    expect(await screen.findByText('Measuring what OpenAgent uses…')).toBeTruthy()
    expect(parts()).toEqual(['Used 42 GB', 'Free 90 GB', 'Measuring what OpenAgent uses…'])
  })

  test('several disks each have their bar, named by their folder', async () => {
    read = { ...read, disks: [DISK, { path: '/data/shop/.branches', totalBytes: 500 * GB, freeBytes: 300 * GB, openagentBytes: 2 * GB }] }
    render()
    expect(await screen.findByText('/home/ann/.openagent-sessions: 42 GB of 132 GB used')).toBeTruthy()
    expect(screen.getByText('/data/shop/.branches: 200 GB of 500 GB used')).toBeTruthy()
    expect(screen.getAllByRole('list', { name: 'Disk usage' }).length).toBe(2)
  })

  test('a kind waits, greyed, for the one before it, and says which; that one switched off, it is off too', async () => {
    render()
    await screen.findByRole('switch', { name: 'Delete build folders' })
    const kinds = () => ['build folders', 'session folders', 'entire sessions'].map(kind => screen.getByRole('switch', { name: `Delete ${kind}` }))
    const stand = () => kinds().map(kind => `${kind.getAttribute('aria-checked') === 'true' ? 'on' : 'off'}${kind.hasAttribute('data-disabled') ? ', waits' : ''}`)
    expect(stand()).toEqual(['on', 'off', 'off, waits'])
    expect(screen.getAllByText(/^Needs/).map(one => one.textContent)).toEqual(['Needs “Delete session folders”'])
    fireEvent.click(kinds()[2]!)
    expect(sent('save')).toEqual([])
    fireEvent.click(kinds()[1]!)
    await waitFor(() => expect(stand()).toEqual(['on', 'on', 'off']))
    expect(screen.queryByText(/^Needs/)).toBeNull()
    fireEvent.click(kinds()[0]!)
    await waitFor(() => expect(stand()).toEqual(['off', 'off, waits', 'off, waits']))
    expect(screen.getAllByText(/^Needs/).map(one => one.textContent)).toEqual(['Needs “Delete build folders”', 'Needs “Delete session folders”'])
  })

  test('entire sessions are off, say why logs are better kept, and are switched on with a period of their own', async () => {
    read = { ...read, whole: true }
    render()
    const entire = await screen.findByRole('switch', { name: 'Delete entire sessions' })
    expect(entire.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/We generally recommend keeping logs: deleting them saves little disk space, while breaking links to the session URL\.$/)).toBeTruthy()
    expect([entireMonths().value, entireMonths().disabled]).toEqual(['12', true])
    fireEvent.click(entire)
    await waitFor(() => expect(entireMonths().disabled).toBe(false))
    fireEvent.change(entireMonths(), { target: { value: '24' } })
    fireEvent.blur(entireMonths())
    await waitFor(() => expect(sent('save')).toEqual([{ entire: true }, { entireMonths: 24 }]))
  })

  test('a period is saved as its field is left, and only when it changed', async () => {
    read = { ...read, whole: true }
    render()
    await screen.findByRole('switch', { name: 'Delete build folders' })
    fireEvent.change(days(), { target: { value: '14' } })
    fireEvent.blur(days())
    expect(sent('save')).toEqual([])
    fireEvent.change(days(), { target: { value: '7' } })
    fireEvent.blur(days())
    expect((await screen.findByRole('status')).textContent).toBe('Saved')
    fireEvent.change(months(), { target: { value: '1' } })
    fireEvent.blur(months())
    await waitFor(() => expect(sent('save')).toEqual([{ rebuildableDays: 7 }, { wholeMonths: 1 }]))
    await waitFor(() => expect([days().value, months().value]).toEqual(['7', '1']))
    expect(screen.getByText(/month unused/)).toBeTruthy()
  })

  test('a period that is refused is said, and the saved one comes back', async () => {
    render()
    await screen.findByRole('switch', { name: 'Delete build folders' })
    answer = { ok: false, error: 'Say a whole number of days, from 1 to 3650.' }
    fireEvent.change(days(), { target: { value: '0' } })
    fireEvent.blur(days())
    expect((await screen.findByRole('alert')).textContent).toBe('Say a whole number of days, from 1 to 3650.')
    await waitFor(() => expect(days().value).toBe('14'))
  })

  test('Clean up begins a cleanup and says so; with all switched off there is nothing to begin', async () => {
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up' }))
    await waitFor(() => expect(sent('start')).toEqual([{}]))
    expect(await screen.findByText('Cleaning up now…')).toBeTruthy()
    cleanup()
    forgetRemembered()
    callComputer.mockClear()
    read = { ...read, cleaning: false, rebuildable: false }
    render()
    fireEvent.click(await screen.findByRole('button', { name: 'Clean up' }))
    expect(sent('start')).toEqual([])
  })

  test('the last cleanup is said by how long ago it was, the exact time under the pointer; what it could not clean is said too', async () => {
    const at = ago(3.5)
    read = { ...read, last: { at } }
    render()
    const time = await screen.findByText('3h ago')
    expect(time.title).toBe(new Date(at).toLocaleString())
    expect(time.parentElement!.textContent).toBe('Uses the delete parameters above. Last cleanup: 3h ago')
    cleanup()
    forgetRemembered()
    read = { ...read, last: { at, error: 'Could not clean the session run-1: EACCES: not allowed' } }
    render()
    expect(await screen.findByText('Could not clean the session run-1: EACCES: not allowed')).toBeTruthy()
  })

  test('a teammate who may not change it reads why, and nothing can be pressed', async () => {
    read = { ...read, whole: true, refused: 'Only @ann changes this.' }
    render()
    expect((await screen.findByRole('note')).textContent).toBe('Only @ann changes this.')
    fireEvent.click(screen.getByRole('switch', { name: 'Delete session folders' }))
    fireEvent.click(screen.getByRole('button', { name: 'Clean up' }))
    expect([...sent('save'), ...sent('start')]).toEqual([])
    expect([days().disabled, months().disabled]).toEqual([true, true])
  })
})
