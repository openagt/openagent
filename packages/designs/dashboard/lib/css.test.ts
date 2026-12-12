import { describe, expect, test } from 'vitest'
import { cssLines, cssOf, declarationsOf, hexOf, withProperty } from './css.js'

describe("an element's own CSS", () => {
  test('is read into its declarations, a `;` in a string or in brackets being no end of one', () => {
    expect(declarationsOf('color: red; Padding : 4px 8px ;; background: url("data:image/png;base64,AA;") no-repeat; content: "a;b"; broken; : x')).toEqual([
      ['color', 'red'],
      ['padding', '4px 8px'],
      ['background', 'url("data:image/png;base64,AA;") no-repeat'],
      ['content', '"a;b"'],
    ])
    expect(declarationsOf('mask: url(data:image/svg+xml;utf8,x) center; color: red')).toEqual([
      ['mask', 'url(data:image/svg+xml;utf8,x) center'],
      ['color', 'red'],
    ])
    expect(cssOf(declarationsOf(' color:red;padding:0 '))).toBe('color: red; padding: 0')
    expect(cssLines('color:red;padding:0')).toBe('color: red;\npadding: 0;')
    expect(cssLines('')).toBe('')
  })

  test('one property is set where it stood, else last, and an empty value takes it away', () => {
    expect(withProperty('color: red; padding: 4px', 'color', ' blue ')).toBe('color: blue; padding: 4px')
    expect(withProperty('color: red', 'font-size', '18px')).toBe('color: red; font-size: 18px')
    expect(withProperty('color: red; padding: 4px', 'color', '')).toBe('padding: 4px')
    expect(withProperty('', 'opacity', '0.5')).toBe('opacity: 0.5')
  })

  test("a colour the page draws is given to a colour well as #rrggbb, one with see-through in it is not", () => {
    expect(hexOf('rgb(22, 163, 74)')).toBe('#16a34a')
    expect(hexOf('rgba(0, 0, 0, 1)')).toBe('#000000')
    expect(hexOf('rgb(255 255 255 / 100%)')).toBe('#ffffff')
    expect(hexOf('#16A34A')).toBe('#16a34a')
    expect(hexOf('rgba(0, 0, 0, 0)')).toBeUndefined()
    expect(hexOf('transparent')).toBeUndefined()
  })
})
