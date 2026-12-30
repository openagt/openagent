import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { OpenActivity } from '@openagt/sessions/parts'
import { RunPrLabels } from './RunPrLabels.js'

afterEach(cleanup)

describe('the run\'s pull requests above its box', () => {
  test('one label each, oldest first: its mark in the colour of how it stands and its number, a link to the request; the state\'s word is in its name, not drawn, and no tooltip: its hover is the card', () => {
    render(<RunPrLabels prs={[{ number: 4, url: 'https://x/pull/4', state: 'merged' }, { number: 5, url: 'https://x/pull/5', state: 'OPEN' }]} />)
    const links = screen.getAllByRole('link')
    expect(links.map(link => link.getAttribute('aria-label'))).toEqual(['PR #4 merged, on GitHub', 'PR #5 open, on GitHub'])
    expect(links.map(link => link.textContent)).toEqual(['#4', '#5'])
    expect(links[0]!.getAttribute('href')).toBe('https://x/pull/4')
    expect(links[0]!.getAttribute('target')).toBe('_blank')
    expect(links[0]!.querySelector('svg')!.getAttribute('class')).toContain('text-merged')
    expect(links[1]!.querySelector('svg')!.getAttribute('class')).toContain('text-success')
    expect(links[0]!.hasAttribute('title')).toBe(false)
  })

  test('a state not read yet: the number, a plain mark, no word in its name', () => {
    render(<RunPrLabels prs={[{ number: 7, url: 'https://x/pull/7', state: 'UNKNOWN' }, { number: 8, url: 'https://x/pull/8' }]} />)
    const links = screen.getAllByRole('link')
    expect(links.map(link => link.textContent)).toEqual(['#7', '#8'])
    expect(links.map(link => link.getAttribute('aria-label'))).toEqual(['PR #7, on GitHub', 'PR #8, on GitHub'])
  })

  test('of many, only open ones, three at most, then how many more are open: a press that opens the Activity panel', () => {
    const openActivity = vi.fn()
    const prs = [1, 2, 3, 4, 5].map(number => ({ number, url: `https://x/pull/${number}`, state: number === 1 ? 'merged' : 'open' }))
    render(
      <OpenActivity.Provider value={openActivity}>
        <RunPrLabels prs={prs} />
      </OpenActivity.Provider>,
    )
    expect(screen.getAllByRole('link').map(link => link.textContent)).toEqual(['#3', '#4', '#5'])
    const more = screen.getByRole('button', { name: '1 more open pull request, in Activity' })
    expect(more.textContent).toBe('+1 open')
    fireEvent.click(more)
    expect(openActivity).toHaveBeenCalledTimes(1)
  })

  test('no request, no labels', () => {
    const { container } = render(<RunPrLabels prs={[]} />)
    expect(container.innerHTML).toBe('')
  })
})
