import { describe, expect, test } from 'vitest'
import { piecesOf } from './boardlinks.js'

const boards = [
  { file: 'landing.html', title: 'Landing page' },
  { file: 'landing-phone.html', title: 'Landing page phone' },
  { file: 'b.html', title: 'B · Filters always in view' },
]

describe('the boards an answer names', () => {
  test('each board named by its whole title or its file is a piece of its own, the longest name first', () => {
    expect(piecesOf('Landing page phone and Landing page changed; b.html too.', boards)).toEqual([
      { board: 'landing-phone.html', words: 'Landing page phone' },
      { words: ' and ' },
      { board: 'landing.html', words: 'Landing page' },
      { words: ' changed; ' },
      { board: 'b.html', words: 'b.html' },
      { words: ' too.' },
    ])
  })

  test('never inside a word, nor a name of one letter', () => {
    expect(piecesOf('Landing pages stay; A is fine.', [...boards, { file: 'a.html', title: 'A' }])).toEqual([{ words: 'Landing pages stay; A is fine.' }])
  })
})
