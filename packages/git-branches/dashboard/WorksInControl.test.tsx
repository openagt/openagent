import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { UiComposerControlProps } from '@openagt/ui/module'
import { WorksInControl } from './WorksInControl.js'

// Where a session works (`composer.control` at `context`): in the launcher, the pick between the
// project's folder and a branch of its own; in a session's menu, that it works in the folder.

afterEach(cleanup)

const pickWorksIn = vi.fn()
const say = vi.fn()
const draw = (worksIn?: UiComposerControlProps['worksIn']) => {
  pickWorksIn.mockReset()
  say.mockReset()
  return render(<WorksInControl {...({ in: 'launcher', projectId: 'p1', options: {}, onChange: () => {}, busy: false, say, pickWorksIn, ...(worksIn ? { worksIn } : {}) } as UiComposerControlProps)} />)
}
const choices = () => screen.getAllByRole('radio').map(choice => [choice.textContent, choice.getAttribute('aria-checked')])

describe('the launcher', () => {
  test('says where the session will work, on the row and in the menu button’s hover, and picks the other place', () => {
    draw({ place: 'folder' })
    expect(choices()).toEqual([['Project’s folder', 'true'], ['Its own branch', 'false']])
    expect(say).toHaveBeenLastCalledWith({ words: 'In the project’s folder' })
    fireEvent.click(screen.getByRole('radio', { name: 'Its own branch' }))
    expect(pickWorksIn).toHaveBeenCalledWith('branch')
  })

  test('a session that has to take a branch says why, and offers no other', () => {
    draw({ place: 'branch', why: 'Leaving out some of the project’s skills takes a branch of its own.' })
    expect(screen.getByText('Leaving out some of the project’s skills takes a branch of its own.')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Project’s folder' }))
    expect(pickWorksIn).not.toHaveBeenCalled()
  })

  test('nothing where there is nothing to pick: no project, another host, a machine shared by a team', () => {
    const { container } = draw()
    expect(container.textContent).toBe('')
    expect(say).toHaveBeenLastCalledWith(undefined)
  })
})

test('a session in the project’s folder says so in its menu; one on a branch of its own says its branch elsewhere', () => {
  const session = (worksIn: 'folder' | 'branch') => <WorksInControl {...({ in: 'session', projectId: 'p1', agentId: 'r1', busy: false, say, options: {}, onChange: () => {}, recorded: { 'git-branches': { worksIn } } } as unknown as UiComposerControlProps)} />
  const { container, rerender } = render(session('folder'))
  expect(container.textContent).toContain('Project’s folder')
  rerender(session('branch'))
  expect(container.textContent).toBe('')
})
