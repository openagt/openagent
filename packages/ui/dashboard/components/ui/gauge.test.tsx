import { afterEach, expect, test } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { UsageDot, usageLeft, usageTone } from './gauge.js'

afterEach(cleanup)

test('what is left of a usage limit: a whole number, never past either end', () => {
  expect([0, 61.4, 100, 130, -5].map(usageLeft)).toEqual([100, 39, 0, 0, 100])
})

test('green, amber from 20% left, red from 5%', () => {
  expect([100, 21, 20, 6, 5, 0].map(left => usageTone(left).bar)).toEqual(['bg-success', 'bg-success', 'bg-warning', 'bg-warning', 'bg-danger', 'bg-danger'])
})

test('the ring is as long as what is left: full at 100%, none of it at 0%, where the track is reddish, and no round ends, which made 91% look full (#3412)', () => {
  const { container, rerender } = render(<UsageDot left={100} />)
  const circles = () => [...container.querySelectorAll('circle')]
  const drawn = () => {
    const [part, around] = circles()[1]!.getAttribute('stroke-dasharray')!.split(' ').map(Number)
    return part! / around!
  }
  expect(drawn()).toBeCloseTo(1)
  rerender(<UsageDot left={91} />)
  expect(drawn()).toBeCloseTo(0.91)
  expect(circles()[1]!.getAttribute('stroke-linecap')).toBeNull()
  rerender(<UsageDot left={0} />)
  expect(drawn()).toBe(0)
  expect(circles()[0]!.getAttribute('class')).toContain('stroke-danger')
})
