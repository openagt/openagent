import { afterEach, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { GaugeFace } from './gauge.js'

afterEach(cleanup)

test('the share inside the ring: two digits at the text’s size, three ("100") a step smaller, so they stay inside it', () => {
  render(
    <>
      <GaugeFace label="5h" share={42} />
      <GaugeFace label="week" share={100} />
    </>,
  )
  expect(screen.getByText('42').className).toContain('text-xs')
  expect(screen.getByText('100').className).toContain('text-[11px]')
  expect(screen.getByText('100').className).not.toContain('text-xs')
})

test('a ring being read turns an arc round its empty track, with no dash; once read with nothing to say, the dash', () => {
  const { container, rerender } = render(<GaugeFace label="usage" share={undefined} busy />)
  expect(container.querySelector('svg')?.getAttribute('class')).toContain('animate-spin')
  expect(container.querySelector('[data-busy]')).toBeTruthy()
  expect(screen.queryByText('–')).toBeNull()
  rerender(<GaugeFace label="usage" share={undefined} />)
  expect(container.querySelector('svg')?.getAttribute('class')).not.toContain('animate-spin')
  expect(container.querySelector('[data-busy]')).toBeNull()
  expect(screen.getByText('–')).toBeTruthy()
})
