import { appendFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DISTRIBUTION_ENV, loadHandedDown, settingsIn } from '@openagt/plugins'
import { PROJECTS, type ProjectRecord, projectId } from '@openagt/projects'
import { localStore } from '@openagt/local-data'
import { openSessions } from '@openagt/sessions'
import { dashboardCalls, type DashboardCalls } from '@openagt/ui/testing'

// What the tests of the dashboard's calls share: the packages OpenAgent ships, handed down to this
// process as its `openagent` hands them down, and the calls themselves.
process.env[DISTRIBUTION_ENV] = fileURLToPath(new URL('./distribution.js', import.meta.url))

/** What a call names in place of a project, for a session with none. */
export const NO_PROJECT = 'session'

/** What a resume in a test is written down as, one line per resume in the project's {@link RESUMED_FILE}: the run, its text and its answer, and `inbox` for one that goes on with what waits for it. */
export const RESUMED_FILE = 'resumed.txt'

/**
 * The dashboard's calls on this computer's sessions, whose processes are stood in for: a start is
 * refused, as no coding agent may start in a test; a resume is written down in the project's
 * {@link RESUMED_FILE}, `<id>|<text>|<answer>|<inbox>`, once the run's record is found.
 */
export const calls: DashboardCalls = dashboardCalls(
  openSessions({
    plugins: (await loadHandedDown())!,
    spawnRun: async () => {
      throw new Error('not wired in this test')
    },
    spawnResume: async (repo, run) => appendFile(join(repo, RESUMED_FILE), `${run.id}|${run.text ?? ''}|${run.answer ?? ''}|${run.inbox ? 'inbox' : ''}\n`),
    ready: async () => ({ problems: [], warnings: [] }),
    loginFor: async () => undefined,
  }),
)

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
