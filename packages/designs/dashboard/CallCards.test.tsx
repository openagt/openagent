import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { DesignCallCards, isLookPicture } from './CallCards.js'
import { designsHost, listed } from './test-host.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('a design’s card in the chat', () => {
  test('under the step that put its design.json: its title, how far it is written, and Open in Designs', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options' }, { written: { 'today.html': 's1' } })
    const host = designsHost(name => (name === 'design' ? design : null))
    renderWithHost(<DesignCallCards projectId="p" agentId="run-1" working calls={[{ command: "designs put 2026-12-11_cart/design.json <<'EOF'" }]} />, host)
    expect(await screen.findByText('Cart page options')).toBeTruthy()
    expect(screen.getByText('Design · 1 of 2 boards · writing A')).toBeTruthy()
    fireEvent.click(screen.getByRole('link'))
    expect(host.openPage).toHaveBeenCalledWith('designs', ['2026-12-11_cart'], 'p')
  })

  test('none under a step that only put boards', () => {
    const { container } = renderWithHost(<DesignCallCards projectId="p" agentId="run-1" working={false} calls={[{ command: 'designs put 2026-12-11_cart/a.html < a.html' }]} />, designsHost(() => null))
    expect(container.textContent).toBe('')
  })

  test('the pictures `designs look` draws are the agent’s alone: the chat leaves them out, and no other', () => {
    expect(isLookPicture('/tmp/run/designs-look-2026-12-11_cart-Ab12cd/a.png')).toBe(true)
    expect(isLookPicture('designs-look-2026-12-11_cart-Ab12cd/phone-a.png')).toBe(true)
    expect(isLookPicture('/tmp/run/designs-get-2026-12-11_cart-Ab12cd/a.png')).toBe(false)
    expect(isLookPicture('/repo/docs/designs-look.png')).toBe(false)
    expect(isLookPicture('/tmp/shots/page.png')).toBe(false)
  })
})
