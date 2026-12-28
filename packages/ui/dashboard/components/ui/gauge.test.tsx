import { afterEach, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { GaugeFace, quotaLeft, quotaTone } from './gauge.js'

afterEach(cleanup)

test('the percentage inside the ring: two digits at the text’s size, three ("100") a step smaller, so they stay inside it', () => {
  render(
    <>
      <GaugeFace label="5h" left={42} />
      <GaugeFace label="week" left={100} />
    </>,
  )
  expect(screen.getByText('42').className).toContain('text-xs')
  expect(screen.getByText('100').className).toContain('text-[11px]')
  expect(screen.getByText('100').className).not.toContain('text-xs')
})

test('a ring being read turns an arc round its empty track, with no dash; once read with nothing to say, the dash', () => {
  const { container, rerender } = render(<GaugeFace label="usage" left={undefined} busy />)
  expect(container.querySelector('svg')?.getAttribute('class')).toContain('animate-spin')
  expect(container.querySelector('[data-busy]')).toBeTruthy()
  expect(screen.queryByText('–')).toBeNull()
  rerender(<GaugeFace label="usage" left={undefined} />)
  expect(container.querySelector('svg')?.getAttribute('class')).not.toContain('animate-spin')
  expect(container.querySelector('[data-busy]')).toBeNull()
  expect(screen.getByText('–')).toBeTruthy()
})

test('what is left of a quota: a whole number, never past either end', () => {
  expect([0, 61.4, 100, 130, -5].map(quotaLeft)).toEqual([100, 39, 0, 0, 100])
})

test('green, amber from 20% left, red from 5%', () => {
  expect([100, 21, 20, 6, 5, 0].map(left => quotaTone(left).bar)).toEqual(['bg-success', 'bg-success', 'bg-warning', 'bg-warning', 'bg-danger', 'bg-danger'])
})

test('all left is a full ring, none left an empty reddish one', () => {
  const { container, rerender } = render(<GaugeFace label="week" left={100} />)
  const circles = () => [...container.querySelectorAll('circle')]
  const [part, around] = circles()[1]!.getAttribute('stroke-dasharray')!.split(' ')
  expect(part).toBe(around)
  rerender(<GaugeFace label="week" left={0} />)
  expect(circles()).toHaveLength(1)
  expect(circles()[0]!.getAttribute('class')).toContain('stroke-danger')
})
