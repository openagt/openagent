import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { openMenu } from '@openagt/util-ui-elements/testing'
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

  test('a box with no words of its own: its fill, its border and how round its corners are, each set on its own CSS; nothing for words', async () => {
    Element.prototype.getAnimations ??= () => []
    const card: Hand = { ...HAND, tag: 'section', words: false, css: 'padding: 8px', looks: { 'background-color': 'rgba(0, 0, 0, 0)', 'border-top-style': 'none', 'border-top-width': '0px', 'border-top-color': 'rgb(0, 0, 0)', 'border-radius': '6px' } }
    const { bar: shown, onStyle } = bar(card)
    expect(within(shown).getAllByRole('button').map(each => each.getAttribute('aria-label'))).toEqual(['Border', 'Corner radius', 'Comment', 'Properties'])
    fireEvent.change(within(shown).getByLabelText('Fill'), { target: { value: '#fde68a' } })
    expect(onStyle).toHaveBeenLastCalledWith('padding: 8px; background-color: #fde68a')
    // An edge with no width yet is drawn one pixel wide. Its colour is asked once there is an edge.
    expect(within(shown).queryByLabelText('Border colour')).toBeNull()
    await openMenu(within(shown).getByRole('button', { name: 'Border' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Dashed' }))
    expect(onStyle).toHaveBeenLastCalledWith('padding: 8px; border-style: dashed; border-width: 1px')
    expect(within(shown).getByRole('button', { name: 'Corner radius' }).textContent).toBe('6')
    await openMenu(within(shown).getByRole('button', { name: 'Corner radius' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Full' }))
    expect(onStyle).toHaveBeenLastCalledWith('padding: 8px; border-radius: 999px')
  })

  test('a box with words, a button: its words and its box, short: no align, and a link’s address on a link alone', async () => {
    Element.prototype.getAnimations ??= () => []
    const button: Hand = { ...HAND, tag: 'button', css: '', looks: { ...HAND.looks, 'background-color': 'rgb(22, 163, 74)', 'border-top-style': 'solid', 'border-top-width': '2px', 'border-top-color': 'rgb(0, 0, 255)', 'border-radius': '8px' } }
    const { bar: shown, onStyle } = bar(button)
    expect(within(shown).getAllByRole('button').map(each => each.getAttribute('aria-label'))).toEqual(['Text style', 'Size', 'Bold', 'Italic', 'Underline', 'Border', 'Corner radius', 'Comment', 'Properties'])
    expect((within(shown).getByLabelText('Fill') as HTMLInputElement).value).toBe('#16a34a')
    fireEvent.change(within(shown).getByLabelText('Border colour'), { target: { value: '#ff0000' } })
    expect(onStyle).toHaveBeenLastCalledWith('border-color: #ff0000')
    await openMenu(within(shown).getByRole('button', { name: 'Border' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'None' }))
    expect(onStyle).toHaveBeenLastCalledWith('border-style: none')
    cleanup()
    const { bar: link } = bar({ ...button, tag: 'a', href: '#buy' })
    expect(within(link).getByRole('button', { name: 'Link' })).toBeTruthy()
    // Plain words, filled and edged by nothing, keep the bar of words alone.
    cleanup()
    const { bar: plain } = bar({ ...HAND, looks: { ...HAND.looks, 'background-color': 'rgba(0, 0, 0, 0)', 'border-top-style': 'solid', 'border-top-width': '0px' } })
    expect(within(plain).queryByLabelText('Fill')).toBeNull()
    expect(within(plain).getByRole('button', { name: 'Align' })).toBeTruthy()
  })

  test('with the panel open, or on what is not edited, it is the bubble and Properties alone', () => {
    const { bar: shown } = bar(HAND, true)
    expect(within(shown).getAllByRole('button').map(each => each.getAttribute('aria-label'))).toEqual(['Comment', 'Properties'])
    cleanup()
    const { bar: bare } = bar(null)
    expect(within(bare).getAllByRole('button').map(each => each.getAttribute('aria-label'))).toEqual(['Comment'])
  })
})
