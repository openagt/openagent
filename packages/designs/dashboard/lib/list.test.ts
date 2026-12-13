import { describe, expect, test } from 'vitest'
import { sessionName } from './list.js'

describe('sessionName', () => {
  test('its title; before it has one, the first line of what it was asked, never its branch', () => {
    expect(sessionName({ title: 'Cart page options', ask: 'Make a design' })).toBe('Cart page options')
    expect(sessionName({ ask: 'Make a design of the cart page\nwith two options' })).toBe('Make a design of the cart page')
    expect(sessionName({ name: 'agent-2026-12-13T01-28-05', ask: 'Make a design' } as never)).toBe('Make a design')
    expect(sessionName({})).toBe('Untitled session')
    expect(sessionName({ ask: '' })).toBe('Untitled session')
  })
})
