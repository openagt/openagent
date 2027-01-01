import { describe, expect, test } from 'vitest'
import type { DesignRead } from '../../src/design.js'
import { filterDesigns, statusCounts, type ProjectDesign } from './list.js'
import { commentPath, designPath, routeOf } from './route.js'
import { askedWords, boardsWords, writingBoard } from './words.js'
import { designsPut } from '../CallCards.js'

const board = (file: string, title: string) => ({ file, title, x: 0, y: 0, w: 10, h: 10 })
const read: DesignRead = {
  folder: '2026-12-11_cart',
  design: { title: 'Cart', status: 'open', boards: [board('today.html', 'Today'), board('a.html', 'A · Side'), board('b.html', 'B · Bar'), board('d.html', 'D · Card + rows')] },
  written: { 'today.html': '1', 'a.html': '2', 'b.html': '3' },
}

describe('a design in words', () => {
  test('how far it is written, and the board being written while its session works', () => {
    expect(boardsWords(read, true)).toBe('3 of 4 boards · writing D')
    expect(boardsWords(read, false)).toBe('3 of 4 boards')
    expect(boardsWords({ ...read, written: { ...read.written, 'd.html': '4' } }, true)).toBe('4 boards')
    expect(writingBoard(read)?.file).toBe('d.html')
  })

  test('who asked: a login with its @, a name as it is', () => {
    expect(askedWords('suleimansh')).toBe('@suleimansh')
    expect(askedWords('Sam Person')).toBe('Sam Person')
    expect(askedWords(undefined)).toBeUndefined()
  })

  test('the addresses of the page: the list, and a design of the project', () => {
    expect(routeOf(null, [])).toEqual({ view: 'list' })
    expect(routeOf('p', ['2026-12-11_cart'])).toEqual({ view: 'design', projectId: 'p', folder: '2026-12-11_cart' })
    expect(routeOf('p', designPath('2026-12-11_cart'))).toEqual({ view: 'design', projectId: 'p', folder: '2026-12-11_cart' })
    expect(routeOf('p', ['session', 'session-1', '2026-12-11_cart'])).toEqual({ view: 'unknown' })
    expect(routeOf(null, ['2026-12-11_cart'])).toEqual({ view: 'unknown' })
    expect(routeOf('p', ['nope'])).toEqual({ view: 'unknown' })
    // A design open on one of its comments.
    expect(routeOf('p', commentPath('2026-12-11_cart', 'cabc12'))).toEqual({ view: 'design', projectId: 'p', folder: '2026-12-11_cart', comment: 'cabc12' })
    expect(routeOf('p', ['2026-12-11_cart', '../x'])).toEqual({ view: 'unknown' })
  })

  test('the filters keep a status, and the search finds a design by its title, who asked and its session', () => {
    const listed = (folder: string, title: string, status: 'open' | 'picked' | 'built', more: object = {}): ProjectDesign => ({
      folder,
      design: { title, status, boards: [], ...more },
      written: {},
      projectId: 'p',
      projectName: 'shop',
    })
    const designs = [listed('2026-12-01_a', 'Checkout', 'picked', { picked: undefined }), listed('2026-12-02_b', 'Cart', 'open', { asked: 'octo', session: 'session-1' }), listed('2026-12-03_c', 'Orders', 'built')]
    expect(statusCounts(designs)).toEqual({ open: 1, picked: 1, built: 1 })
    expect(filterDesigns(designs, 'open', '', {}).map(d => d.folder)).toEqual(['2026-12-02_b'])
    expect(filterDesigns(designs, null, 'OCTO', {}).map(d => d.folder)).toEqual(['2026-12-02_b'])
    expect(filterDesigns(designs, null, 'polish', { 'session-1': 'Polish the cart' }).map(d => d.folder)).toEqual(['2026-12-02_b'])
    expect(filterDesigns(designs, 'built', 'cart', {})).toEqual([])
  })

  test('the chat’s card is of each design whose design.json was put while a step of the row ran, once', () => {
    const second = (n: number) => `2026-12-13T10:00:${String(n).padStart(2, '0')}.000Z`
    const puts = [
      { folder: '2026-12-11_cart', file: 'design.json', at: second(11) },
      { folder: '2026-12-11_cart', file: 'a.html', at: second(12) },
      { folder: '2026-12-11_cart', file: 'design.json', at: second(21) },
      { folder: '2026-12-11_blog', file: 'b.html', at: second(22) },
      // Put by a step of another row.
      { folder: '2026-12-11_other', file: 'design.json', at: second(40) },
    ]
    const calls = [
      { at: second(10), ended: second(15) },
      { at: second(20), ended: second(25) },
    ]
    expect(designsPut(calls, puts)).toEqual(['2026-12-11_cart'])
    expect(designsPut(calls, puts, true), 'with those it put a board of').toEqual(['2026-12-11_cart', '2026-12-11_blog'])
  })
})
