import { afterEach, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { Commit } from './Commit.js'

afterEach(cleanup)

const ID = '0123456789abcdef0123456789abcdef01234567'

test('a commit is named by its place under its branch, else by its short hash, in mono; a link where its page is known', () => {
  render(
    <>
      <Commit id={ID} name="main~3" url={`https://github.com/me/shop/commit/${ID}`} />
      <Commit id={ID} />
    </>,
  )
  const link = screen.getByRole('link', { name: 'main~3' })
  expect(link.getAttribute('href')).toBe(`https://github.com/me/shop/commit/${ID}`)
  expect(link.className).toContain('font-mono')
  expect(screen.getByText('0123456').tagName).toBe('SPAN')
})

test('a release is its version, not in mono', () => {
  render(<Commit id="0.69.7" />)
  expect(screen.getByText('0.69.7').className).not.toContain('font-mono')
})
