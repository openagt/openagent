import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { DesignCallCards } from './CallCards.js'
import { designsHost, listed } from './test-host.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('a design’s card in the chat', () => {
  test('under the step that put its design.json: its title, how far it is written, and Open in Designs', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options' }, { from: 'checkout', session: 'run-1', written: { 'today.html': 's1' } })
    const host = designsHost(name => (name === 'design' ? design : null))
    renderWithHost(<DesignCallCards projectId="p" agentId="run-1" working calls={[{ command: "designs put designs/2026-12-11_cart/design.json <<'EOF'" }]} />, host)
    expect(await screen.findByText('Cart page options')).toBeTruthy()
    expect(screen.getByText('Design · 1 of 2 boards · writing A')).toBeTruthy()
    fireEvent.click(screen.getByRole('link'))
    expect(host.openPage).toHaveBeenCalledWith('designs', ['session', 'run-1', '2026-12-11_cart'], 'p')
  })

  test('none under a step that only put boards', () => {
    const { container } = renderWithHost(<DesignCallCards projectId="p" agentId="run-1" working={false} calls={[{ command: 'designs put designs/2026-12-11_cart/a.html < a.html' }]} />, designsHost(() => null))
    expect(container.textContent).toBe('')
  })
})
