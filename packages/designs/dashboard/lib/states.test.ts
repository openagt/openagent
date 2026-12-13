import { describe, expect, test } from 'vitest'
import { boardViewOf, pageIn, statesOf, withBoardView, withPage, withStates } from './states.js'

describe("a design's address", () => {
  test('keeps the board shown alone and how it is sized, or the board selected, beside the boards\' views', () => {
    expect(boardViewOf('?board=a.html&size=fill&view=a.html:dark')).toEqual({ board: 'a.html', size: 'fill' })
    expect(boardViewOf('?selected=b.html')).toEqual({ selected: 'b.html' })
    expect(boardViewOf('')).toEqual({})
    // One board alone leaves none selected on a canvas that is not shown.
    expect(boardViewOf('?board=a.html&selected=b.html')).toEqual({ board: 'a.html' })

    const query = withBoardView('view=a.html:dark&selected=b.html', { board: 'a.html', size: 'fit' })
    expect(boardViewOf(query)).toEqual({ board: 'a.html', size: 'fit' })
    expect(statesOf(query), 'the views stay').toEqual({ 'a.html': 'dark' })
    expect(withBoardView(query, {}), 'back on the canvas').toBe('view=a.html%3Adark')
    expect(withStates(withBoardView('', { selected: 'b.html' }), {})).toBe('selected=b.html')
  })

  test('keeps that the board alone is played, with its size; no board alone, nothing is played', () => {
    expect(boardViewOf('?board=a.html&play=1')).toEqual({ board: 'a.html', play: true })
    expect(boardViewOf('?board=a.html&size=fill&play=1')).toEqual({ board: 'a.html', size: 'fill', play: true })
    expect(boardViewOf('?board=a.html&play=yes')).toEqual({ board: 'a.html' })
    expect(boardViewOf('?selected=a.html&play=1')).toEqual({ selected: 'a.html' })
    const query = withBoardView('view=a.html:dark', { board: 'a.html', size: 'fill', play: true })
    expect(query).toBe('view=a.html%3Adark&board=a.html&size=fill&play=1')
    expect(withBoardView(query, { board: 'b.html' }), 'no longer played').toBe('view=a.html%3Adark&board=b.html')
    expect(withBoardView(query, {})).toBe('view=a.html%3Adark')
  })

  test('keeps the page open, beside the rest; a link is anyone\'s: a page that is no page\'s id is not taken', () => {
    expect(pageIn('?page=flow&selected=a.html')).toBe('flow')
    expect(pageIn('')).toBeUndefined()
    expect(pageIn('?page=../secret')).toBeUndefined()
    expect(pageIn(`?page=${'a'.repeat(41)}`)).toBeUndefined()
    expect(withPage('view=a.html:dark&page=home', 'flow')).toBe('view=a.html%3Adark&page=flow')
    expect(withPage('page=home&selected=a.html', undefined)).toBe('selected=a.html')
    expect(boardViewOf(withPage('selected=a.html', 'flow')), 'the board stays').toEqual({ selected: 'a.html' })
  })

  test('a link is anyone\'s: a board that is no board\'s file is not taken', () => {
    expect(boardViewOf('?board=../secret')).toEqual({})
    expect(boardViewOf('?board=a.html&size=huge')).toEqual({ board: 'a.html' })
    expect(boardViewOf('?selected=design.json')).toEqual({})
  })
})
