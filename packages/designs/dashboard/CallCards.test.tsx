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

  test("under a folded turn's answer, a card for each design the turn made or changed: one whose boards alone it put too", async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options' }, { written: { 'today.html': 's1' } })
    renderWithHost(<DesignCallCards projectId="p" agentId="run-1" working={false} answer calls={[{ command: 'designs put 2026-12-11_cart/a.html < a.html' }, { command: 'designs look 2026-12-11_cart' }]} />, designsHost(name => (name === 'design' ? design : null)))
    expect(await screen.findByText('Cart page options')).toBeTruthy()
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  test('a design the turn going on puts opens the Designs tab beside the chat, once for each design; one put in a turn before opens nothing', () => {
    const host = designsHost(() => null)
    const calls = [{ command: 'designs put 2026-12-12_shop/design.json < d.json' }]
    const { rerender } = renderWithHost(<DesignCallCards projectId="p" agentId="run-2" working calls={calls} />, host)
    expect(host.openPane).not.toHaveBeenCalled()
    rerender(<DesignCallCards projectId="p" agentId="run-2" working live calls={calls} />)
    expect(host.openPane.mock.calls).toEqual([['p', 'run-2', 'designs']])
    // Its next board, or its card drawn again under the turn's answer, opens nothing more: a tab closed meanwhile stays closed.
    rerender(<DesignCallCards projectId="p" agentId="run-2" working live calls={[...calls, { command: 'designs put 2026-12-12_shop/a.html < a.html' }]} />)
    cleanup()
    renderWithHost(<DesignCallCards projectId="p" agentId="run-2" working={false} answer calls={calls} />, host)
    expect(host.openPane).toHaveBeenCalledTimes(1)
    // Another design of the turn opens it again.
    renderWithHost(<DesignCallCards projectId="p" agentId="run-2" working live calls={[{ command: 'designs put 2026-12-12_blog/b.html < b.html' }]} />, host)
    expect(host.openPane).toHaveBeenCalledTimes(2)
  })
})
