import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, openMenu, renderWithHost } from '@openagt/ui/module/testing'
import type { UiComposerControlProps, UiControlSaid } from '@openagt/sessions/parts'
import { GearMenu, gear, linePress, loadingLines, openSetupLine, setupLine } from '@openagt/sessions/parts/testing'
import type { SessionOptions } from '@openagt/sessions'
import type { AccountsRead } from './calls.js'
import { AccountControl } from './AccountControl.js'

// The GitHub account a session works as, a line of the gear's menu under the message box
// (`composer.control` at `setup`), its module's calls as a test answers them: in the launcher the
// account this session works as, in a session the one its record keeps, in a profile's editor the
// profile's.

const ACCOUNTS: AccountsRead = {
  host: 'github.com',
  name: 'GitHub',
  requestWord: 'pull request',
  logo: '<svg/>',
  tool: 'gh',
  installed: true,
  accounts: [
    { login: 'octo', forSessions: true, ok: true, avatar: 'https://avatars.example/octo' },
    { login: 'octo-agent', forSessions: false, ok: true, avatar: '' },
  ],
  others: [],
  projects: ['shop'],
}

let accounts: AccountsRead = ACCOUNTS
let onGithub = true
const call = vi.fn(async (_projectId: string, name: string, _input: object): Promise<ModuleCallResult> => {
  if (name === 'accounts') return { ok: true, output: accounts }
  if (name === 'where') return { ok: true, output: { project: true, github: onGithub } }
  if (name === 'login') return { ok: true, output: { ok: true, code: 'ABCD-1234', url: 'https://github.com/login/device' } }
  if (name === 'stopLogin') return { ok: true, output: { ok: true } }
  return { ok: false, error: `no ${name} here` }
})
const host = fakeHost('@openagt/github', { call })

beforeEach(() => {
  accounts = ACCOUNTS
  onGithub = true
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  call.mockClear()
})

/** The control in the gear, as a box draws it (a line is drawn only inside the gear's open menu): what it says of itself is kept in `told`. */
function renderControl(over: Partial<UiComposerControlProps> = {}) {
  const told: { said?: UiControlSaid | undefined } = {}
  const onChange = vi.fn()
  const props: UiComposerControlProps = { in: 'launcher', projectId: 'p1', options: {}, defaults: {}, onChange, busy: false, say: said => void (told.said = said), ...over }
  const view = renderWithHost(<GearMenu lines={<AccountControl {...props} />} />, host)
  return { told, onChange, props, ...view }
}

/** A line's words as a screen reader hears them: without the account's picture, or the letter in its place. */
const heard = (line: HTMLElement): string => {
  const copy = line.cloneNode(true) as HTMLElement
  for (const hidden of copy.querySelectorAll('[aria-hidden]')) hidden.remove()
  return copy.textContent ?? ''
}

describe("the launcher's account", () => {
  test("the account of the profile it starts on, else the first one, until another is picked: a pick is this session's alone (#3072)", async () => {
    const { told, onChange, rerender, props } = renderControl()
    const line = await openSetupLine('GitHub account')
    expect(heard(line)).toBe('GitHub account: @octo')
    expect(line.querySelector('img')?.getAttribute('src')).toBe('https://avatars.example/octo')
    expect(told.said).toEqual({ words: '@octo' })
    expect(screen.getByText('GitHub account for this session')).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: '@octo-agent' }))
    expect(onChange).toHaveBeenLastCalledWith({ github: { account: 'octo-agent' } })
    // Nothing is saved: the module's server is only read.
    expect(new Set(call.mock.calls.map(([, name]) => name))).toEqual(new Set(['accounts', 'where']))
    const again = (over: Partial<UiComposerControlProps>) => rerender(<GearMenu lines={<AccountControl {...props} {...over} />} />)
    again({ options: { github: { account: 'octo-agent' } } })
    await waitFor(() => expect(told.said).toEqual({ words: '@octo-agent' }))
    again({ defaults: { github: { account: 'octo-agent' } } })
    await waitFor(() => expect(told.said).toEqual({ words: '@octo-agent' }))
    again({ options: { github: { account: 'octo' } }, defaults: { github: { account: 'octo-agent' } } })
    await waitFor(() => expect(told.said).toEqual({ words: '@octo' }))
    // Not drawn, nor said, before what the session starts with is known.
    const { defaults: _known, ...unread } = props
    rerender(<GearMenu lines={<AccountControl {...unread} />} />)
    await waitFor(() => expect(told.said).toBeUndefined())
  })

  test('a default the computer no longer has gives way to the account a session works as', async () => {
    const { told } = renderControl({ defaults: { github: { account: 'gone' } } })
    expect(heard(await setupLine('GitHub account'))).toBe('GitHub account: @octo')
    await waitFor(() => expect(told.said).toEqual({ words: '@octo' }))
  })

  test("no account: the line says so, as a warning, and its press opens the dialog that adds one; gh not installed says that", async () => {
    accounts = { ...ACCOUNTS, accounts: [] }
    const { told, unmount } = renderControl()
    const line = await setupLine('GitHub account')
    expect(heard(line)).toBe('GitHub account: Add one…')
    expect(told.said).toEqual({ words: 'no GitHub account', warn: true })
    const press = await linePress('GitHub account')
    expect(press.getAttribute('aria-haspopup')).toBeNull()
    fireEvent.click(press)
    expect(await screen.findByRole('dialog', { name: 'Add a GitHub account' })).toBeTruthy()
    unmount()
    forgetRemembered()
    accounts = { ...ACCOUNTS, installed: false, accounts: [] }
    const missingTool = renderControl()
    expect(heard(await setupLine('GitHub account'))).toBe('GitHub account: gh not installed')
    expect(missingTool.told.said).toEqual({ words: 'gh not installed', warn: true })
  })

  test('loading until it is known whether the project is on GitHub (#3147); one that is not has no line, and nothing is said of it', async () => {
    onGithub = false
    const { told } = renderControl()
    expect(loadingLines()).toEqual(['GitHub account'])
    await openMenu(gear())
    await waitFor(() => expect(screen.queryByText(/GitHub account/)).toBeNull())
    expect(call).toHaveBeenCalledWith('p1', 'where', {})
    expect(told.said).toBeUndefined()
  })
})

describe("a session's account", () => {
  test('the account its record keeps, said and not offered; a record that kept none says so', async () => {
    const { told, unmount } = renderControl({ in: 'session', sessionId: 'session-1', options: { github: { account: 'octo-agent' } } })
    expect(heard(await setupLine('GitHub account'))).toBe('GitHub account: @octo-agent. This session works as @octo-agent on GitHub')
    expect(told.said).toEqual({ words: '@octo-agent' })
    unmount()
    const none = renderControl({ in: 'session', sessionId: 'session-1', options: {} })
    expect(heard(await setupLine('GitHub account'))).toBe('GitHub account: Not recorded. This project is on GitHub')
    expect(none.told.said).toBeUndefined()
  })
})

describe("a profile's account", () => {
  test("not picked until one is, saying whose holds meanwhile; a pick is the profile's, not picked removes it again; one the computer no longer has stays named", async () => {
    const onChange = vi.fn<(options: SessionOptions) => void>()
    const { told, rerender, props } = renderControl({ in: 'profile', defaults: { github: { account: 'octo-agent' } }, onChange })
    expect(heard(await openSetupLine('GitHub account'))).toBe('GitHub account: @octo-agent')
    expect(told.said).toEqual({ words: '@octo-agent' })
    expect(screen.getByText('GitHub account for this agent profile')).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Not picked: @octo-agent' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: '@octo' }))
    expect(onChange).toHaveBeenLastCalledWith({ github: { account: 'octo' } })
    // The pick shuts the menu; it opens again once it has.
    await waitFor(() => expect(screen.queryAllByRole('menuitem')).toEqual([]))
    const named = { ...props, options: { github: { account: 'gone', prBase: 'main' } } }
    rerender(<GearMenu lines={<AccountControl {...named} />} />)
    expect(heard(await openSetupLine('GitHub account'))).toBe('GitHub account: @gone')
    expect(told.said).toEqual({ words: '@gone' })
    expect(screen.getByRole('menuitem', { name: '@gone' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Not picked: @octo-agent' }))
    expect(onChange).toHaveBeenLastCalledWith({ github: { prBase: 'main' } })
  })
})
