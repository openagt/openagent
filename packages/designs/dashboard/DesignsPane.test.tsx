import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { DesignsPane } from './DesignsPane.js'
import { designsHost, listed } from './test-host.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const context = { files: new Set<string>(), toggle: () => {} }

describe('the Designs tab beside a session', () => {
  test('says so while the session has made no design', async () => {
    renderWithHost(<DesignsPane projectId="p" agentId="run-1" context={context} />, designsHost(name => (name === 'session' ? [] : null)))
    expect(await screen.findByText(/This session has made no design yet/)).toBeTruthy()
  })

  test('with no design yet and its agent at work, a grey board says one shows here as it is written, its words alive', async () => {
    const host = designsHost(name => (name === 'session' ? [] : null), [{ id: 'run-1', status: 'running', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }])
    renderWithHost(<DesignsPane projectId="p" agentId="run-1" context={context} />, host)
    const waiting = await screen.findByText('Waiting for a design…')
    expect(waiting.getAttribute('role')).toBe('status')
    expect(waiting.className).toContain('text-shimmer')
    expect(document.querySelector('[data-no-design-yet]')!.textContent).toContain('One shows here board by board, as its agent writes it.')
    expect(screen.queryByText(/Ask its agent for a mock/)).toBeNull()
  })

  test('on a project’s own page, it leads to the Designs page', () => {
    const host = designsHost(() => null)
    renderWithHost(<DesignsPane projectId="p" context={context} />, host)
    fireEvent.click(screen.getByRole('button', { name: 'Open Designs' }))
    expect(host.openPage).toHaveBeenCalledWith('designs', [], 'p')
  })

  test('reads the designs the session made', async () => {
    const host = designsHost(name => (name === 'session' ? [listed('2026-12-11_cart', { title: 'Cart', session: 'run-1' })] : null))
    renderWithHost(<DesignsPane projectId="p" agentId="run-1" context={context} />, host)
    expect(await screen.findByRole('application', { name: /Cart: its boards on a canvas/ })).toBeTruthy()
    expect(host.call).toHaveBeenCalledWith('p', 'session', { agentId: 'run-1' })
  })
})
