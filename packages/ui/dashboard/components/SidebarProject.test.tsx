import { afterEach, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { UiSidebarProjectProps } from '../module/index.js'
import { ModulesContext, mountedOf } from '../lib/use-modules.js'
import { SidebarProject } from './SidebarProject.js'

// The rail's "Add a project" is a module's (`sidebar.project`): the shell draws the first one's,
// handing it what to do with the project added, and nothing while there is none.

afterEach(cleanup)

test("the rail draws the first module's Add a project, and nothing while there is none", () => {
  const said: UiSidebarProjectProps[] = []
  const select = (name: string) => (props: UiSidebarProjectProps) => {
    said.push(props)
    return <button type="button">{name}</button>
  }
  const onAdded = () => {}
  const modules = mountedOf({
    views: {
      'sidebar.project': [
        { place: 'sidebar.project', id: 'project', View: select('first'), package: '@openagt/projects-ui', projects: [], computer: true },
        { place: 'sidebar.project', id: 'other', View: select('second'), package: '@openagt/other', projects: [], computer: true },
      ],
    },
  })
  render(
    <ModulesContext.Provider value={modules}>
      <SidebarProject onAdded={onAdded} />
    </ModulesContext.Provider>,
  )
  expect(screen.getByRole('button').textContent).toBe('first')
  expect(said.at(-1)).toEqual({ onAdded })
  cleanup()
  const { container } = render(
    <ModulesContext.Provider value={mountedOf()}>
      <SidebarProject onAdded={onAdded} />
    </ModulesContext.Provider>,
  )
  expect(container.firstElementChild).toBeNull()
})
