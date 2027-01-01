import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { CleanupSettings } from './CleanupSettings.js'
import { withLinked } from '../src/settings.js'
import type { CleanupRead, Pressed } from './calls.js'

// The module's server part as a test answers it: what is saved on this computer, and what a press answers.
let read: CleanupRead
let answer: Pressed
const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
  if (name === 'state') return { ok: true, output: read }
  if (name === 'save' && answer.ok) read = { ...read, ...withLinked(input) }
  if (name === 'start' && answer.ok) read = { ...read, cleaning: true }
  return { ok: true, output: answer }
})
const sent = (name: string) => callComputer.mock.calls.filter(([called]) => called === name).map(([, input]) => input)
const render = () => renderWithHost(<CleanupSettings />, fakeHost('@openagt/cleanup', { callComputer }))
const days = () => screen.getByLabelText('Session folder, only build folders: after how many days unused') as HTMLInputElement
const months = () => screen.getByLabelText('Session folder: after how many months unused') as HTMLInputElement
const entireMonths = () => screen.getByLabelText('Entire session: after how many months unused') as HTMLInputElement
const GB = 1024 ** 3
const DISK = { path: '/home/ann/.openagent-sessions', totalBytes: 132 * GB, freeBytes: 90 * GB, openagentBytes: 5.8 * GB }
const boxes = () => screen.getAllByRole('checkbox')
const ticked = () => boxes().map(box => box.getAttribute('aria-checked') === 'true')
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
  test('the page says what it is for; each kind has its box, and its period can be set while it is ticked', async () => {
    render()
    await screen.findByRole('group', { name: 'Automatic cleanup' })
    expect(screen.getByText(/^Save disk space/)).toBeTruthy()
    expect(boxes().map(box => box.getAttribute('aria-label'))).toEqual(['Session folder, only build folders', 'Session folder', 'Entire session'])
    const periods = () => [days(), months(), entireMonths()].map(one => (one.disabled ? 'off' : one.value))
    expect([ticked(), periods()]).toEqual([[true, false, false], ['14', 'off', 'off']])
    expect(screen.getByText('Uses the delete options above. No cleanup yet.')).toBeTruthy()
    fireEvent.click(screen.getByText('Entire session'))
    await waitFor(() => expect([ticked(), periods()]).toEqual([[true, false, true], ['14', 'off', '12']]))
    expect((await screen.findByRole('status')).textContent).toBe('Saved')
    expect(sent('save')).toEqual([{ entire: true }])
  })

  test('what goes along is ticked and unticked at once, before the change is saved; only the press is sent', async () => {
    read = { ...read, rebuildable: false }
    render()
    await screen.findByRole('group', { name: 'Automatic cleanup' })
    let save = (): void => {}
    callComputer.mockImplementationOnce(() => new Promise(done => (save = () => done({ ok: true, output: { ok: true } }))))
    fireEvent.click(boxes()[1]!)
    await waitFor(() => expect(ticked()).toEqual([true, true, false]))
    read = { ...read, rebuildable: true, whole: true }
    save()
    await screen.findByRole('status')
    fireEvent.click(boxes()[0]!)
    await waitFor(() => expect(ticked()).toEqual([false, false, false]))
    expect(sent('save')).toEqual([{ whole: true }, { rebuildable: false }])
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
    expect((await screen.findByText('Measuring what OpenAgent uses…')).querySelector('.animate-spin')).not.toBeNull()
    expect(parts()).toEqual(['Used 42 GB', 'Free 90 GB', 'Measuring what OpenAgent uses…'])
  })

  test('several disks each have their bar, named by their folder', async () => {
    read = { ...read, disks: [DISK, { path: '/data/shop/.branches', totalBytes: 500 * GB, freeBytes: 300 * GB, openagentBytes: 2 * GB }] }
    render()
    expect(await screen.findByText('/home/ann/.openagent-sessions: 42 GB of 132 GB used')).toBeTruthy()
    expect(screen.getByText('/data/shop/.branches: 200 GB of 500 GB used')).toBeTruthy()
    expect(screen.getAllByRole('list', { name: 'Disk usage' }).length).toBe(2)
  })

  test('each kind says what it loses, and why logs are better kept', async () => {
    render()
    const said = async (name: string) => document.getElementById((await screen.findByRole('checkbox', { name })).getAttribute('aria-describedby')!)!.textContent
    expect(await said('Session folder, only build folders')).toMatch(/^Delete build folders \(e\.g\. node_modules\/, build\/, dist\/\) that Git ignores\. No work is lost/)
    expect(await said('Session folder')).toMatch(/work that was not pushed is lost/)
    expect(await said('Entire session')).toMatch(/We generally recommend against this: deleting logs saves little disk space, while it breaks links to the session URL\.$/)
  })

  test('a period is saved as its field is left, and only when it changed', async () => {
    read = { ...read, whole: true }
    render()
    await screen.findByRole('checkbox', { name: 'Session folder, only build folders' })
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

  test('a period that is refused is said under its field, and the saved one comes back', async () => {
    render()
    await screen.findByRole('checkbox', { name: 'Session folder, only build folders' })
    answer = { ok: false, error: 'Enter a whole number of days, from 1 to 3650.' }
    fireEvent.change(days(), { target: { value: '0' } })
    fireEvent.blur(days())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Enter a whole number of days, from 1 to 3650.')
    expect(alert.parentElement!.contains(days())).toBe(true)
    await waitFor(() => expect(days().value).toBe('14'))
    answer = { ok: true }
    fireEvent.change(days(), { target: { value: '7' } })
    fireEvent.blur(days())
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  test('Clean up begins a cleanup and says so; with nothing to delete there is nothing to begin', async () => {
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
    expect(time.parentElement!.textContent).toBe('Uses the delete options above. Last cleanup: 3h ago')
    cleanup()
    forgetRemembered()
    read = { ...read, last: { at, error: 'Could not clean the session session-1: EACCES: not allowed' } }
    render()
    expect(await screen.findByText('Could not clean the session session-1: EACCES: not allowed')).toBeTruthy()
  })

  test('a teammate who may not change it reads why, and nothing can be pressed', async () => {
    read = { ...read, whole: true, refused: 'Only @ann changes this.' }
    render()
    expect((await screen.findByRole('note')).textContent).toBe('Only @ann changes this.')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Entire session' }))
    fireEvent.click(screen.getByRole('button', { name: 'Clean up' }))
    expect([...sent('save'), ...sent('start')]).toEqual([])
    expect([days().disabled, months().disabled]).toEqual([true, true])
  })
})
