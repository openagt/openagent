import { callerEnv, readTeam, teammateOf, teamPath, type TeamCaller } from '@openagt/team'
import { defineModule, OPENAGENT_DIR, PROJECTS } from '@openagt/plugins'
import { sessionsHome } from '@openagt/local-data'
import type { AppContext, AppLifecycle, UiPlugin } from '@openagt/ui/plugin'
import type { SessionContext, SessionPlugin } from '@openagt/sessions/plugin'
import { dashboardUrl } from '@openagt/local-data/secure-address'
import { mkdir } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { handWhileWorking, listSessions, lockHolder, readyToRun, sessionIdFrom, startResume, startSession, wholeDiary, workingCard, type SpawnedResume, type SpawnedSession } from '@openagt/sessions'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import { isPidAlive } from '@openagt/agent-driver'
import { repositoryAddress } from '@openagt/git'
import { accountLogins, accountsRoot, ghAs, nodeGhRunner, peopleLogins } from '@openagt/github'
import type { GithubPlugin } from '@openagt/github/plugin'
import { calledHere, runsHere } from './accounts-here.js'
import { AUTO_REPLY, countsAfter, OTHER_REPOS } from './auto-reply.js'
import { listSessionsOnIssues } from './issues.js'
import { REPLY, forgetLooks } from './replies.js'
import { OWED_ENV, owedForPath, owedPath, takeOwed } from './owed.js'
import { LOOK_EVERY_MS, lookUnheard, type PlacedSession, type UnheardDeps, type UnheardStart } from './unheard.js'

/** What a session is told once in its conversation: OpenAgent brings it the comments on its pull requests, its callers' and their teammates' next words where it was called, and maintainers' words on every thread it opened, works on or wrote on, so it never looks for them itself, and how it clears one. */
export const BRINGS_COMMENTS =
  'OpenAgent brings you new comments on your pull requests, what whoever called you on an issue or a pull request, or a teammate of theirs, writes there next, and what a maintainer writes on an issue you work on (you are assigned to it, commented on it, or opened a pull request that closes it), open or closed, or on any issue, pull request or discussion you opened or wrote on, as messages, as they come: do not look for new ones on GitHub yourself. Put 🚀 on each one you answer or act on, a short answer too, before you start on it, so its writer sees an agent works on it: `github-auto-reply working <its address>`. An "ok" to your plan or a pick among your options is one you act on, also when you have no reply to write. Once you have answered one, where it was written, or done what it asks, clear it: `github-auto-reply owed done <its address>`. One that changes nothing in what you do and needs no answer, or is not for you, gets ❤️ instead, so its writer sees an agent read it: `github-auto-reply left <its address>`, which clears it too.'

/**
 * The session's agent is handed where its owed list is, for the command that clears a line of it, and
 * told that OpenAgent brings it its pull requests' comments and its callers' and their teammates' next words, and how it clears one: one channel, so
 * it never answers a comment twice (vikejs/vike#3841). Said on every leg, the session hands it only
 * to a conversation that does not have it (#2527): a resume's has it, a fresh one does not. A session
 * started for a thread owes, from its start, the comments it was started for: they waited under
 * the thread's address and the account it works as, and the agent may answer one before any look sees the session.
 */
async function bringsComments(ctx: SessionContext): Promise<void> {
  const dir = ctx.project?.dir ?? sessionsHome()
  ctx.env[OWED_ENV] = owedPath(dir, ctx.id)
  ctx.context.push({ text: BRINGS_COMMENTS })
  if (ctx.resume === undefined && ctx.for !== undefined) {
    // Kept by the account the check started it as; with none, the account sessions use, which the session's profile may have named since.
    const account = ctx.options.github?.account
    if (account !== undefined) await takeOwed(owedForPath(dir, ctx.for, account), owedPath(dir, ctx.id))
    await takeOwed(owedForPath(dir, ctx.for), owedPath(dir, ctx.id))
  }
}

/** The repositories, `owner/name`, of the projects `app` is on in, on GitHub: their reply check reads them. */
async function coveredBy(app: AppContext): Promise<string[]> {
  return (await app.projects()).flatMap(project => (project.remote?.startsWith('github.com/') ? [project.remote.slice('github.com/'.length)] : []))
}

/** The session a session started for a call off this computer's projects is: the reply automation's, for the thread, for its caller, as the account called. */
export function unheardSession(start: UnheardStart, caller: TeamCaller | undefined, startedAt: string): SpawnedSession {
  return { id: sessionIdFrom(startedAt), startedAt, mark: true, prompt: start.prompt, attached: start.attached, for: start.for, automation: REPLY, calledBy: start.by, gitAccount: start.account, env: callerEnv(caller) }
}

/** The plugin's name: a session its watcher wakes goes on with it, wherever it is switched off. */
export const PLUGIN = 'github-auto-reply'

/**
 * The resume of a thread's session with the next words there: the reply automation's, for their writer when one person wrote
 * them, with this plugin, so a session of a project that has it off still gets its command and its owed list (#2770), on `account` where one is picked for it.
 */
export function unheardResume(id: string, text: string, by: string | undefined, account?: string): SpawnedResume {
  return { id, text, automation: REPLY, plugin: PLUGIN, ...(by !== undefined ? { calledBy: by } : {}), ...(account !== undefined ? { account } : {}) }
}

/** Every session of this computer where it is kept: the sessions with no project, and each project's on this computer's list, as each stands. */
async function everySession(app: AppContext): Promise<PlacedSession[]> {
  const projects = await app.settings.get(PROJECTS).catch((): { path: string }[] => [])
  const homes = [sessionsHome(), ...projects.map(project => project.path)]
  const each = await Promise.all(homes.map(async home => Promise.all((await listSessions(home).catch(() => [])).map(async card => ({ card: await workingCard(home, card).catch(() => card), home })))))
  return each.flat()
}

/**
 * After when the commits pushed on `repo`, `owner/name`, which no project here with the plugin on reads, count, epoch ms: as a person
 * set it for the repos that are no project's; never on a project's with the plugin off.
 */
async function commitsAfter(app: AppContext, repo: string): Promise<number> {
  const projects = await app.settings.get(PROJECTS).catch((): { path: string }[] => [])
  const addresses = await Promise.all(projects.map(project => repositoryAddress(project.path)))
  if (addresses.includes(`github.com/${repo.toLowerCase()}`)) return Infinity
  return countsAfter('commits', (await app.settings.get(AUTO_REPLY))[OTHER_REPOS] ?? {})
}

/** The watcher's hands on this computer: its accounts' notifications, and its sessions, of every project and none. */
export function unheardDeps(app: AppContext): UnheardDeps {
  const home = sessionsHome()
  const gh = nodeGhRunner()
  return {
    agents: () => accountLogins(accountsRoot()),
    people: () => peopleLogins(),
    covered: () => coveredBy(app),
    commitsAfter: repo => commitsAfter(app, repo),
    ghAs: login => ghAs(login, { gh, cwd: homedir(), env: process.env }),
    calledAs: (writer, named) => calledHere(app.settings, writer, named),
    sessions: () => everySession(app),
    diary: session => wholeDiary(session.home, session.card.id),
    dashboard: () => dashboardUrl(process.env),
    runsAs: () => runsHere(app.settings),
    host: hostname(),
    notReady: async account => {
      const ready = await readyToRun(app.plugins, home, undefined, { login: account })
      return ready.problems.length > 0 ? ready.problems.join(' ') : undefined
    },
    // As the reply automation starts a session for a thread: for it, for its caller, as the account; the session marks itself, as a person's does.
    start: async start => {
      await mkdir(join(home, OPENAGENT_DIR), { recursive: true })
      const caller = teammateOf(await readTeam(teamPath(process.env)), start.by)
      await startSession(home, unheardSession(start, caller, new Date().toISOString()))
    },
    hand: (session, message, now) => handWhileWorking(session.home, session.card.id, message, { now }),
    // Loaded as it is asked: every session loads this module, and needs nothing of automations.
    mayGoOn: async session => (await import('@openagt/automations')).mayGoOnByItself(session.home, session.card, { plugins: app.plugins, settings: app.settings }),
    resume: async (session, text, by, account) => {
      if ((await lockHolder(session.home, session.card.id, isPidAlive)) !== undefined) return false
      await startResume(session.home, unheardResume(session.card.id, text, by, account))
      return true
    },
    owed: session => owedPath(session.home, session.card.id),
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
          .catch((err: unknown) => console.log(`[github-auto-reply] the pings off this computer's projects could not be read: ${err instanceof Error ? err.message : String(err)}`)))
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
 * project's sessions get its skill, whose front matter is the automation; the automation's check is this
 * package's command, `github-auto-reply replies`, which also has an agent answer each new issue and discussion someone who can write to
 * the project opened (#2588), as a call of theirs, its 👀 put as the check sees it, on its opener's comments in it too. What nobody
 * asks for in words waits for a person to switch it on, in each repo (Settings › Auto reply, `auto-reply.ts`, #3467). What the check keeps in a project's clone goes
 * when the project is removed. A session's page shows what it owes on GitHub (`./dashboard`).
 * While it is on in some project, a ping of one of its agent accounts by one of this OpenAgent's
 * people on any other repository starts a session with no project for it (`unheard.ts`, #2758), as does
 * what they write there on a thread the account opened, or wrote on, whose session is not found (#3035, #3037). A commit they push
 * to its pull request there is reviewed by the session that made it (#3484).
 */
export default defineModule<SessionPlugin & GithubPlugin & SkillsPlugin & UiPlugin>({
  name: PLUGIN,
  // Its skill's automation comes with the plugin (`with-plugin`): on wherever the plugin is, with no switch of its own.
  plugin: { scope: 'project', label: 'GitHub replies', about: "Lets agents answer your mentions and comments on GitHub. In the repos you turn on in Settings › Auto reply, also new issues and discussions, and failed checks and conflicts of their pull requests." },
  ui: { lifecycle: { ...unheardLifecycle(), projectRemoved: project => forgetLooks(project.dir) } },
  skills: {
    // Its command is the check's, by name: on the PATH of the check and of the session.
    sessionSkills: () => [{ name: REPLY, dir: new URL('../', import.meta.url), command: 'github-auto-reply' }],
  },
  sessions: { beforeAgent: bringsComments },
  github: {
    // A session started for an issue is assigned to it while it works: a plugin that keeps work by issue leaves it to that session.
    issueAssignedSessions: ({ project }) => listSessionsOnIssues(project.dir).catch(() => []),
  },
})
