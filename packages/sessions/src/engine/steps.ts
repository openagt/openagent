import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findRun } from '../record-store.js'
import { logDiaryFile, takeInbox } from '@openagt/agent-driver'
import type { AnyDiaryLine, RunCard } from '../record.js'
import { projectsOf, sessionFolder } from '@openagt/git-branches'
import { errorMessage } from '@openagt/git'
import { sessionsHome } from '@openagt/local-data'
import type { ModuleDefinition } from '@openagt/plugins'
import type { RunSkill } from '@openagt/skills/plugin'
import { checkoutOf } from './host.js'
import type { EarlierLeg, Leg } from './leg.js'
import { checkRepository, findProjectRepos, linkItsSkills, makePlace, readBranchBack, readRequestBack, reclaimCheckout, settlePushes, takeAccount, tellCopies, tellHeader, tellHumans, tellProjects } from './package-steps.js'
import { hideLiveDir, inboxPath, liveDir, readLiveCard, readLiveDiary } from './live-card.js'
import { agentAsked, forReaders, markerCard, recordBranchGone, recordRun, writeMarker } from './records.js'
import { detailOf, effortOf, modelOf, sessionTurns } from './session.js'
import type { Step, Steps } from './pipeline.js'
import type { RunContext, RunOutcome, SessionPlugin } from '../plugin.js'

/** A plugin's functions that run in a session. */
type SessionPart = Exclude<keyof SessionPlugin['sessions'], 'agents'>

/** When a plugin's functions run, as a failed session and the log say it. */
const WHEN = { start: 'as the session starts', beforeAgent: 'before the agent starts', end: 'at the end of the session' } as const satisfies Record<SessionPart, string>

/** A module on for a run, with what it does in it, and its package when the distribution lists it by one. */
export interface OnModule {
  module: ModuleDefinition & Partial<SessionPlugin>
  package?: string | undefined
}

/**
 * What the leg `leg` of a run goes through, in this order: the account it works as, its checkout with
 * its skills, what its agent is told, the agent's turns; then, whatever its end, where the work went
 * read back, the record saved and the checkout reclaimed. `on` is the modules on for the run, whose
 * functions (`SessionPlugin`) run where their names say; `skills` is what they give it.
 */
export function stepsOf(leg: Leg, on: readonly OnModule[], skills: readonly RunSkill[]): Steps {
  const { git, github } = leg.here.standIns
  const plugins = (when: SessionPart): Step[] =>
    on.flatMap(({ module, package: name = module.name }) =>
      module.sessions?.[when] ? [{ name: `run ${module.plugin?.label ?? module.name}'s part ${WHEN[when]}`, ...(module.plugin ? { plugin: name } : {}), run: ctx => module.sessions?.[when]?.(ctx) }] : [],
    )
  return {
    work: [
      // First of all: everything of the run that reaches a remote goes as its account, from its checkout's fetch on.
      { name: "work as the run's account", run: ctx => takeAccount(ctx, github) },
      { name: "work in the run's environment", run: ctx => workInEnvironment(ctx, leg) },
      ...plugins('start'),
      { name: "make sure the project's repository is here", run: ctx => checkRepository(ctx, git) },
      { name: 'find the repos the project adds beside its own', run: findProjectRepos },
      { name: 'make the checkout', run: ctx => makePlace(ctx, git) },
      { name: "push to the account's fork where it cannot write to the project, from its checkout and its copies of repos", run: ctx => settlePushes(ctx, github) },
      { name: 'link the skills', run: ctx => linkItsSkills(ctx, skills, git) },
      { name: 'tell the agent where its repos are', run: tellCopies },
      { name: 'tell the agent its projects', run: tellProjects },
      { name: 'tell the agent to name the humans in its commits', run: tellHumans },
      { name: 'tell the agent to open what it posts with its header', run: tellHeader },
      ...plugins('beforeAgent'),
      { name: 'run the agent', run: ctx => runAgent(ctx, leg) },
    ],
    finish: [
      { name: 'read the branch back', run: ctx => readBranchBack(ctx, git) },
      { name: 'read the pull request back', run: ctx => readRequestBack(ctx, leg.agentStarted, github) },
      { name: 'save the record', run: ctx => saveRecord(ctx, leg) },
      { name: 'reclaim the checkout', run: ctx => reclaimCheckout(ctx, git) },
      { name: 'record the branch gone', run: ctx => recordGone(ctx, leg) },
      ...plugins('end'),
    ],
  }
}

/**
 * This process works in the run's environment from here on, as its agent does: what is there for the
 * account the run works as is this process's until the leg ends, so everything of the run that
 * reaches a remote, its marker and its record, its checkout's fetch, goes as that account. The run's
 * mark names the account. A person's run marks itself, and its marker is written now, while its
 * checkout is made and its agent starts: pushing takes seconds, and the person watching the run
 * waits on the agent.
 */
function workInEnvironment(ctx: RunContext, leg: Leg): void {
  leg.leaveEnvironment = intoProcess(ctx.env)
  const account = ctx.facts.github?.account
  if (account !== undefined) leg.mark = { ...leg.mark, gitAccount: account }
  if (leg.earlier !== undefined || leg.marked) return
  const { here } = leg
  leg.card = markerCard({ id: leg.id, startedAt: leg.card.startedAt, prompt: leg.prompt, driver: leg.driver.id, ...modelOf(leg.model), mark: leg.mark })
  leg.marking = writeMarker(leg.repo, leg.card, here.logs).then(
    marked => {
      if (!marked.ok) here.log(`[agent-runner] the run's record could not be written: ${marked.error}`)
    },
    err => here.log(`[agent-runner] the run's record could not be written: ${errorMessage(err)}`),
  )
}

/** Put `env` in this process's environment; answers what puts back what was there. */
function intoProcess(env: Readonly<Record<string, string>>): () => void {
  const before = Object.entries(env).map(([key]) => [key, process.env[key]] as const)
  Object.assign(process.env, env)
  return () => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** How the run ended, as a finishing step reads it: the pipeline says it before the first one. */
function endOf(ctx: RunContext): RunOutcome {
  if (ctx.outcome === undefined) throw new Error(`run ${ctx.id} has not ended`)
  return ctx.outcome
}

/**
 * The session keeps the run's live record itself, the card and the diary under `.openagent/` in
 * the run's own folder ({@link checkoutOf}: the folder it works in, but for a run that works in the
 * project's own, which is no run's), in the run record's shape; this process adds its mark, the pid and
 * the host. A continued run's diary is written there before the session opens, and goes on from
 * where it stopped.
 */
async function runAgent(ctx: RunContext, leg: Leg): Promise<void> {
  leg.agentStarted = new Date().toISOString()
  const workspace = ctx.workspace
  if (workspace === undefined) throw new Error('the run has nowhere to work')
  const branches = ctx.facts['git-branches']
  // Where the run's own work begins, once its checkout says: on its mark for its whole life.
  if (branches?.baseCommit !== undefined) leg.mark = { ...leg.mark, baseCommit: branches.baseCommit }
  // The repos its project added beside the picked ones are the session's as much: on its mark, as one given later is.
  if (branches?.repos !== undefined) leg.mark = { ...leg.mark, repos: branches.repos }
  const own = await checkoutOf(leg.repo, leg.id)
  leg.card = leg.earlier ? await reopenedCard(leg, workspace, own, leg.earlier, branches?.again === true) : await freshCard(leg, workspace, branches?.branch)
  const dir = liveDir(own)
  if (leg.earlier) {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, logDiaryFile(leg.id)), leg.earlier.diary.map(line => JSON.stringify(line) + '\n').join(''))
  }
  // A checkout with an untracked directory in it is a dirty tree, which the branches rule never reclaims.
  await hideLiveDir(own).catch(() => {})
  // The copies of the run's repos, in its session folder: all it has to publish with no project, beside its checkout in one.
  const session = sessionFolder(sessionsHome(), ctx.id)
  const copies = { folders: (leg.mark.repos ?? []).map(repo => join(session, repo.name)), alone: !ctx.project, bringsIn: projectsOf(ctx.env).length > 0 }
  ctx.outcome = await sessionTurns(leg, { workspace, own }, dir, ctx.signal, ctx.env, ctx.asking, ctx.context, copies)
}

/**
 * A fresh run's card, which seeds its live record. A run another tool marked carries what only
 * that tool knows, such as a name it gave the run: this process builds its card from its own
 * arguments, which never held it, so without reading the marker back, a run would lose those
 * fields the moment it ends, which is when a person and the tool that started it read them.
 */
async function freshCard(leg: Leg, workspace: string, branch: string | undefined): Promise<RunCard> {
  const { here, mark } = leg
  const marked = leg.marked ? await findRun(leg.repo, leg.id).catch(() => undefined) : undefined
  return carried(marked, {
    id: leg.id,
    startedAt: leg.card.startedAt,
    turnStartedAt: leg.card.startedAt,
    status: 'running',
    intent: leg.prompt,
    driver: leg.driver.id,
    ...modelOf(leg.model),
    ...effortOf(leg.effort),
    ...(branch !== undefined ? { branch } : {}),
    caller: { runner: mark, pid: here.pid, host: here.host, ...forReaders(mark, agentAsked(leg.driver.id, leg.model, leg.effort)), kind: 'prompt', workspace },
  })
}

/**
 * This run's card with what only the tool that marked it knew: every field of the marker this
 * process did not build itself, and the same for the writer's own `caller` keys: whatever the tool
 * that marked the run wrote there comes through — the rule a card is read and written by, that a
 * writer keeps the fields it does not know (#2104), applied to a run writing its own record.
 *
 * What this process does know wins: it is running, so its status, its branch, its checkout and its
 * pid are the true ones, and a stale marker never speaks over them.
 */
function carried(marked: RunCard | undefined, card: RunCard): RunCard {
  if (marked === undefined) return card
  const theirs = Object.fromEntries(Object.entries(marked).filter(([key]) => !(key in card)))
  const caller = Object.fromEntries(Object.entries(marked.caller ?? {}).filter(([key]) => !(key in (card.caller ?? {}))))
  return { ...theirs, ...card, ...(Object.keys(caller).length > 0 ? { caller: { ...caller, ...card.caller } } : {}) }
}

/**
 * A continued run's card: its record written running again over the ended one, so every reader
 * sees the run in flight, with this leg's mark and when it began. What the leg that ended left in the inbox it did
 * not take is never this leg's to send.
 */
async function reopenedCard(leg: Leg, workspace: string, own: string, earlier: EarlierLeg, branchMadeAgain: boolean): Promise<RunCard> {
  const { here, mark } = leg
  await takeInbox(inboxPath(own))
  const now = here.clock()
  const running: RunCard = { ...leg.card, status: 'running', turnStartedAt: now, promptedAt: now, caller: { ...leg.card.caller, runner: mark, pid: here.pid, host: here.host, ...forReaders(mark, agentAsked(leg.driver.id, leg.model, leg.effort)), workspace } }
  delete running.endedAt
  // A level taken away by this resume is no longer the run's, for its readers either.
  if (mark.publish === undefined) delete running.caller?.['publish']
  // A record that says its work was landed lost its branch to that. On a branch made again the
  // work is new and not landed: left on the record, every reader would go on saying it is.
  if (branchMadeAgain) delete running.caller?.['landed']
  const reopened = await recordRun(leg.repo, running, earlier.diary, here.logs)
  if (!reopened.ok) here.log(`[agent-runner] the run's record could not be written: ${reopened.error}`)
  return running
}

/**
 * The record: the two files the session kept, copied onto the branch unchanged, with where the
 * work ended up, as git-branches and github found it. A session that kept none never started: the
 * card the run had says how it ended, and its diary gets the ended line. The run's own marker
 * lands first.
 */
async function saveRecord(ctx: RunContext, leg: Leg): Promise<void> {
  const { here, live } = leg
  const end = endOf(ctx)
  // A name asked for as the run began is on its card by now, or never will be.
  leg.named?.stop.abort()
  const branch = ctx.facts['git-branches']?.branch
  const { pr, earlierPrs, copyPrs } = ctx.facts.github ?? {}
  // What is kept under the writer's key beside the card's own facts: the earlier requests, and the copies'.
  const callerFacts = { ...(earlierPrs ? { earlierPrs } : {}), ...(copyPrs?.length ? { copyPrs: copyPrs.map(({ repo, number, url, branch }) => ({ repo, number, url, ...(branch !== undefined ? { branch } : {}) })) } : {}) }
  const keeps = Object.keys(callerFacts).length > 0
  const where = { ...(branch !== undefined ? { branch } : {}), ...(pr ? { pr } : {}) }
  let kept: RunCard | undefined
  let diary: AnyDiaryLine[] | undefined
  if (live && ctx.workspace !== undefined) {
    await live.patch({ ...where, ...(keeps ? { caller: callerFacts } : {}) })
    await live.settled()
    const own = await checkoutOf(leg.repo, leg.id)
    kept = await readLiveCard(own, leg.id)
    diary = await readLiveDiary(own, leg.id)
  }
  const card = kept ?? { ...leg.card, status: end.status, endedAt: here.clock(), ...where, ...(keeps ? { caller: { ...leg.card.caller, ...callerFacts } } : {}) }
  const detail = detailOf(end)
  // A pause is OpenAgent's: the ended line says why it paused the run, as the session's own does.
  const by = end.status === 'paused' ? ({ openagent: 'restart' } as const) : undefined
  diary ??= [...(leg.earlier?.diary ?? []), { kind: 'ended', status: end.status, ...(detail !== undefined ? { detail } : {}), ...(by !== undefined ? { by } : {}), at: card.endedAt ?? here.clock() }]
  await leg.marking
  const recorded = await recordRun(leg.repo, card, diary, here.logs)
  if (!recorded.ok) here.log(`[agent-runner] the run's record could not be written: ${recorded.error}`)
  leg.recorded = { card, diary }
}

/**
 * The record again without its branch when the reclaim deleted that branch: one that held nothing
 * goes with its checkout, and the record must not name a branch that is gone. Written after the
 * reclaim rather than reclaiming first, so the record never says `running` with no checkout behind it.
 */
async function recordGone(ctx: RunContext, leg: Leg): Promise<void> {
  const reclaimed = ctx.facts['git-branches']?.reclaimed
  if (!leg.recorded || !reclaimed?.reclaimed || !reclaimed.deleted) return
  const rewritten = await recordBranchGone(leg.repo, leg.recorded.card, leg.recorded.diary, reclaimed.deleted, leg.here.logs)
  if (rewritten && !rewritten.ok) leg.here.log(`[agent-runner] the run's record could not be written: ${rewritten.error}`)
}
