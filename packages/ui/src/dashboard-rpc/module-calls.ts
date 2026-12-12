import { contextProjects, resolveProjectPath, runHostOf } from './context.js'
import { findComputerModule, findProjectModule } from '../project-modules.js'
import { callModuleFunction, computerHost, liveRoomOf, serverHost, type ComputerHostDeps, type ModuleCallResult } from '../dashboard/module-host.js'
import { distributionHooks, projectRefAt, runRefAt } from '../distribution-hooks.js'
import { SESSIONS_ID } from '../project-address.js'

import type { ProjectRef, RunFacts, RunFound, RunQuestion, RunRef } from '@openagt/hooks'
import type { LiveRoom, ModuleOn, RpcHost } from '@openagt/hooks/rpc'
import { readRunEvents } from '../store/index.js'
import { pendingChoices, runQuestion } from '../open-choices.js'
import { noteOnRun, sayForModule } from '../dashboard/run-inbox.js'

// A module's functions (`@openagt/hooks/rpc`), which the page calls at `/_rpc/<module>/<name>`
// (rpc-serve.ts) and no other way: this file is none of the RPCs the page calls by name.

export type { ModuleCallResult } from '../dashboard/module-host.js'

/**
 * Call function `name` of a module's server part in one project (`@openagt/hooks/rpc`): how a
 * module's browser part reads, or changes, what a command cannot answer fast enough. Refused for
 * an unknown project, a package that is not a module of that project, and a module with no server
 * part. With `null` for
 * the project, it is a call of a package that is this computer's ({@link callComputerModule}).
 */
export async function callModule(projectId: string | null, pkg: string, name: string, input: unknown): Promise<ModuleCallResult> {
  if (projectId === null) return callComputerModule(pkg, name, input)
  const found = await projectModule(projectId, pkg)
  if (!found.ok) return found
  return callModuleFunction(found.server, name, found.host, input)
}

/**
 * Where room `room` of a module's live function `name` is kept, in one project (`@openagt/hooks/rpc`'s
 * `live`): none for an unknown project, a package that is no module of it, or a room the module
 * does not have.
 */
export async function moduleLiveRoom(projectId: string, pkg: string, name: string, room: string): Promise<LiveRoom | undefined> {
  const found = await projectModule(projectId, pkg)
  return found.ok ? liveRoomOf(found.server, name, found.host, room) : undefined
}

/** A module's server part in one project, and the host its functions are given there; or why there is none. */
async function projectModule(projectId: string, pkg: string): Promise<{ ok: true; server: string; host: RpcHost } | { ok: false; error: string }> {
  const root = await resolveProjectPath(projectId)
  const module = root ? await findProjectModule(root, pkg).catch(() => undefined) : undefined
  if (!root) return { ok: false, error: 'unknown project' }
  if (!module) return { ok: false, error: `${pkg} is no module of this project` }
  if (!module.server) return { ok: false, error: `${pkg} has no server part` }
  const project = projectOnce(projectId, root)
  const host = serverHost(root, await distributionHooks(), {
    ...COMPUTER,
    project,
    find: runsFound(projectId, root),
    questions: agentId => runQuestions(projectId, root, agentId),
    say: (agentId, line) => sayForModule(projectId, root, agentId, line),
    record: (agentId, facts) => recordFor(projectId, root, agentId, facts),
    note: (agentId, act) => noteOnRun(projectId, root, agentId, act),
    modulesOn: async opts => modulesOn(await project(), opts?.every === true),
  })
  return { ok: true, server: module.server, host }
}

/** What every function is handed of this computer: its projects, and OpenAgent's accounts at the git hosts, as the modules' `account.access` answers for them. */
const COMPUTER: ComputerHostDeps = {
  projects: async () => Promise.all((await contextProjects().list()).map(project => projectRefAt(project.id, project.path))),
  accounts: {
    hosts: async () => (await distributionHooks()).gitAccounts.hosts(),
    mergeCommit: async (dir, branch, number) => (await distributionHooks()).gitAccounts.mergeCommit(dir, branch, number),
    runAs: async (dir, login) => (await distributionHooks()).gitAccounts.runAs(dir, login),
    people: async (dir, emails) => (await distributionHooks()).gitAccounts.people(dir, emails),
    push: async (dir, branch) => (await distributionHooks()).gitAccounts.push(dir, branch),
  },
}

/** The project `projectId` at `root`, as a hook is given it, read once for the call and only when asked: a session with no project is none. */
function projectOnce(projectId: string, root: string): () => Promise<ProjectRef | undefined> {
  let project: Promise<ProjectRef | undefined> | undefined
  return () => (project ??= projectId === SESSIONS_ID ? Promise.resolve(undefined) : projectRefAt(projectId, root))
}

/**
 * The modules on in `project` (none: a session with no project), each with the skills it gives its
 * runs and whether it has a step of them; with `every`, every module of the distribution's.
 */
async function modulesOn(project: ProjectRef | undefined, every: boolean): Promise<ModuleOn[]> {
  const hooks = await distributionHooks()
  const where = project ? { project } : {}
  const [on, given, steps] = await Promise.all([every ? hooks.modules : hooks.on(project), hooks.skills(where, { every }), every ? [] : hooks.steps({ ...where, options: {} })])
  return on.map(module => ({
    name: module.name,
    label: module.plugin?.label ?? module.name,
    plugin: module.plugin !== undefined,
    skills: given.filter(skill => skill.module === module.name).map(skill => skill.name),
    steps: every ? module.hooks['run.step'] !== undefined : steps.some(step => step.module === module.name),
  }))
}

/**
 * Where a run of the project at `root` has its work, as its host says it: each run as a host is
 * asked about it, made once for the call, which may ask about one run more than once.
 */
function runsFound(projectId: string, root: string): (agentId: string) => Promise<RunFound | undefined> {
  const refs = new Map<string, Promise<RunRef>>()
  return async agentId => {
    let ref = refs.get(agentId)
    if (!ref) refs.set(agentId, (ref = runRefAt(projectId, root, agentId)))
    const run = await ref
    return (await runHostOf(run)).find(run)
  }
}

/**
 * Write `facts` down on run `agentId`'s record, in the project at `root`, through the run's host
 * (`RunHost.record`): what a module's press did, such as the pull request it opened. The record is
 * what its page reads once the branch is gone.
 */
async function recordFor(projectId: string, root: string, agentId: string, facts: RunFacts): Promise<void> {
  const run = await runRefAt(projectId, root, agentId)
  const host = await runHostOf(run)
  if (!host.record) throw new Error(`A session on ${host.label} keeps no record here.`)
  await host.record(run, facts)
}

/** The questions run `agentId` of the project at `root` still waits on, read off its events (as its host says them) by the rule every surface reads them by. */
async function runQuestions(projectId: string, root: string, agentId: string): Promise<RunQuestion[]> {
  const run = await runRefAt(projectId, root, agentId)
  const events = await readRunEvents(await runHostOf(run), run).catch(() => undefined)
  return pendingChoices(events ?? []).map(runQuestion)
}

/**
 * Call function `name` of the server part of a package that is this computer's, in no project:
 * what such a module keeps is the computer's or the person's (their name and picture), so it is
 * read and changed with no project added, here only. Refused for any other package.
 */
async function callComputerModule(pkg: string, name: string, input: unknown): Promise<ModuleCallResult> {
  const module = await findComputerModule(pkg).catch(() => undefined)
  if (!module) return { ok: false, error: `${pkg} is not this computer's` }
  if (!module.server) return { ok: false, error: `${pkg} has no server part` }
  return callModuleFunction(module.server, name, computerHost(await distributionHooks(), COMPUTER), input)
}
