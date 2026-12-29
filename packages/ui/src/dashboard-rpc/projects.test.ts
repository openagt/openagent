import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listTestProject } from '../test-projects.js'
import type { ProjectState } from '../project-state.js'
import { testDashboardContext } from './test-context.js'
import { onProjects } from './projects.js'

// Against the real registry, pointed at a temp $XDG_CONFIG_HOME so the user's own is never touched.
async function registered(): Promise<{ dir: string; restore: () => Promise<void> }> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-projects-rpc-')))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'cfg')
  await mkdir(process.env.XDG_CONFIG_HOME, { recursive: true })
  const project = join(dir, 'app')
  await mkdir(project)
  await listTestProject(project)
  return {
    dir: project,
    restore: async () => {
      if (previous === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = previous
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test('onProjects carries what each project’s state says: its errors, and nothing when there are none; what the modules note of it, if they do (#1500)', async () => {
  const { dir, restore } = await registered()
  try {
    let state: ProjectState = { errors: [], notes: [] }
    const asked: string[] = []
    const ctx = testDashboardContext({ projectState: async project => (asked.push(project.path), state) })

    const clean = await onProjects(ctx)
    assert.equal(clean.length, 1)
    assert.equal('errors' in clean[0]!, false, 'a healthy project has no errors field at all')
    assert.deepEqual(asked, [dir], "each project's state is asked by its folder")

    const stranded = { id: 'github:unreachable', title: 'The remote is unreachable', message: 'origin could not be reached: permission denied', since: '2026-08-20T10:00:00.000Z' }
    state = { errors: [stranded], notes: [] }
    const [listed] = await onProjects(ctx)
    assert.deepEqual(listed?.errors, [stranded])
    assert.equal('notes' in listed!, false, 'a project nothing notes carries no notes field')

    const here = { id: 'projects:not-activated', words: 'Folder not on this disk' }
    state = { errors: [], notes: [here] }
    assert.deepEqual((await onProjects(ctx))[0]?.notes, [here])
  } finally {
    await restore()
  }
})
