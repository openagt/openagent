import { rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { dropInFolder } from '../folder/in-folder.js'
import { BRANCHES_DIR } from '../folder/names.js'
import { projectCopies } from '../folder/own-folder.js'
import { folderPart } from '../engine/folder-part.js'
import { cleanupSessions } from '../engine/cleanup.js'
import { agentProviders } from '../agents.js'
import { detachResume, type spawnResume } from '../engine/runner.js'
import { modelsOf } from '../models.js'
import { onRequestMoved } from '../requests.js'
import { pauseSessions, resumePaused } from '../engine/restart.js'
import { projectFolders } from '../engine/records.js'
import { readRows } from '../rows/row.js'
import { sessionsAlive } from '../engine/session-lock.js'
import { sessionsOf } from '../engine/sessions-of.js'
import { sessionsHome } from '@openagt/local-data'
import { unexcludeFromGit } from '@openagt/git'
import { type ProjectRef, type Settings, type ProjectCleanup } from '@openagt/plugins'
import type { AppContext, UiPlugin } from '@openagt/ui/plugin'
import type { SessionPlugin } from '../plugin.js'
import { attentionSessions } from './attention-sessions.js'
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
import { teammates } from '../accounts/teammates.js'

/** What it works with; the real ones when absent. */
export interface DashboardDeps {
  /** What starts the process a session it paused for a restart goes on in. */
  spawnResume?: typeof spawnResume
}

/**
 * What sessions does in the dashboard (`UiPlugin`): what the agent providers need of the person (`attention.ts`), with the installs a press started
 * ended as the app stops; what the list of what waits on the person has to know of a session (`attention-sessions.ts`); the projects a session is at work in (`at-work.ts`), and when each was last active (`last-active.ts`); the pages told when a session changes (`sessions-watch.ts`), or a pull request; the sessions with no project swept while the app runs (`sessions-sweep.ts`); and the
 * images a person's messages go with, served to the page (`images-route.ts`), and a session's live screen (`screen-route.ts`). The sessions at work are
 * paused as the app's service stops, and go on once it is back; an update leaves them at work. A project is not
 * removed from the list while a session's process is alive there, and one removed with its files loses
 * what sessions left in it. A demo scripts the processes its paused sessions go on in (`deps`).
 */
export function inDashboard({ spawnResume }: DashboardDeps = {}): UiPlugin['ui'] {
  const watch = new SessionsWatch()
  return {
    attention: (args, { plugins, settings }) => agentAttention(args, settings, () => agentStates(plugins), () => updatesSoon(plugins)),
    sessions: (project, app) => attentionSessions(project, app),
    working: async app => projectsAtWork(await atWorkHere(app)),
    watching: app => watch.watching(app),
    lastActive,
    lifecycle: {
      // Once the app is back, the sessions it paused go on; as its service stops, it pauses them.
      started: app => {
        sweepSessions(app)
        // A pull request that moved is a change, whether or not a page is open to be told of it.
        app.signal.addEventListener('abort', onRequestMoved(app.plugins, () => app.changed({ kind: 'prs' })), { once: true })
        // Each agent's models are asked once now, so the first page that names one finds them known: a CLI takes a second to say them.
        void agentProviders(app.plugins).then(agents => agents.forEach(agent => void modelsOf(agent)), () => {})
        // Each project's sessions too, for the first page that lists them.
        void app.projects().then(projects => Promise.allSettled(projects.map(project => readRows(sessionsOf(app.plugins), project))), () => {})
        void sessionFolders(app.settings).then(dirs => resumePaused(dirs, { log: console.log, resume: (repo, session) => detachResume(repo, session, spawnResume ? { spawn: spawnResume } : {}) }))
      },
      stopping: async (how, app) => {
        endInstalls()
        watch.end()
        if (how.pause) await pauseSessions(await sessionFolders(app.settings))
      },
      removalRefused: async project => ((await sessionsAlive(project.dir)).length > 0 ? 'An agent is working in this project. Stop it, then remove the project.' : undefined),
      projectRemoved: (project, app, { files }) => (files ? removeOwnFiles(project, app) : undefined),
    },
    routes: [imagesRoute, filesRoute, eventsRoute, screenRoute()],
    teammates: teammates(),
  }
}

/** Where this computer's sessions are: the projects on its list, and the sessions home. */
async function sessionFolders(settings: Settings): Promise<string[]> {
  const projects = await projectFolders(settings)().catch((): string[] => [])
  return [...projects, sessionsHome()]
}

/**
 * What sessions left in `project`, removed (`cleanupSessions`), then what each module left there for them
 * (`projectCleaned`), whichever were on. Refused while a session's process is alive there: nothing is removed.
 */
async function removeOwnFiles(project: ProjectRef, app: AppContext): Promise<ProjectCleanup> {
  const outcome = await cleanupSessions(project.dir)
  if (!outcome.ok) throw new Error(`a session is still working in this project (${outcome.sessions.join(', ')}): stop it first`)
  // Where a module makes copies, it cleans the folder they are in, the sessions' that have none with them.
  if (folderPart(app.plugins) === undefined) await dropOwnFolders(project.dir)
  for (const module of app.plugins.modules as readonly Partial<SessionPlugin>[]) await module.sessions?.projectCleaned?.(project, app.plugins)
  return { removed: outcome.removed, kept: outcome.kept }
}

/** The own folders of the sessions that worked in the project's folder at `dir`, gone, and the rule that hid them from git once nothing is left there: a copy stays, whatever it holds. */
async function dropOwnFolders(dir: string): Promise<void> {
  for (const { sessionId } of await projectCopies(dir)) await dropInFolder(dir, sessionId, 'unused')
  if (await rmdir(join(dir, BRANCHES_DIR)).then(() => true, () => false)) await unexcludeFromGit(dir, `/${BRANCHES_DIR}`).catch(() => {})
}
