import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { Hand } from '../src/bridge.js'
import { openMenu } from '@openagt/util-ui-elements/testing'
import { HandPanel, shown } from './HandPanel.js'

afterEach(cleanup)

const HAND: Hand = {
  path: [0, 1],
  tag: 'a',
  words: true,
  said: 'Pay',
  css: 'color: red; padding: 4px',
  looks: { color: 'rgb(255, 0, 0)', 'background-color': 'rgba(0, 0, 0, 0)', 'font-size': '16px', 'font-weight': '600', 'text-align': 'start', padding: '4px', margin: '0px', 'border-radius': '0px', opacity: '1', 'border-top-style': 'none', 'border-top-width': '0px' },
  layers: ['Header', 'Link “Pay”'],
}

const panel = (onStyle = vi.fn(), more: { onLayer?: (path: number[]) => void; onClose?: () => void } = {}) => {
  render(<HandPanel what="a · Pay" hand={HAND} onStyle={onStyle} onLayer={more.onLayer ?? (() => {})} onClose={more.onClose ?? (() => {})} />)
  return screen.getByRole('complementary', { name: 'a · Pay: its look' })
}

describe("the panel of an element picked on a board", () => {
  test('Properties show how the board draws it now, and each sets one property of its own CSS, the others kept', async () => {
    Element.prototype.getAnimations ??= () => []
    const onStyle = vi.fn()
    const shown = panel(onStyle)
    const field = (name: string) => within(shown).getByRole('textbox', { name }) as HTMLInputElement
    expect([field('Colour').value, field('Fill').value, field('Size').value, field('Padding').value, field('Opacity').value]).toEqual(['#ff0000', 'rgba(0, 0, 0, 0)', '16px', '4px', '1'])
    expect(within(shown).getByRole('button', { name: 'Weight' }).textContent, 'the weight the board draws').toBe('Semibold')
    expect(within(shown).getByRole('radio', { name: 'Left' }).getAttribute('aria-checked'), 'words that start at the start').toBe('true')
    // Each align pick is named in the dashboard's own tooltip, never the browser's.
    expect(shown.querySelector('[title]')).toBeNull()
    fireEvent.focus(within(shown).getByRole('radio', { name: 'Centre' }))
    expect((await screen.findByRole('tooltip')).textContent).toBe('Centre')
    fireEvent.blur(within(shown).getByRole('radio', { name: 'Centre' }))

    fireEvent.change(field('Size'), { target: { value: '20px' } })
    expect(onStyle, 'not while it is typed').not.toHaveBeenCalled()
    fireEvent.blur(field('Size'))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; font-size: 20px')
    fireEvent.change(field('Colour'), { target: { value: '#00f' } })
    fireEvent.keyDown(field('Colour'), { key: 'Enter' })
    expect(onStyle).toHaveBeenLastCalledWith('color: #00f; padding: 4px')
    fireEvent.change(screen.getByLabelText('Fill, by its well'), { target: { value: '#16a34a' } })
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; background-color: #16a34a')
    fireEvent.click(within(shown).getByRole('radio', { name: 'Centre' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; text-align: center')
    fireEvent.change(screen.getByLabelText('Opacity, by its slider'), { target: { value: '40' } })
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; opacity: 0.4')
    await openMenu(within(shown).getByRole('button', { name: 'Weight' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Extra bold' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; font-weight: 800')
    await openMenu(within(shown).getByRole('button', { name: 'Text style' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Heading 1' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; font-size: 48px; font-weight: 700; line-height: 1.1')
    // A border picked where it has none: one pixel wide.
    await openMenu(within(shown).getByRole('button', { name: 'Border' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Dashed' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; border-style: dashed; border-width: 1px')
    // Emptied, the property is taken away; left as it was, nothing is set.
    fireEvent.change(field('Padding'), { target: { value: '' } })
    fireEvent.blur(field('Padding'))
    expect(onStyle).toHaveBeenLastCalledWith('color: red')
    const calls = onStyle.mock.calls.length
    fireEvent.blur(field('Margin'))
    fireEvent.change(field('Margin'), { target: { value: '9px' } })
    fireEvent.keyDown(field('Margin'), { key: 'Escape' })
    fireEvent.blur(field('Margin'))
    expect(onStyle).toHaveBeenCalledTimes(calls)
  })

  test('the layers that hold the element, each a press that picks it; ✕ closes the panel', () => {
    const onLayer = vi.fn()
    const onClose = vi.fn()
    const shown = panel(vi.fn(), { onLayer, onClose })
    const layers = within(within(shown).getByRole('list', { name: 'Layers' })).getAllByRole('button')
    expect(layers.map(each => each.textContent)).toEqual(['Header', 'Link “Pay”'])
    expect(layers[1]!.getAttribute('aria-current'), 'the element itself').toBe('true')
    fireEvent.click(layers[0]!)
    expect(onLayer).toHaveBeenCalledWith([0])
    fireEvent.click(within(shown).getByRole('button', { name: 'Close the properties' }))
    expect(onClose).toHaveBeenCalled()
  })

  test("Code shows the element's own CSS, a declaration a line, and Apply sets all of it", () => {
    const onStyle = vi.fn()
    const { rerender } = render(<HandPanel what="a · Pay" hand={HAND} onStyle={onStyle} onLayer={() => {}} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Code' }))
    const code = screen.getByRole('textbox', { name: "The element's CSS" }) as HTMLTextAreaElement
    const apply = screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement
    expect(code.value).toBe('color: red;\npadding: 4px;')
    expect(apply.disabled, 'nothing changed yet').toBe(true)
    fireEvent.change(code, { target: { value: 'color: red;\n  border: 1px solid;;\nnot css' } })
    expect(apply.disabled).toBe(false)
    fireEvent.click(apply)
    expect(onStyle).toHaveBeenCalledWith('color: red; border: 1px solid')
    // Another element picked: its CSS, not what was typed for the last one.
    rerender(<HandPanel what="h1 · Orders" hand={{ ...HAND, path: [0, 0], tag: 'h1', css: '' }} onStyle={onStyle} onLayer={() => {}} onClose={() => {}} />)
    expect((screen.getByRole('textbox', { name: "The element's CSS" }) as HTMLTextAreaElement).value).toBe('')
    expect(screen.getByText('<h1>')).toBeTruthy()
  })
})

describe('a value in the panel, as a person reads it', () => {
  test('a font by its first family, a length to a tenth of a pixel; other values as they are', () => {
    expect(shown('font-family', '"IBM Plex Sans", ui-sans-serif, system-ui')).toBe('IBM Plex Sans')
    expect(shown('height', '37.6953px')).toBe('37.7px')
    expect(shown('margin', '0px 0px 18px')).toBe('0px 0px 18px')
    expect(shown('letter-spacing', '-0.52px')).toBe('-0.5px')
    expect(shown('color', 'rgb(28, 25, 23)')).toBe('rgb(28, 25, 23)')
  })

  test('a long length shows rounded, and leaving its field without typing writes nothing', () => {
    const onStyle = vi.fn()
    render(<HandPanel what="a · Pay" hand={{ ...HAND, looks: { ...HAND.looks, height: '37.6953px' } }} onStyle={onStyle} onLayer={() => {}} onClose={() => {}} />)
    const height = screen.getByRole('textbox', { name: 'Height' }) as HTMLInputElement
    expect(height.value).toBe('37.7px')
    fireEvent.blur(height)
    expect(onStyle).not.toHaveBeenCalled()
  })
})
