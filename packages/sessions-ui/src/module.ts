import { cleanupRuns, codingAgents, detachResume, modelsOf, onRequestMoved, pauseRuns, projectFolders, readRows, resumePaused, runsAlive, sessionsOf, type spawnResume } from '@openagt/sessions'
import { liftSkillRules, skillLink } from '@openagt/git-branches'
import { sessionsHome } from '@openagt/local-data'
import { defineModule, type ProjectRef, type Settings } from '@openagt/plugins'
import type { ProjectCleanup } from '@openagt/projects'
import type { AppContext, UiPlugin } from '@openagt/ui/plugin'
import { skillsOf } from '@openagt/skills/plugin'
import { attentionRuns } from './attention-runs.js'
import { atWorkHere, projectsAtWork } from './at-work.js'
import { lastActive } from './last-active.js'
import { screenRoute } from './screen-route.js'
import { SessionsWatch } from './sessions-watch.js'
import { sweepSessions } from './sessions-sweep.js'
import { imagesRoute } from './images-route.js'
import { filesRoute } from './files-route.js'
import { eventsRoute } from './events-route.js'
import { agentAttention, updatesSoon } from './attention.js'
import { agentStates, endInstalls } from './setup.js'

/** What the module works with; the real ones when absent. */
export interface SessionsUiDeps {
  /** What starts the process a session it paused for a restart goes on in. */
  spawnResume?: typeof spawnResume
}

/**
 * sessions-ui, the module: what the coding agents need of the person (`attention.ts`), with the installs a press started
 * ended as the app stops; what the list of what waits on the person has to know of a session (`attention-runs.ts`); the projects a session is at work in (`at-work.ts`), and when each was last active (`last-active.ts`); the pages told when a session changes (`sessions-watch.ts`), or a pull request; the sessions with no project swept while the app runs (`sessions-sweep.ts`); and the
 * images a person's messages go with, served to the page (`images-route.ts`), and a session's live screen (`screen-route.ts`). The runs at work are
 * paused as the app's service stops, and go on once it is back; an update leaves them at work. A project is not
 * taken off the list while a run's process is alive there, and one taken off with its files loses
 * what sessions left in it. A demo scripts the processes its paused runs go on in (`deps`).
 */
export function sessionsUiWith({ spawnResume }: SessionsUiDeps = {}) {
  const watch = new SessionsWatch()
  return defineModule<UiPlugin>({
    name: 'sessions-ui',
    for: 'computer',
    ui: {
      attention: (args, { plugins, settings }) => agentAttention(args, settings, () => agentStates(plugins), () => updatesSoon(plugins)),
      runs: (project, app) => attentionRuns(project, app),
      working: async app => projectsAtWork(await atWorkHere(app)),
      watching: app => watch.watching(app),
      lastActive,
      lifecycle: {
        // Once the app is back, the runs it paused go on; as its service stops, it pauses them.
        started: app => {
          sweepSessions(app)
          // A pull request that moved is a change, whether or not a page is open to be told of it.
          app.signal.addEventListener('abort', onRequestMoved(app.plugins, () => app.changed({ kind: 'prs' })), { once: true })
          // Each agent's models are asked once now, so the first page that names one finds them known: a CLI takes a second to say them.
          void codingAgents(app.plugins).then(agents => agents.forEach(agent => void modelsOf(agent)), () => {})
          // Each project's sessions too, for the first page that lists them.
          void app.projects().then(projects => Promise.allSettled(projects.map(project => readRows(sessionsOf(app.plugins), project))), () => {})
          void runFolders(app.settings).then(dirs => resumePaused(dirs, { log: console.log, resume: (repo, run) => detachResume(repo, run, spawnResume ? { spawn: spawnResume } : {}) }))
        },
        stopping: async (how, app) => {
          endInstalls()
          watch.end()
          if (how.pause) await pauseRuns(await runFolders(app.settings))
        },
        removalRefused: async project => ((await runsAlive(project.dir)).length > 0 ? 'An agent is working in this project. Stop it, then remove the project.' : undefined),
        projectRemoved: (project, app, { files }) => (files ? removeOwnFiles(project, app) : undefined),
      },
      routes: [imagesRoute, filesRoute, eventsRoute, screenRoute()],
    },
  })
}

const sessionsUi = sessionsUiWith()

export default sessionsUi

/** Where this computer's runs are: the projects on its list, and the sessions home. */
async function runFolders(settings: Settings): Promise<string[]> {
  const projects = await projectFolders(settings)().catch((): string[] => [])
  return [...projects, sessionsHome()]
}

/**
 * What sessions left in `project`, removed (`cleanupRuns`), and the rules that hid the links of the
 * skills the runs there got: whichever modules were on for them, every module's. Refused while a
 * run's process is alive there: nothing is removed.
 */
async function removeOwnFiles(project: ProjectRef, app: AppContext): Promise<ProjectCleanup> {
  const outcome = await cleanupRuns(project.dir)
  if (!outcome.ok) throw new Error(`a run is still working here (${outcome.runs.join(', ')}): stop it first`)
  const given = await skillsOf(app.plugins, { project }, { every: true })
  await liftSkillRules(project.dir, await Promise.all(given.map(skillLink)))
  return { removed: outcome.removed, kept: outcome.kept }
}
