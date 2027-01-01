import { describe, expect, test } from 'vitest'
import { besideBox, penTo, pinAt, pinGroups, shapeOf, titleTop, toBoard, toScreen, type Placed } from './annotate.js'
import { statesOf, withStates } from './states.js'
import { askedSession, reachWords } from './reach.js'
import type { Comment } from '../../src/thread.js'

const placed = (file: string, left: number, top: number, scale = 0.25): Placed => ({ file, left, top, w: 1280, h: 800, scale, scrollX: 0, scrollY: 0 })

describe('a comment beside what it is about', () => {
  const view = { w: 1000, h: 600 }
  const card = { w: 288, h: 110 }
  test('at its right; else its left; else under it; else over it: never over it', () => {
    expect(besideBox({ x: 100, y: 100, w: 200, h: 40 }, card, view)).toEqual({ left: 312, top: 100 })
    expect(besideBox({ x: 600, y: 100, w: 300, h: 40 }, card, view)).toEqual({ left: 300, top: 100 })
    // As wide as the view, a headline: under it.
    expect(besideBox({ x: 20, y: 100, w: 960, h: 60 }, card, view)).toEqual({ left: 692, top: 172 })
    // Low in the view too: over it.
    expect(besideBox({ x: 20, y: 450, w: 960, h: 100 }, card, view)).toEqual({ left: 692, top: 328 })
  })
  test('kept in the view where nothing has room', () => {
    expect(besideBox({ x: 0, y: 0, w: 1000, h: 600 }, card, view)).toEqual({ left: 704, top: 482 })
  })
})

describe('marking a board', () => {
  test("a point goes between the screen and the board's own pixels", () => {
    const where = placed('a.html', 100, 50)
    expect(toBoard(where, [100 + 64, 50 + 32])).toEqual([256, 128])
    expect(toScreen(where, [256, 128])).toEqual([164, 82])
  })

  test('a shape too small is a click, not a mark; a pen keeps its points', () => {
    expect(shapeOf('box', '#e5484d', [0, 0], [3, 3])).toBeUndefined()
    expect(shapeOf('arrow', '#e5484d', [0, 0], [40.4, 10.6])).toEqual({ kind: 'arrow', colour: '#e5484d', from: [0, 0], to: [40, 11] })
    expect(penTo({ kind: 'pen', colour: '#e5484d', points: [[0, 0]] }, [10, 10]).points).toEqual([[0, 0], [10, 10]])
  })

  test("a comment's pin: at the element's corner, else where the drawing ended, else where it was pressed", () => {
    const element = { label: 'button', selector: 'button', rect: { x: 10, y: 20, w: 100, h: 40 } }
    expect(pinAt(element, [], [0, 0])).toEqual([110, 20])
    expect(pinAt(undefined, [{ kind: 'box', colour: '#e5484d', from: [0, 0], to: [50, 60] }], [0, 0])).toEqual([50, 60])
    expect(pinAt(undefined, [], [5.4, 6.6])).toEqual([5, 7])
  })

  test('pins near one another on the screen are one, at the first; the one open stays apart', () => {
    const pins = [
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 10, y: 10 },
      { id: 'c', x: 100, y: 0 },
      { id: 'd', x: 5, y: 0 },
    ]
    expect(pinGroups(pins, 24).map(group => group.map(pin => pin.id))).toEqual([['a', 'b', 'd'], ['c']])
    expect(pinGroups(pins, 24, 'b').map(group => group.map(pin => pin.id))).toEqual([['a', 'd'], ['b'], ['c']])
  })

  test('a title stands just above its board, and never on the board above it: with no room, there is none', () => {
    const top = placed('a.html', 0, 0)
    // 120 apart on the canvas, 30 on the screen at a quarter: room for it.
    const under = placed('b.html', 0, 200 + 30)
    expect(titleTop(under, [top, under])).toBe(208)
    // A tenth: 12 apart, no room.
    const small = [placed('a.html', 0, 0, 0.1), placed('b.html', 0, 80 + 12, 0.1)]
    expect(titleTop(small[1]!, small)).toBeUndefined()
    // A board beside, not above, takes no room.
    const beside = placed('c.html', 400, 0)
    expect(titleTop(placed('d.html', 0, 100), [beside])).toBe(78)
  })
})

describe("a board's view in the address", () => {
  test('each board its state, the rest of the query kept', () => {
    expect(statesOf('?view=page.html:a-240-dark&view=b.html:x&view=bad&view=c.html:')).toEqual({ 'page.html': 'a-240-dark', 'b.html': 'x' })
    expect(withStates('tab=1&view=old.html:z', { 'page.html': 'a:b' })).toBe('tab=1&view=page.html%3Aa%3Ab')
    expect(statesOf(withStates('', { 'page.html': 'a:b' }))).toEqual({ 'page.html': 'a:b' })
  })
})

describe('who an ask goes to', () => {
  const comment = (made: string, sessions?: string[]): Comment => ({ id: made, kind: 'ask', board: 'a.html', at: [0, 0], marks: [], by: { name: 'Ana' }, made, text: 'x', replies: [], ...(sessions ? { sessions } : {}) })
  test('the session the last ask went to, else the one that made the design', () => {
    expect(askedSession({ session: 'maker' }, [])).toBe('maker')
    expect(askedSession({ session: 'maker' }, [comment('2026-12-12T10:00:00Z', ['one']), comment('2026-12-12T11:00:00Z', ['two']), comment('2026-12-12T12:00:00Z')])).toBe('two')
    expect(askedSession({}, [])).toBeUndefined()
  })
  test('what an ask does to it, in words', () => {
    expect(reachWords(null)?.name).toBe('a new session')
    expect(reachWords({ status: 'done', title: 'commit the cart page' })?.name, 'a name that reads as part of the sentence, quoted').toBe('the session “commit the cart page”')
    expect(reachWords({ status: 'running', title: 'Cart' })?.words).toMatch(/reads this/)
    expect(reachWords({ status: 'done', title: 'Cart' })?.words).toMatch(/resumes it/)
  })
})
