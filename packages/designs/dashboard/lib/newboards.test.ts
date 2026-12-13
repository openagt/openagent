import { describe, expect, test } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { showsIn, useNewBoards, wayTo } from './newboards.js'

const board = (file: string) => ({ file })

describe('the boards that came while the canvas is open', () => {
  test('none of those the design had when first read; each one added since, until it is seen; a deleted one is no news', () => {
    const { result, rerender } = renderHook(({ boards, key }) => useNewBoards(boards, key), { initialProps: { boards: [board('a.html'), board('b.html')], key: 'cart' } })
    expect(result.current.fresh).toEqual([])
    rerender({ boards: [board('a.html'), board('b.html'), board('c.html')], key: 'cart' })
    expect(result.current.fresh).toEqual(['c.html'])
    rerender({ boards: [board('a.html'), board('b.html'), board('c.html'), board('d.html')], key: 'cart' })
    expect(result.current.fresh).toEqual(['c.html', 'd.html'])
    act(() => result.current.seen(['c.html']))
    expect(result.current.fresh).toEqual(['d.html'])
    // Seen once, it is not news again; nor is one deleted, or one put back.
    rerender({ boards: [board('a.html'), board('c.html')], key: 'cart' })
    expect(result.current.fresh).toEqual([])
    rerender({ boards: [board('a.html'), board('b.html'), board('c.html'), board('d.html')], key: 'cart' })
    expect(result.current.fresh).toEqual([])
  })

  test("a copy this page's person made is no news, whether the design is read before or after they are told of it", () => {
    const { result, rerender } = renderHook(({ boards }) => useNewBoards(boards, 'cart'), { initialProps: { boards: [board('a.html')] } })
    act(() => result.current.own('a-2.html'))
    rerender({ boards: [board('a.html'), board('a-2.html')] })
    expect(result.current.fresh).toEqual([])
    rerender({ boards: [board('a.html'), board('a-2.html'), board('a-3.html')] })
    expect(result.current.fresh).toEqual(['a-3.html'])
    act(() => result.current.own('a-3.html'))
    expect(result.current.fresh).toEqual([])
  })

  test('another design shown starts anew: its boards are not news', () => {
    const { result, rerender } = renderHook(({ boards, key }) => useNewBoards(boards, key), { initialProps: { boards: [board('a.html')], key: 'cart' } })
    rerender({ boards: [board('a.html'), board('b.html')], key: 'cart' })
    expect(result.current.fresh).toEqual(['b.html'])
    rerender({ boards: [board('x.html'), board('y.html')], key: 'pay' })
    expect(result.current.fresh).toEqual([])
  })
})

describe('where a board is, seen through a view', () => {
  const box = { x: 0, y: 0, w: 1000, h: 500 }
  test('it shows when half of it does; one bigger than the screen, when it fills half of the screen', () => {
    expect(showsIn(box, { x: 0, y: 0, scale: 0.5 }, 800, 600)).toBe(true)
    expect(showsIn(box, { x: -240, y: 0, scale: 0.5 }, 800, 600), '260 of its 500 show').toBe(true)
    expect(showsIn(box, { x: -260, y: 0, scale: 0.5 }, 800, 600), '240 of its 500 show').toBe(false)
    expect(showsIn(box, { x: 900, y: 0, scale: 0.5 }, 800, 600), 'right of the screen').toBe(false)
    // At 400%, 4000 by 2000: it cannot show by half.
    expect(showsIn(box, { x: -1000, y: -500, scale: 4 }, 800, 600)).toBe(true)
    expect(showsIn(box, { x: 700, y: 0, scale: 4 }, 800, 600), 'a strip of it at the right').toBe(false)
  })

  test('an arrow points the way to it', () => {
    const view = { x: 0, y: 0, scale: 1 }
    expect(wayTo({ x: 2000, y: 0, w: 100, h: 100 }, view, 800, 600)).toBe('right')
    expect(wayTo({ x: -2000, y: 0, w: 100, h: 100 }, view, 800, 600)).toBe('left')
    expect(wayTo({ x: 300, y: 3000, w: 100, h: 100 }, view, 800, 600)).toBe('down')
    expect(wayTo({ x: 300, y: -3000, w: 100, h: 100 }, view, 800, 600)).toBe('up')
  })
})
