import { afterEach, expect, test, vi } from 'vitest'
import { glide } from './glide.js'

afterEach(() => vi.unstubAllGlobals())

test('the chat glides to a place, and goes there at once for a person whose system asks for less motion', () => {
  const asks = (less: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: less && query === '(prefers-reduced-motion: reduce)' }))
  asks(false)
  expect(glide()).toBe('smooth')
  asks(true)
  expect(glide()).toBe('auto')
})
