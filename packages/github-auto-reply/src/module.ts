import { callerEnv, readTeam, teammateOf, teamPath, type TeamCaller } from '@openagt/team'
import { defineModule, OPENAGENT_DIR } from '@openagt/plugins'
import { PROJECTS } from '@openagt/projects'
import { sessionsHome } from '@openagt/local-data'
import type { AppContext, AppLifecycle, UiPlugin } from '@openagt/ui/plugin'
import type { RunContext, SessionPlugin } from '@openagt/sessions/plugin'
import { dashboardUrl } from '@openagt/local-data/secure-address'
import { mkdir } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { handWhileWorking, listRuns, lockHolder, readyToRun, runIdFrom, startResume, startRun, wholeDiary, workingCard, type SpawnedResume, type SpawnedRun } from '@openagt/sessions'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import { isPidAlive } from '@openagt/agent-driver'
import { accountLogins, accountsRoot, ghAs, nodeGhRunner, peopleLogins } from '@openagt/github'
import type { GithubPlugin } from '@openagt/github/plugin'
import { calledHere, runsHere } from './accounts-here.js'
import { listRunsOnIssues } from './issues.js'
import { REPLY, forgetLooks } from './replies.js'
import { OWED_ENV, owedForPath, owedPath, takeOwed } from './owed.js'
import { LOOK_EVERY_MS, lookUnheard, type PlacedRun, type UnheardDeps, type UnheardStart } from './unheard.js'

/** What a run is told once in its conversation: OpenAgent brings it the comments on its pull requests, its callers' and their teammates' next words where it was called, and maintainers' words on every thread it opened, works on or wrote on, so it never looks for them itself, and how it clears one. */
export const BRINGS_COMMENTS =
  'OpenAgent brings you new comments on your pull requests, what whoever called you on an issue or a pull request, or a teammate of theirs, writes there next, and what a maintainer writes on an issue you work on (you are assigned to it, commented on it, or opened a pull request that closes it), open or closed, or on any issue, pull request or discussion you opened or wrote on, as messages, as they come: do not look for new ones on GitHub yourself. Put 🚀 on each one you answer or act on, a short answer too, before you start on it, so its writer sees an agent works on it: `github-auto-reply working <its address>`. An "ok" to your plan or a pick among your options is one you act on, also when you have no reply to write. Once you have answered one, where it was written, or done what it asks, clear it: `github-auto-reply owed done <its address>`. One that changes nothing in what you do and needs no answer, or is not for you, gets ❤️ instead, so its writer sees an agent read it: `github-auto-reply left <its address>`, which clears it too.'

/**
 * The run's agent is handed where its owed list is, for the command that clears a line of it, and
 * told that OpenAgent brings it its pull requests' comments and its callers' and their teammates' next words, and how it clears one: one channel, so
 * it never answers a comment twice (vikejs/vike#3841). Said on every leg, the session hands it only
 * to a conversation that does not have it (#2527): a resume's has it, a fresh one does not. A run
 * started for a thread owes, from its start, the comments it was started for: they waited under
 * the thread's address and the account it works as, and the agent may answer one before any look sees the run.
 */
async function bringsComments(ctx: RunContext): Promise<void> {
  const dir = ctx.project?.dir ?? sessionsHome()
  ctx.env[OWED_ENV] = owedPath(dir, ctx.id)
  ctx.context.push({ text: BRINGS_COMMENTS })
  if (ctx.resume === undefined && ctx.for !== undefined) {
    // Kept by the account the check started it as; with none, the account runs use, which the run's profile may have named since.
    const account = ctx.options.github?.account
    if (account !== undefined) await takeOwed(owedForPath(dir, ctx.for, account), owedPath(dir, ctx.id))
    await takeOwed(owedForPath(dir, ctx.for), owedPath(dir, ctx.id))
  }
}

/** The repositories, `owner/name`, of the projects `app` is on in, on GitHub: their reply check reads them. */
async function coveredBy(app: AppContext): Promise<string[]> {
  return (await app.projects()).flatMap(project => (project.remote?.startsWith('github.com/') ? [project.remote.slice('github.com/'.length)] : []))
}

/** The run a session started for a call off this machine's projects is: the reply row's, for the thread, for its caller, as the account called. */
export function unheardRun(start: UnheardStart, caller: TeamCaller | undefined, startedAt: string): SpawnedRun {
  return { id: runIdFrom(startedAt), startedAt, mark: true, prompt: start.prompt, attached: start.attached, for: start.for, row: REPLY, calledBy: start.by, gitAccount: start.account, env: callerEnv(caller) }
}

/** The plugin's name: a run its watcher wakes goes on with it, wherever it is switched off. */
export const PLUGIN = 'github-auto-reply'

/**
 * The resume of a thread's session with the next words there: the reply row's, for their writer when one person wrote
 * them, with this plugin, so a run of a project that has it off still gets its command and its owed list (#2770).
 */
export function unheardResume(id: string, text: string, by: string | undefined): SpawnedResume {
  return { id, text, row: REPLY, plugin: PLUGIN, ...(by !== undefined ? { calledBy: by } : {}) }
}

/** Every run of this machine where it is kept: the sessions with no project, and each project's on this computer's list, as each stands. */
async function everyRun(app: AppContext): Promise<PlacedRun[]> {
  const projects = await app.settings.get(PROJECTS).catch((): { path: string }[] => [])
  const homes = [sessionsHome(), ...projects.map(project => project.path)]
  const each = await Promise.all(homes.map(async home => Promise.all((await listRuns(home).catch(() => [])).map(async card => ({ card: await workingCard(home, card).catch(() => card), home })))))
  return each.flat()
}

/** The watcher's hands on this machine: its accounts' notifications, and its runs, of every project and none. */
export function unheardDeps(app: AppContext): UnheardDeps {
  const home = sessionsHome()
  const gh = nodeGhRunner()
  return {
    agents: () => accountLogins(accountsRoot()),
    people: () => peopleLogins(),
    covered: () => coveredBy(app),
    ghAs: login => ghAs(login, { gh, cwd: homedir(), env: process.env }),
    calledAs: (writer, named) => calledHere(app.settings, writer, named),
    runs: () => everyRun(app),
    diary: run => wholeDiary(run.home, run.card.id),
    dashboard: () => dashboardUrl(process.env),
    runsAs: () => runsHere(app.settings),
    host: hostname(),
    notReady: async account => {
      const ready = await readyToRun(app.plugins, home, undefined, { login: account })
      return ready.problems.length > 0 ? ready.problems.join(' ') : undefined
    },
    // As the reply row starts a run for a thread: for it, for its caller, as the account; the run marks itself, as a person's does.
    start: async start => {
      await mkdir(join(home, OPENAGENT_DIR), { recursive: true })
      const caller = teammateOf(await readTeam(teamPath(process.env)), start.by)
      await startRun(home, unheardRun(start, caller, new Date().toISOString()))
    },
    hand: (run, message, now) => handWhileWorking(run.home, run.card.id, message, { now }),
    resume: async (run, text, by) => {
      if ((await lockHolder(run.home, run.card.id, isPidAlive)) !== undefined) return false
      await startResume(run.home, unheardResume(run.card.id, text, by))
      return true
    },
    owed: run => owedPath(run.home, run.card.id),
    owedFor: (thread, account) => owedForPath(home, thread, account),
    keptAt: join(home, OPENAGENT_DIR, 'github-auto-reply', 'unheard.json'),
    log: line => console.log(line),
  }
}

/**
 * The watcher of the pings on repositories no project here reads (`unheard.ts`): a look every
 * minute, one at a time, while the plugin is on in some project, as it stops with the app.
 */
export function unheardLifecycle(look: (app: AppContext) => Promise<void> = app => lookUnheard(unheardDeps(app)), everyMs = LOOK_EVERY_MS): Pick<AppLifecycle, 'started' | 'stopping'> {
  let looking: Promise<void> = Promise.resolve()
  return {
    started(app) {
      const once = (): Promise<void> =>
        (looking = looking
          .then(async () => {
            if (!app.signal.aborted && (await app.projects()).length > 0) await look(app)
          })
          .catch((err: unknown) => console.log(`[github-auto-reply] the pings off this machine's projects could not be read: ${err instanceof Error ? err.message : String(err)}`)))
      void once()
      const timer = setInterval(() => void once(), everyMs)
      timer.unref()
      app.signal.addEventListener('abort', () => clearInterval(timer), { once: true })
    },
    async stopping() {
      await looking
    },
  }
}

/**
 * github-auto-reply, a plugin kept per project (#2394): an agent whose pull request got a
 * maintainer's comment, a red check or a conflict answers it, and one whose pull request is merged goes on. Where its Enabled row is on, the
 * project's runs get its skill, whose front matter is the scheduler's row; the row's check is this
 * package's command, `github-auto-reply replies`, which also has an agent answer each new issue someone who can write to
 * the project opened (#2588), as a call of theirs, its 👀 put as the check sees it, on its opener's comments in it too. What the check keeps in a project's clone goes
 * when the project is removed. A session's page shows what its run owes on GitHub (`./dashboard`).
 * While it is on in some project, a ping of one of its agent accounts by one of this OpenAgent's
 * people on any other repository starts a session with no project for it (`unheard.ts`, #2758), as does
 * what they write there on a thread the account opened, or wrote on, whose session is not found (#3035, #3037).
 */
export default defineModule<SessionPlugin & GithubPlugin & SkillsPlugin & UiPlugin>({
  name: PLUGIN,
  // Its skill's row is the scheduler's: switched on, Automations comes on with it, which switches the row on and starts the scheduler.
  plugin: { scope: 'project', label: 'GitHub replies', about: 'Wakes an agent when its pull request gets a comment, a red check or a conflict, or is merged.', needs: ['scheduled-agents'] },
  ui: { lifecycle: { ...unheardLifecycle(), projectRemoved: project => forgetLooks(project.dir) } },
  skills: {
    // Its command is the check's, by name: on the PATH of the check and of the run.
    runSkills: () => [{ name: REPLY, dir: new URL('../', import.meta.url), command: 'github-auto-reply' }],
  },
  sessions: { beforeAgent: bringsComments },
  github: {
    // A run started for an issue is assigned to it while it works: a plugin that keeps work by issue leaves it to that run.
    issueAssignedAgents: ({ project }) => listRunsOnIssues(project.dir).catch(() => []),
  },
})
