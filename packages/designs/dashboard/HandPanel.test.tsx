import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { Hand } from '../src/bridge.js'
import { HandPanel } from './HandPanel.js'

afterEach(cleanup)

const HAND: Hand = {
  path: [0, 1],
  tag: 'a',
  words: true,
  said: 'Pay',
  css: 'color: red; padding: 4px',
  looks: { color: 'rgb(255, 0, 0)', 'background-color': 'rgba(0, 0, 0, 0)', 'font-size': '16px', 'font-weight': '600', 'text-align': 'start', padding: '4px', margin: '0px', 'border-radius': '0px', opacity: '1' },
}

describe("the panel of an element picked on a board", () => {
  test('Properties show how the board draws it now, and each sets one property of its own CSS, the others kept', () => {
    const onStyle = vi.fn()
    render(<HandPanel what="a · Pay" hand={HAND} onStyle={onStyle} />)
    const panel = screen.getByRole('complementary', { name: 'a · Pay: its look' })
    const field = (name: string) => within(panel).getByRole('textbox', { name }) as HTMLInputElement
    expect([field('Colour').value, field('Fill').value, field('Size').value, field('Padding').value, field('Opacity').value]).toEqual(['#ff0000', 'rgba(0, 0, 0, 0)', '16px', '4px', '1'])
    expect(within(panel).getByRole('radio', { name: '600' }).getAttribute('aria-checked')).toBe('true')
    expect(within(panel).getByRole('radio', { name: 'Left' }).getAttribute('aria-checked'), 'words that start at the start').toBe('true')

    fireEvent.change(field('Size'), { target: { value: '20px' } })
    expect(onStyle, 'not while it is typed').not.toHaveBeenCalled()
    fireEvent.blur(field('Size'))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; font-size: 20px')
    fireEvent.change(field('Colour'), { target: { value: '#00f' } })
    fireEvent.keyDown(field('Colour'), { key: 'Enter' })
    expect(onStyle).toHaveBeenLastCalledWith('color: #00f; padding: 4px')
    fireEvent.change(screen.getByLabelText('Fill, by its well'), { target: { value: '#16a34a' } })
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; background-color: #16a34a')
    fireEvent.click(within(panel).getByRole('radio', { name: 'Centre' }))
    expect(onStyle).toHaveBeenLastCalledWith('color: red; padding: 4px; text-align: center')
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
    expect(within(panel).getByText('Double-click its words to type over them.')).toBeTruthy()
  })

  test("Code shows the element's own CSS, a declaration a line, and Apply sets all of it", () => {
    const onStyle = vi.fn()
    const { rerender } = render(<HandPanel what="a · Pay" hand={HAND} onStyle={onStyle} />)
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
    rerender(<HandPanel what="h1 · Orders" hand={{ ...HAND, path: [0, 0], tag: 'h1', css: '' }} onStyle={onStyle} />)
    expect((screen.getByRole('textbox', { name: "The element's CSS" }) as HTMLTextAreaElement).value).toBe('')
    expect(screen.getByText('<h1>')).toBeTruthy()
  })
})
