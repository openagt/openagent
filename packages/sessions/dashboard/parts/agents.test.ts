import { describe, expect, test } from 'vitest'
import { cappedWindow } from './agents.js'

describe("the Context card's total", () => {
  test("is the session's cap where the model holds more, else the model's window; a window nobody said stays unsaid", () => {
    expect(cappedWindow(1_000_000, 500_000)).toBe(500_000)
    expect(cappedWindow(200_000, 500_000)).toBe(200_000)
    expect(cappedWindow(1_000_000, undefined)).toBe(1_000_000)
    expect(cappedWindow(undefined, 500_000)).toBeUndefined()
  })
})
