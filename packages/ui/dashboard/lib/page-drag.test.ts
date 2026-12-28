import { expect, test } from 'vitest'
import { scrollSpeed } from './page-drag.js'

test('a drag scrolls the page near its top and bottom, faster the nearer the edge, and at full speed past it', () => {
  const page = { top: 100, bottom: 900 }
  expect(scrollSpeed(500, page)).toBe(0)
  expect(scrollSpeed(230, page)).toBe(0)
  expect(scrollSpeed(160, page)).toBe(-600)
  expect(scrollSpeed(100, page)).toBe(-1200)
  expect(scrollSpeed(10, page)).toBe(-1200)
  expect(scrollSpeed(840, page)).toBe(600)
  expect(scrollSpeed(950, page)).toBe(1200)
})

test('in a low window the middle half scrolls nothing', () => {
  const low = { top: 0, bottom: 200 }
  expect(scrollSpeed(60, low)).toBe(0)
  expect(scrollSpeed(140, low)).toBe(0)
  expect(scrollSpeed(25, low)).toBe(-600)
})
