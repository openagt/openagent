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
