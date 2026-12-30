import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, mountedOf, renderWithHost } from '@openagt/ui/module/testing'
import type { UiAccountConnectProps } from './parts/places.js'
import { connectFix, installFix } from './setup.js'

// The presses that fix what sessions' attention items say: an agent's install, and the press that gives it an
// account, a module's (account-rotation's), else the command a terminal logs it in with.

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

const CLAUDE_MISSING = { agent: 'claude-code', label: 'Claude Code', list: 'claude', ready: false, problem: '`claude` not found', fix: { kind: 'install', command: 'curl -fsSL https://claude.ai/install.sh | bash', problem: '`claude` not found' } }
const CODEX_OUT = { agent: 'codex', label: 'Codex', list: 'codex', ready: false, problem: '`codex` is not logged in.', fix: { kind: 'log-in', command: 'codex login', problem: '`codex` is not logged in.' } }

function hostAnswering(answers: Record<string, unknown>) {
  const callComputer = vi.fn(async (name: string, _input: object): Promise<ModuleCallResult> => (name in answers ? { ok: true, output: answers[name] } : { ok: false, error: `no ${name}` }))
  return { host: fakeHost('@openagt/sessions', { callComputer }), callComputer }
}

describe('the fixes of the coding agents’ items', () => {
  test('an item about the run to start installs the agent it names, with the command its package declared', async () => {
    const { host, callComputer } = hostAnswering({ install: { ok: true } })
    expect(await installFix.run!(host, { item: 'agent:claude-code' })).toEqual({ ok: true })
    expect(callComputer).toHaveBeenCalledWith('install', { agent: 'claude-code' })
    expect((await installFix.run!(host, { item: 'connect' })).ok).toBe(false)
  })

  test('the item about this computer opens a window with each agent’s press, the first the primary: an agent not installed installs, one installed gets an account', async () => {
    const { host } = hostAnswering({ states: [CLAUDE_MISSING, CODEX_OUT] })
    const Dialog = connectFix.Dialog!
    renderWithHost(<Dialog on={{ item: 'connect' }} onDone={() => {}} />, host, connecting())
    const window = await screen.findByRole('dialog', { name: 'Connect a coding agent' })
    expect(await within(window).findByRole('button', { name: 'Install Claude Code' })).toBeTruthy()
    expect(within(window).getByText('curl -fsSL https://claude.ai/install.sh | bash')).toBeTruthy()
    expect(within(window).getByRole('button', { name: 'Connect codex' }).dataset['primary']).toBe('false')
  })

  test('with no module adding accounts, the window says the command that logs each installed agent in', async () => {
    const { host } = hostAnswering({ states: [{ ...CLAUDE_MISSING, ready: true, fix: undefined }, CODEX_OUT] })
    const Dialog = connectFix.Dialog!
    renderWithHost(<Dialog on={{ item: 'agent:codex' }} onDone={() => {}} />, host)
    const window = await screen.findByRole('dialog', { name: 'Connect a coding agent' })
    expect(await within(window).findByText(/Codex, in a terminal:/)).toBeTruthy()
    expect(within(window).getByText('codex login')).toBeTruthy()
  })

  test('an item about one agent’s login opens the module’s window its account is added in, at once, and is done as it closes', async () => {
    const { host } = hostAnswering({ states: [{ ...CLAUDE_MISSING, ready: true }, CODEX_OUT] })
    const Dialog = connectFix.Dialog!
    const onDone = vi.fn()
    renderWithHost(<Dialog on={{ item: 'agent:codex' }} onDone={onDone} />, host, connecting())
    fireEvent.click(await screen.findByRole('button', { name: 'Close codex' }))
    expect(onDone).toHaveBeenCalledWith()
  })
})

/** A module that gives agents accounts, standing in for account-rotation: its press, or, opened at once, a window that closes. */
function connecting() {
  const Connect = ({ list, primary, open, onClosed }: UiAccountConnectProps) =>
    open ? (
      <button type="button" onClick={() => onClosed?.()}>{`Close ${list}`}</button>
    ) : (
      <button type="button" data-primary={primary === true}>{`Connect ${list}`}</button>
    )
  return mountedOf({ views: { 'accounts.connect': [{ place: 'accounts.connect', id: 'connect', View: Connect, package: '@openagt/account-rotation', projects: [], computer: true }] } })
}
