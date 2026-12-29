import { join } from 'node:path'
import type { RunAgent } from '@openagt/agent-driver'
import { claudeCodeAgent } from '@openagt/agent-driver-claude-code'
import { codexAgent } from '@openagt/agent-driver-codex'
import { liftSkillRules, skillLink } from '@openagt/git-branches'
import { sessionsHome } from '@openagt/local-data'
import { defineModule, type ProjectCleanup, type ProjectRef } from '@openagt/hooks'
import type { AppContext, UiPlugin } from '@openagt/ui/plugin'
import { skillsOf } from '@openagt/skills/plugin'
import { cleanup } from './cleanup.js'
import { runsAlive } from './run-lock.js'
import { sweepSessions } from './sessions-sweep.js'
import { imagesRoute } from '../images-route.js'
import { filesRoute } from '../files-route.js'
import { eventsRoute } from '../events-route.js'
import { agentAttention } from '../attention.js'
import { endInstalls } from '../setup.js'
import { handedDownSettings } from './profile.js'
import { pauseRuns, resumePaused } from './restart.js'
import { detachResume, type spawnResume } from './runner.js'
import { projectFolders } from './records.js'
import { modelsOf } from '../models.js'
import type { SessionPlugin } from '../plugin.js'

/** What the module works with; the real ones when absent. */
export interface SessionsDeps {
  /** The coding agents a session can be on, the first the one a session names none: Claude Code and Codex. */
  agents?: readonly RunAgent[]
  /** What starts the process a session it paused for a restart goes on in. */
  spawnResume?: typeof spawnResume
}

/**
 * sessions, the module (#2394), as far as the run engine of this package is it: the coding agents a
 * session can be on; what they need of the person (`attention.ts`), with the installs a press started ended as the app
 * stops; the sessions with no project swept while the app runs (`sessions-sweep.ts`); and the
 * images a person's messages go with, served to the page (`images-route.ts`). The runs at work are
 * paused as the app's service stops, and go on once it is back (`restart.ts`); an update leaves them at work. A project is not
 * taken off the list while a run's process is alive there, and one taken off with its files loses
 * what this tool left in it (`cleanup.ts`). A demo scripts the coding agents, and the processes its
 * paused runs go on in (`deps`).
 */
export function sessionsWith({ agents = [claudeCodeAgent(), codexAgent()], spawnResume }: SessionsDeps = {}) {
  return defineModule<SessionPlugin & UiPlugin>({
    name: 'sessions',
    sessions: { agents },
    ui: {
      attention: async args => agentAttention(args, await handedDownSettings()),
      lifecycle: {
        // Once the app is back, the runs it paused go on; as its service stops, it pauses them (`restart.ts`).
        started: app => {
          sweepSessions(app)
          // Each agent's models are asked once now, so the first page that names one finds them known: a CLI takes a second to say them.
          for (const agent of agents) void modelsOf(agent)
          void runFolders().then(dirs => resumePaused(dirs, { log: console.log, resume: (repo, run) => detachResume(repo, run, spawnResume ? { spawn: spawnResume } : {}) }))
        },
        stopping: async how => {
          endInstalls()
          if (how?.pause) await pauseRuns(await runFolders())
        },
        refuseRemoval: async project => ((await runsAlive(project.dir)).length > 0 ? 'An agent is working in this project. Stop it, then remove the project.' : undefined),
        projectRemoved: (project, app, { files }) => (files ? removeOwnFiles(project, app) : undefined),
      },
      routes: [imagesRoute, filesRoute, eventsRoute],
    },
  })
}

const sessions = sessionsWith()

export default sessions

/** Where this computer's runs are: the projects on its list, and the sessions home. */
async function runFolders(): Promise<string[]> {
  const projects = await projectFolders(() => handedDownSettings())().catch((): string[] => [])
  return [...projects, sessionsHome()]
}

/**
 * What this tool left in `project`, removed (`cleanup.ts`), and the rules that hid the links of the
 * skills the runs there got: whichever modules were on for them, every module's. Refused while a
 * run's process is alive there: nothing is removed.
 */
async function removeOwnFiles(project: ProjectRef, app: AppContext): Promise<ProjectCleanup> {
  const outcome = await cleanup(project.dir)
  if (!outcome.ok) throw new Error(`a run is still working here (${outcome.runs.join(', ')}): stop it first`)
  const given = await skillsOf(app.hooks, { project }, { every: true })
  await liftSkillRules(project.dir, await Promise.all(given.map(skillLink)))
  return { removed: outcome.removed, kept: outcome.kept }
}
