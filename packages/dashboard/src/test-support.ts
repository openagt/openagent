import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DISTRIBUTION_ENV, settingsIn } from '@openagt/plugins'
import { PROJECTS, type ProjectRecord, projectId } from '@openagt/projects'
import { localStore } from '@openagt/local-data'
import { dashboardCalls, type DashboardCalls } from '@openagt/ui/testing'

// What the tests of the dashboard's calls share: the packages OpenAgent ships, handed down to this
// process as its `openagent` hands them down, and the calls themselves.
export { RESUMED_FILE } from './test-distribution.js'
process.env[DISTRIBUTION_ENV] = fileURLToPath(new URL('./test-distribution.js', import.meta.url))

/** What a call names in place of a project, for a session with none. */
export const NO_PROJECT = 'session'

/** The dashboard's calls on this computer's sessions, whose processes are stood in for (`test-distribution.ts`). */
export const calls: DashboardCalls = await dashboardCalls()

/** The projects on this computer's list. */
export function listedProjects(): Promise<ProjectRecord[]> {
  return settingsIn(localStore()).get(PROJECTS)
}

/** Put the folder at `path` on this computer's list of projects, with nothing written in it. Answers its id. */
export async function listProject(path: string): Promise<string> {
  const id = projectId(path)
  await settingsIn(localStore()).set(PROJECTS, [...(await listedProjects()), { id, path, addedAt: new Date().toISOString() }])
  return id
}

/** Run `body` with what OpenAgent keeps on this computer in a throwaway folder, handed to it for the test's own files too, and its git's commits a test's. */
export async function onThisComputer(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-calls-')))
  const env = { XDG_CONFIG_HOME: join(dir, 'cfg'), GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' }
  const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  try {
    await mkdir(env.XDG_CONFIG_HOME)
    await body(dir)
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true })
  }
}
