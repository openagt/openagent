import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { AddProjectEffects } from './AddProjectEffects.js'

afterEach(cleanup)

describe('AddProjectEffects', () => {
  test('says what adding a project does: the person’s files and branch stay and nothing is pushed; where a session works, what OpenAgent keeps and where, and the commit a repo without one gets', () => {
    const { container } = render(<AddProjectEffects />)
    expect(container.textContent).toContain('Adding a project leaves your files and your branch as they are, and pushes nothing.')
    expect([...container.querySelectorAll('li')].map(item => item.textContent!.replace(/\s+/g, ' '))).toEqual([
      'Each session works in its own copy of the repo, on its own branch, unless you choose otherwise.',
      'OpenAgent keeps its files in hidden folders that git ignores, such as .openagent and .branches.',
      'Session logs are kept outside the project, in ~/.openagent.',
      'A folder without git becomes a repo, and a repo without commits gets an empty first commit.',
    ])
  })
})
