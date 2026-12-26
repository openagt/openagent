import { afterEach, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { Commit } from './Commit.js'

afterEach(cleanup)

const ID = '0123456789abcdef0123456789abcdef01234567'
const ago = (hours: number): string => new Date(Date.now() - hours * 3600_000).toISOString()
const said = (commit: React.ReactElement): string | null => render(commit).container.textContent

test('a commit is its short hash, then its place under its branch, both in mono; each a link where its page is known (#3182)', () => {
  expect(said(<Commit id={ID} url={`https://github.com/me/shop/commit/${ID}`} name="main~3" branchUrl="https://github.com/me/shop/commits/main" />)).toBe('0123456 (main~3)')
  const [hash, place] = [screen.getByRole('link', { name: '0123456' }), screen.getByRole('link', { name: 'main~3' })]
  expect(hash.getAttribute('href')).toBe(`https://github.com/me/shop/commit/${ID}`)
  expect(place.getAttribute('href')).toBe('https://github.com/me/shop/commits/main')
  for (const link of [hash, place]) expect(link.className).toContain('font-mono')
  cleanup()
  expect(said(<Commit id={ID} name="main" />)).toBe('0123456 (main)')
  expect(screen.queryByRole('link')).toBeNull()
})

test('the brackets say what is known: its place, when it was released, how far behind it is; none where nothing is', () => {
  expect(said(<Commit id={ID} />)).toBe('0123456')
  expect(said(<Commit id={ID} at={ago(3)} />)).toBe('0123456 (released 3h ago)')
  expect(said(<Commit id={ID} name="main~3" at={ago(3)} behind={3} />)).toBe('0123456 (main~3 released 3h ago, 3 versions behind)')
  expect(said(<Commit id={ID} behind={1} />)).toBe('0123456 (1 version behind)')
})

test('a release is its version, not in mono', () => {
  expect(said(<Commit id="0.69.7" at={ago(48)} />)).toBe('0.69.7 (released 2d ago)')
  expect(screen.getByText('0.69.7').className).not.toContain('font-mono')
})
