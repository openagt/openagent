import { join } from 'node:path'
import { liftSkillRules, skillLink } from '@openagt/git-branches'
import { sessionsHome, defineModule, type AppContext, type ProjectCleanup, type ProjectRef } from '@openagt/hooks'
import { skillsOf } from '@openagt/skills/plugin'
import { cleanup } from './cleanup.js'
import { runsAlive } from './run-lock.js'
import { localHost, type LocalHostDeps } from './host.js'
import { sweepSessions } from './sessions-sweep.js'
import { imagesRoute } from '../images-route.js'
import { filesRoute } from '../files-route.js'
import { agentAttention } from '../attention.js'
import { endInstalls } from '../setup.js'
import { handedDownSettings } from './profile.js'
import { pauseRuns, resumePaused } from './restart.js'
import { detachResume } from './runner.js'
import { projectFolders } from './records.js'

/**
 * sessions, the module (#2394), as far as the run engine of this package is it: this computer
 * as the host runs are started on (`host.ts`); what the coding agents need of the person (`attention.ts`), with the installs a press started ended as the app
 * stops; the sessions with no project swept while the app runs (`sessions-sweep.ts`); and the
 * images a person's messages go with, served to the page (`images-route.ts`). The runs at work are
 * paused as the app stops to start again, and go on once it is back (`restart.ts`). A project is not
 * taken off the list while a run's process is alive there, and one taken off with its files loses
 * what this tool left in it (`cleanup.ts`). Its host works with `deps`, the real ones when absent: a
 * demo's, whose runs' processes are scripted, starts them there and has them go on there after a
 * restart too.
 */
export function sessionsWith(deps: LocalHostDeps = {}) {
  return defineModule({
    name: 'sessions',
    hooks: {
      'app.attention': async args => agentAttention(args, await handedDownSettings()),
      'app.lifecycle': {
        // Once the app is back, the runs it paused to start again go on; as it stops to start again, it pauses them (`restart.ts`).
        started: app => {
          sweepSessions(app)
          void runFolders().then(dirs => resumePaused(dirs, { log: console.log, resume: (repo, run) => detachResume(repo, run, deps.spawnResume ? { spawn: deps.spawnResume } : {}) }))
        },
        stopping: async how => {
          endInstalls()
          if (how?.restart) await pauseRuns(await runFolders(), how.updated !== undefined ? { updated: how.updated } : {})
        },
        refuseRemoval: async project => ((await runsAlive(project.dir)).length > 0 ? 'An agent is working in this project. Stop it, then remove the project.' : undefined),
        projectRemoved: (project, app, { files }) => (files ? removeOwnFiles(project, app) : undefined),
      },
      'app.route': [imagesRoute, filesRoute],
      'run.host': [localHost(deps)],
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
