import type { ProjectRef } from '@openagt/plugins'
import type { App, Attention } from '../app.js'
import type { ProjectSummary, ProjectionRead } from './projects.js'
import { waitingKey } from './keys.js'
import { distributionApp, projectRefAt } from '../distribution-app.js'
import { SESSIONS_ID } from '../project-address.js'

// Pure identity + diff, in the leaf `keys.ts` so the dashboard shares them rather than copying.
export { waitingKey } from './keys.js'

// What waits on the person (#632, #2394), across the projects: the `waiting` items of
// `ui.attention`, every module's (a run waiting on its question, an open pull request, a run's
// work never published), with what the modules say of the runs they are about (`ui.runs`). Each is said
// by the module it is whose (`AttentionItem`). #627 notifications ride this whole set.

/**
 * One thing waiting on the person, as every list of them shows it ("Waiting on human" on the Overview
 * and in the sidebar, the notifications): a `waiting` item of `ui.attention`, with the
 * project it is in.
 */
export interface Waiting extends Attention {
  kind: 'waiting'
  projectId: string
  projectName: string
  /** About a run with no project: the projects it is listed under too, by id, whose "Waiting on human" says it too. */
  under?: string[]
}

/** Injectable seam so {@link buildWaiting} is unit-testable off disk. */
export interface WaitingDeps {
  /** The modules whose `ui.attention` and `ui.runs` are asked (default the distribution's). */
  app?: () => Promise<Pick<App, 'attention' | 'runs'>>
}

/**
 * What waits on the person in every registered project, and in the runs with no project, newest first. Forgiving: a project whose
 * sources cannot be read simply contributes nothing.
 *
 * Which projects were read whole comes back alongside the items (#1623): forgiveness here is what
 * lets one unreachable project keep the list useful, and it is also what would let that project's
 * whole backlog announce itself as new the moment it came back. The lists ignore this; the
 * notification watcher is the caller that cannot.
 */
export async function buildWaiting(projects: ProjectSummary[], deps: WaitingDeps = {}): Promise<ProjectionRead<Waiting>> {
  // Every project at once, and each one's sources at once: what a module reads may be a git host's,
  // and asking them one project after the other kept the list waiting seconds.
  const app = await (deps.app ?? distributionApp)()
  const read = await Promise.all([...projects, undefined].map(project => waitingIn(project, app)))
  const items = read.flatMap(project => project.items)
  const whole = read.flatMap(project => (project.whole ? [project.id] : []))
  items.sort((a, b) => (b.since ?? '').localeCompare(a.since ?? ''))
  // The same repo can be registered under two projects (e.g. a monorepo root + a subdir), so a
  // PR would otherwise appear once per entry, and so would what waits on a run: both entries share
  // the repository's records, so each finds the run. Collapse by identity, keeping the first (newest-sorted).
  const seen = new Set<string>()
  // An item named by an address (a pull request's) is one thing in every project it is listed in.
  const identity = (item: Waiting) => (item.id !== undefined && /^https?:\/\//.test(item.id) ? `${item.module}:${item.id}` : item.scope === 'run' ? `${item.module}:run:${item.run ?? ''}:${item.id ?? ''}` : waitingKey(item))
  // Said by a run (a session's copy's request) and by its own project with none, the run's is kept: its row opens the session.
  const ofRuns = new Set(items.flatMap(item => (item.scope === 'run' ? [identity(item)] : [])))
  const unique = items.filter(item => !(item.scope !== 'run' && ofRuns.has(identity(item))) && (seen.has(identity(item)) ? false : (seen.add(identity(item)), true)))
  return { items: oneStepPerRun(unique), whole }
}

/** A run's steps, the first one first: its question answered, its files committed, its work published, its pull request merged. */
const STEP_ORDER: readonly (Waiting['mark'] | undefined)[] = ['question', 'changes', 'branch', 'pull-request']

/**
 * What waits on one run is one item: its next step. A run can wait on two at once, its pull request
 * open and files left uncommitted after it, and each list showed one of them or both: the sidebar
 * drew the run twice, and a notification said "Needs commit" of the run its row said "Needs merge"
 * of. An item of a step this list does not know comes after every known one. The order stays the
 * list's.
 */
function oneStepPerRun(items: Waiting[]): Waiting[] {
  const rank = (item: Waiting) => {
    const at = STEP_ORDER.indexOf(item.mark)
    return at === -1 ? STEP_ORDER.length : at
  }
  const next = new Map<string, Waiting>()
  for (const item of items) {
    if (item.scope !== 'run' || item.run === undefined) continue
    const kept = next.get(item.run)
    if (kept === undefined || rank(item) < rank(kept)) next.set(item.run, item)
  }
  return items.filter(item => item.scope !== 'run' || item.run === undefined || next.get(item.run) === item)
}

/**
 * One project's items, or with none those of the runs with no project, and whether every module
 * answered: only then is it read whole.
 */
async function waitingIn(project: ProjectSummary | undefined, app: Pick<App, 'attention' | 'runs'>): Promise<{ id: string; items: Waiting[]; whole: boolean }> {
  const at = { projectId: project?.id ?? SESSIONS_ID, projectName: project?.name ?? '' }
  try {
    const ref: ProjectRef | undefined = project && (await projectRefAt(project.id, project.path))
    const [said, { runs, whole }] = await Promise.all([app.attention({ ...(ref ? { project: ref } : {}), waiting: true }), app.runs(ref)])
    const items = said.items.flatMap((item): Waiting[] => {
      if (!isWaiting(item)) return []
      const run = item.scope === 'run' && item.run !== undefined ? runs.get(item.run) : undefined
      // A run waits on the person only once its agent has stopped. One that committed, pushed or opened its pull
      // request mid-turn and goes on is the agent's still, and is listed under Working.
      if (run?.working) return []
      return [{ ...item, ...at, ...(run?.whose !== undefined ? { words: `${run.whose} · ${item.words}` } : {}), ...(run?.under && run.under.length > 0 ? { under: run.under } : {}) }]
    })
    return { id: at.projectId, items, whole: said.whole && whole }
  } catch {
    return { id: at.projectId, items: [], whole: false }
  }
}

const isWaiting = (item: Attention): item is Attention & { kind: 'waiting' } => item.kind === 'waiting'
