import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { openMenu } from '@openagt/ui/module/testing'
import type { Hand } from '../src/bridge.js'
import { ElementBar } from './ElementBar.js'

afterEach(cleanup)

const HAND: Hand = {
  path: [0, 1],
  tag: 'h1',
  words: true,
  said: 'Bean There',
  css: 'color: red',
  looks: { color: 'rgb(255, 0, 0)', 'font-size': '48px', 'font-weight': '700', 'font-style': 'normal', 'text-decoration-line': 'none', 'text-align': 'center' },
  layers: ['Header', 'Heading “Bean There”'],
}

function bar(hand: Hand | null = HAND, panel = false) {
  const on = { onStyle: vi.fn(), onLink: vi.fn(), onComment: vi.fn(), onPanel: vi.fn() }
  render(<ElementBar what="h1 · Bean There" hand={hand ?? undefined} panel={panel} style={{ left: 0, top: 0 }} {...on} />)
  return { ...on, bar: screen.getByRole('toolbar', { name: 'h1 · Bean There: what to do' }) }
}

describe('the bar over an element picked', () => {
  test('a heading that looks like none of the styles is named by its tag, never "Custom"', () => {
    const { bar: shown } = bar({ ...HAND, looks: { ...HAND.looks, 'font-size': '76px', 'font-weight': '500' } })
    expect(within(shown).getByRole('button', { name: 'Text style' }).textContent).toBe('Heading 1')
  })

  test('its words: style and size as the board draws them, bold, italic, underline, colour and align, each set on its own CSS', async () => {
    Element.prototype.getAnimations ??= () => []
    const { bar: shown, onStyle, onPanel, onComment } = bar()
    expect(within(shown).getByRole('button', { name: 'Text style' }).textContent).toContain('Heading 1')
    expect(within(shown).getByRole('button', { name: 'Size' }).textContent).toContain('48')
    expect(within(shown).getByRole('button', { name: 'Bold' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(shown).getByRole('button', { name: 'Bold' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; font-weight: 400')
    fireEvent.click(within(shown).getByRole('button', { name: 'Italic' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; font-style: italic')
    fireEvent.click(within(shown).getByRole('button', { name: 'Underline' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; text-decoration: underline')
    fireEvent.change(within(shown).getByLabelText('Colour'), { target: { value: '#00ff00' } })
    expect(onStyle).toHaveBeenLastCalledWith('color: #00ff00')
    await openMenu(within(shown).getByRole('button', { name: 'Size' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '24' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; font-size: 24px')
    await openMenu(within(shown).getByRole('button', { name: 'Align' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Right' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; text-align: right')
    // Not a link: no address to change.
    expect((within(shown).getByRole('button', { name: 'Link' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(shown).getByRole('button', { name: 'Comment' }))
    expect(onComment).toHaveBeenCalled()
    fireEvent.click(within(shown).getByRole('button', { name: 'Properties' }))
    expect(onPanel).toHaveBeenCalled()
  })

  test("a link's address is set from it", async () => {
    Element.prototype.getAnimations ??= () => []
    const { bar: shown, onLink } = bar({ ...HAND, tag: 'a', href: '#' })
    await openMenu(within(shown).getByRole('button', { name: 'Link' }))
    const field = await screen.findByRole('textbox', { name: "The link's address" })
    fireEvent.change(field, { target: { value: '#menu' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onLink).toHaveBeenCalledWith('#menu')
  })

  test('with the panel open, or on what is not edited, it is the bubble and Properties alone', () => {
    const { bar: shown } = bar(HAND, true)
    expect(within(shown).getAllByRole('button').map(each => each.getAttribute('aria-label'))).toEqual(['Comment', 'Properties'])
    cleanup()
    const { bar: bare } = bar(null)
    expect(within(bare).getAllByRole('button').map(each => each.getAttribute('aria-label'))).toEqual(['Comment'])
  })
})
