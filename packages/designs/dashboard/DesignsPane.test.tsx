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
    renderWithHost(<DesignsPane projectId="p" agentId="run-1" context={context} />, designsHost(name => (name === 'session' ? { from: 'checkout', designs: [] } : null)))
    expect(await screen.findByText(/This session has made no design yet/)).toBeTruthy()
  })

  test('on a project’s own page, it leads to the Designs page', () => {
    const host = designsHost(() => null)
    renderWithHost(<DesignsPane projectId="p" context={context} />, host)
    fireEvent.click(screen.getByRole('button', { name: 'Open Designs' }))
    expect(host.openPage).toHaveBeenCalledWith('designs', [], 'p')
  })

  test('reads the session’s designs, in its checkout', async () => {
    const host = designsHost(name => (name === 'session' ? { from: 'checkout', designs: [listed('2026-12-11_cart', { title: 'Cart' }, { from: 'checkout', session: 'run-1' })] } : null))
    renderWithHost(<DesignsPane projectId="p" agentId="run-1" context={context} />, host)
    expect(await screen.findByRole('application', { name: /Cart: its boards on a canvas/ })).toBeTruthy()
    expect(host.call).toHaveBeenCalledWith('p', 'session', { agentId: 'run-1' })
  })
})
