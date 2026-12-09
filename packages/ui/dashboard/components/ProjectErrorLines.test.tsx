import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { ProjectError } from '../../src/index.js'
import { ProjectErrorLines } from './ProjectErrorLines.js'

afterEach(cleanup)

const DATA_SYNC: ProjectError = {
  id: 'github:unreachable',
  title: 'The remote is unreachable',
  message: 'origin could not be reached: Permission denied (publickey)',
  since: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
}

describe('ProjectErrorLines (#1500)', () => {
  test('a project with no errors gets no line at all', () => {
    const { container } = render(<ProjectErrorLines errors={undefined} />)
    expect(container.textContent).toBe('')
    render(<ProjectErrorLines errors={[]} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('a unreachable error reads as an alert: headline, the emitter’s own words, and since when (#1599)', () => {
    render(<ProjectErrorLines errors={[DATA_SYNC]} />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('The remote is unreachable')
    expect(alert.textContent).toContain('Permission denied (publickey)')
    expect(alert.textContent).toContain('since 3h ago')
    // One line, one sentence after the other; the headline alone stands out of the grey.
    expect(alert.textContent).toBe('The remote is unreachable · since 3h ago. origin could not be reached: Permission denied (publickey)')
    expect(alert.querySelector('.text-foreground')!.textContent).toBe('The remote is unreachable')
    expect(alert.className.split(' ')).toEqual(expect.arrayContaining(['text-sm', 'text-muted-foreground']))
    expect(alert.className).not.toMatch(/bg-|border/)
  })

  test('a headline that ends its own sentence gets no second full stop before the detail', () => {
    render(<ProjectErrorLines errors={[{ id: 'x:y', title: 'The folder is gone.', message: 'Add the project again.' }]} />)
    expect(screen.getByRole('alert').textContent).toBe('The folder is gone. Add the project again.')
  })

  test('one said with no detail and no since is its headline alone', () => {
    render(<ProjectErrorLines errors={[{ id: 'store:no-account', title: 'No account to push as' }]} />)
    expect(screen.getByRole('alert').textContent).toBe('No account to push as')
  })

  test('one a press fixes is said by its own line with its press, not here as well', () => {
    render(<ProjectErrorLines errors={[{ id: 'git-branches:folder-behind', title: 'This project’s folder is 2 commits behind main.', fixed: true }]} />)
    expect(screen.queryByRole('alert')).toBeNull()
    render(<ProjectErrorLines errors={[{ id: 'git-branches:folder-behind', title: 'Behind', fixed: true }, DATA_SYNC]} />)
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual([expect.stringContaining('The remote is unreachable')])
  })
})
