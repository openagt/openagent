import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, hoverTooltip, renderWithHost } from '@openagt/ui/module/testing'
import type { UiComposerControlProps } from '@openagt/sessions-ui/parts'
import { GearMenu, InBoxMenu, gear, loadingLines, openSetupLine, setupLine } from '@openagt/sessions-ui/parts/testing'
import { EditDefaults, ProfileControl } from './ProfileControl.js'

// The gear's Profile line, drawn in the shell's gear, its module's calls as a test answers them.

const DEFAULT = { id: 'default', name: 'Default', options: {} }
const REVIEWER = { id: 'reviewer', name: 'Reviewer', options: { skills: { project: 'none' } } }
const callComputer = vi.fn(async (name: string, _input: object): Promise<ModuleCallResult> => {
  if (name === 'profiles') return { ok: true, output: [DEFAULT, REVIEWER] }
  return { ok: false, error: `no ${name} here` }
})
const host = fakeHost('@openagt/profiles', { callComputer })
const say = vi.fn()

function draw(props: Partial<UiComposerControlProps>) {
  const all: UiComposerControlProps = { in: 'launcher', projectId: 'p1', options: {}, defaults: {}, onChange: () => {}, busy: false, say, ...props }
  return renderWithHost(<GearMenu lines={<ProfileControl {...all} />} />, host)
}

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
  callComputer.mockClear()
  say.mockClear()
  host.openSettings.mockClear()
})

describe("the launcher's Profile line", () => {
  test('Default until another is picked for this session, by name, said for the gear\'s hover; its list ticks it; nothing is saved for a later one (#3072); "Manage profiles…" opens Settings › Agent profiles', async () => {
    const onChange = vi.fn()
    const { rerender } = draw({ options: { publish: 'pr' }, onChange })
    expect((await setupLine('Agent profile')).textContent).toBe('Agent profile: DefaultEdit default choices (opens in a new tab)')
    expect(say).toHaveBeenLastCalledWith({ words: 'Agent profile Default' })
    await openSetupLine('Agent profile')
    const row = (name: RegExp) => screen.getByRole('menuitem', { name })
    expect(screen.getByText('Agent profile for this session')).toBeTruthy()
    // The tick at the row's end, on the picked one alone.
    expect(row(/^Default/).lastElementChild!.querySelector('.lucide-check')).not.toBeNull()
    expect(row(/^Reviewer/).querySelector('.lucide-check')).toBeNull()
    fireEvent.click(row(/^Reviewer/))
    expect(onChange).toHaveBeenLastCalledWith({ publish: 'pr', profiles: { profile: 'reviewer' } })
    expect(callComputer.mock.calls.every(([name]) => name === 'profiles')).toBe(true)
    rerender(<GearMenu lines={<ProfileControl in="launcher" projectId="p1" options={{ publish: 'pr', profiles: { profile: 'reviewer' } }} defaults={{}} onChange={onChange} busy={false} say={say} />} />)
    await waitFor(async () => expect((await setupLine('Agent profile')).textContent).toBe('Agent profile: ReviewerEdit default choices (opens in a new tab)'))
    expect(say).toHaveBeenLastCalledWith({ words: 'Agent profile Reviewer' })
    await openSetupLine('Agent profile')
    fireEvent.click(row(/^Default/))
    expect(onChange).toHaveBeenLastCalledWith({ publish: 'pr' })
    await openSetupLine('Agent profile')
    const manage = screen.getByRole('menuitem', { name: 'Manage agent profiles…' })
    expect(manage.getAttribute('href')).toBe('/settings/agent-profiles')
    fireEvent.click(manage)
    expect(host.openSettings).toHaveBeenCalledWith('agent-profiles')
  })

  test('loading until the profiles are read, with no pick (#3147); no line where they cannot be read', async () => {
    callComputer.mockImplementationOnce(() => new Promise(() => {}))
    draw({})
    fireEvent.click(gear())
    await waitFor(() => expect(gear().getAttribute('aria-expanded')).toBe('true'))
    expect(loadingLines()).toEqual(['Agent profile'])
    expect(screen.queryAllByRole('menuitem')).toEqual([])
    expect(say).not.toHaveBeenCalledWith(expect.objectContaining({ words: expect.any(String) }))
    cleanup()
    forgetRemembered()
    callComputer.mockImplementationOnce(async () => ({ ok: false, error: 'the profiles could not be read' }))
    draw({})
    await waitFor(() => expect(document.querySelector('[data-setup-line]')).toBeNull())
  })
})

describe("a session's Profile line, said and not offered", () => {
  test('the profile its record names, by its name, a line that opens no list, with what its hover says', async () => {
    draw({ in: 'session', agentId: 'a1', options: { profiles: { profile: 'reviewer' } } })
    const line = await setupLine('Agent profile')
    expect(line.querySelector('button')).toBeNull()
    expect(line.textContent).toBe('Agent profile: Reviewer. This session is on the agent profile Reviewer: its accounts, and the project skills it gets')
    const said = screen.getByText('Reviewer')
    expect((await hoverTooltip(said.closest('[tabindex]')!)).textContent).toBe('This session is on the agent profile Reviewer: its accounts, and the project skills it gets')
    expect(said.className.split(' ')).toContain('truncate')
  })

  test('a record that names no profile is on Default; one this computer lacks, by its id', async () => {
    const { rerender } = draw({ in: 'session', agentId: 'a1', options: {} })
    expect((await setupLine('Agent profile')).textContent).toMatch(/^Agent profile: Default\./)
    rerender(<GearMenu lines={<ProfileControl in="session" agentId="a1" options={{ profiles: { profile: 'elsewhere-made' } }} onChange={() => {}} busy={false} say={say} />} />)
    expect((await setupLine('Agent profile')).textContent).toMatch(/^Agent profile: elsewhere-made\./)
  })
})

test("among a profile's rows it draws nothing: a profile is on no profile", async () => {
  const { container } = renderWithHost(<ProfileControl in="profile" options={{}} onChange={() => {}} busy={false} say={say} />, host)
  expect(container.textContent).toBe('')
  expect(callComputer).not.toHaveBeenCalled()
})

test('"Edit default choices" stands after the launcher\'s pick: a link to Default in Settings › Agent profiles, in a tab of its own, so the message and the picks stay where they are (#3072); a session\'s line has none', async () => {
  const { rerender } = renderWithHost(<GearMenu lines={<ProfileControl in="session" options={{}} onChange={() => {}} busy={false} say={say} />} />, host)
  await setupLine('Agent profile')
  expect(screen.queryByRole('link', { name: /Edit default choices/ })).toBeNull()
  rerender(<GearMenu lines={<ProfileControl in="launcher" options={{}} onChange={() => {}} busy={false} say={say} />} />)
  const link = await screen.findByRole('link', { name: 'Edit default choices (opens in a new tab)' })
  expect((await setupLine('Agent profile')).contains(link)).toBe(true)
})

test('"Edit default choices" is a link to Default in Settings › Agent profiles, in a tab of its own, so the message and the picks stay where they are (#3072); a plain click shuts the menu, a Ctrl+click or a ⌘+click, which opens the tab behind the page, leaves it open (#3112)', () => {
  renderWithHost(
    <InBoxMenu>
      <EditDefaults />
    </InBoxMenu>,
    host,
  )
  const open = () => screen.getByRole('button', { name: 'Box menu' }).getAttribute('aria-expanded')
  const link = screen.getByRole('link', { name: 'Edit default choices (opens in a new tab)' })
  expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual(['/settings/agent-profiles#default', '_blank'])
  fireEvent.click(link, { ctrlKey: true })
  fireEvent.click(link, { metaKey: true })
  expect(open()).toBe('true')
  fireEvent.click(link)
  expect(open()).toBe('false')
  expect(host.openSettings).not.toHaveBeenCalled()
})
