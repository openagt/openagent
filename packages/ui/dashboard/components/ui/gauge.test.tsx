import { afterEach, expect, test } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { QuotaDot, quotaLeft, quotaTone } from './gauge.js'

afterEach(cleanup)

test('what is left of a quota: a whole number, never past either end', () => {
  expect([0, 61.4, 100, 130, -5].map(quotaLeft)).toEqual([100, 39, 0, 0, 100])
})

test('green, amber from 20% left, red from 5%', () => {
  expect([100, 21, 20, 6, 5, 0].map(left => quotaTone(left).bar)).toEqual(['bg-success', 'bg-success', 'bg-warning', 'bg-warning', 'bg-danger', 'bg-danger'])
})

test('all left is a full ring, none left an empty reddish one', () => {
  const { container, rerender } = render(<QuotaDot left={100} />)
  const circles = () => [...container.querySelectorAll('circle')]
  const [part, around] = circles()[1]!.getAttribute('stroke-dasharray')!.split(' ').map(Number)
  expect(part).toBeCloseTo(around!)
  rerender(<QuotaDot left={0} />)
  expect(circles()).toHaveLength(1)
  expect(circles()[0]!.getAttribute('class')).toContain('stroke-danger')
})
