import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { UiProject } from '@openagt/ui/module'
import { ModulesContext, mountedOf, type MountedOption } from '@openagt/ui/module/testing'
import { GearMenu, setupLine } from '@openagt/sessions/parts/testing'
import { AutoMenu, autoSaid, IN_FOLDER, levelsWithFolder, useAutoLevels, type AutoLevel } from './AutoMenu.js'

afterEach(cleanup)

/** Every level, as a project with a remote on a git host is offered them: Off, git-branches' two, then the ones that open a pull request. */
const ALL: AutoLevel[] = [
  { id: 'nothing', label: 'Off', description: 'The agent decides what to do with its changes. It usually commits them.' },
  { id: 'commit', label: 'Commit', description: 'It commits its work on its branch.' },
  { id: 'branch', label: 'Publish branch', description: 'It commits and pushes its branch.' },
  { id: 'pr', label: 'Open PR', description: 'It commits, pushes its branch and opens a pull request.' },
  { id: 'merge', label: 'Merge on green', description: 'It commits, pushes its branch and opens a pull request set to merge once its checks pass.' },
]

function renderMenu(over: Partial<Parameters<typeof AutoMenu>[0]> = {}) {
  const onPublish = vi.fn()
  const view = render(<GearMenu lines={<AutoMenu publish="nothing" levels={ALL} onPublish={onPublish} {...over} />} />)
  return { onPublish, ...view }
}

const radios = () => screen.getAllByRole('radio')

describe('AutoMenu', () => {
  test('every offered level in view, each one press, the one in force picked, what each does on its hover', async () => {
    renderMenu({ publish: 'pr' })
    const line = await setupLine('When it finishes')
    expect(within(line).getByRole('radiogroup', { name: 'When it finishes' })).toBeTruthy()
    expect(radios().map(radio => radio.textContent)).toEqual(['Off', 'Commit', 'Publish branch', 'Open PR', 'Merge on green'])
    expect(radios().map(radio => radio.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'true', 'false'])
    expect(radios()[0]!.getAttribute('aria-description')).toBe('The agent decides what to do with its changes. It usually commits them.')
  })

  test("the button's hover says the level in the row's words, and \"When it finishes: off\" for Off, which alone would not say what is off", () => {
    expect(autoSaid('nothing', ALL)).toBe('When it finishes: off')
    expect(autoSaid('merge', ALL)).toBe('Merge on green')
    expect(autoSaid('pr', ALL)).toBe('Open PR')
  })

  test('only the offered levels are listed', async () => {
    renderMenu({ publish: 'commit', levels: ALL.slice(0, 2) })
    await setupLine('When it finishes')
    expect(radios().map(radio => radio.getAttribute('aria-checked'))).toEqual(['false', 'true'])
  })

  test('picking a level reports it', async () => {
    const { onPublish } = renderMenu()
    await setupLine('When it finishes')
    fireEvent.click(screen.getByRole('radio', { name: 'Merge on green' }))
    expect(onPublish).toHaveBeenCalledWith('merge')
  })

  test("where the project's folder is offered it takes Off's place, first; a session in the folder has it alone", async () => {
    renderMenu({ publish: 'folder', levels: levelsWithFolder(ALL) })
    await setupLine('When it finishes')
    expect(radios().map(radio => radio.textContent)).toEqual(['Project’s folder', 'Commit', 'Publish branch', 'Open PR', 'Merge on green'])
    expect(radios()[0]!.getAttribute('aria-checked')).toBe('true')
    expect(autoSaid('folder', levelsWithFolder(ALL))).toBe('Project’s folder')
    cleanup()
    renderMenu({ publish: 'folder', levels: IN_FOLDER })
    await setupLine('When it finishes')
    expect(radios().map(radio => radio.textContent)).toEqual(['Project’s folder'])
  })

  test("a line under it says why the project's folder is not offered, and nothing is said where it is", async () => {
    renderMenu({ note: 'Leaving out some of the project’s skills takes a branch of its own.' })
    expect((await setupLine('When it finishes')).textContent).toContain('Leaving out some of the project’s skills takes a branch of its own.')
    cleanup()
    renderMenu()
    expect((await setupLine('When it finishes')).textContent).not.toContain('branch of its own')
  })
})

describe('useAutoLevels', () => {
  const option = (id: string, label: string, offered?: (project: UiProject | undefined) => boolean): MountedOption<'composer.auto'> => ({
    place: 'composer.auto',
    id,
    label,
    ...(offered ? { offered } : {}),
    package: '@me/git',
    module: 'git',
    projects: ['p1'],
  })
  const levels = (project: UiProject | undefined, projectId = 'p1') => {
    const modules = mountedOf({
      options: {
        'composer.auto': [
          option('commit', 'Commit'),
          option('branch', 'Publish branch', on => on?.remote !== undefined),
          { ...option('pr', 'Open PR', on => on === undefined || on.remote?.startsWith('github.com/') === true), package: '@me/host', module: 'host' },
        ],
      },
    })
    const wrapper = ({ children }: { children: ReactNode }) => <ModulesContext.Provider value={modules}>{children}</ModulesContext.Provider>
    return renderHook(() => useAutoLevels(projectId, project), { wrapper }).result.current.map(level => level.id)
  }

  test("Off, then each module's level where it says it is offered", () => {
    expect(levels({ id: 'p1', name: 'shop', remote: 'github.com/me/shop' })).toEqual(['nothing', 'commit', 'branch', 'pr'])
    expect(levels({ id: 'p1', name: 'shop', remote: 'example.com/me/shop' })).toEqual(['nothing', 'commit', 'branch'])
    expect(levels({ id: 'p1', name: 'shop' })).toEqual(['nothing', 'commit'])
    // A project the modules are not on is offered none of their levels.
    expect(levels(undefined, 'p2')).toEqual(['nothing'])
  })
})
