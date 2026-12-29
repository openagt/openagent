import { contextProjects, resolveProjectPath, type DashboardContext } from './context.js'
import { findComputerModule, findModuleIn } from '../project-modules.js'
import { callModuleFunction, computerHost, liveRoomOf, serverHost, type ComputerHostDeps, type ModuleCallResult } from '../dashboard/module-host.js'
import { distributionApp, projectRefAt, runRefAt } from '../distribution-app.js'
import { SESSIONS_ID } from '../project-address.js'

import type { ProjectRef } from '@openagt/plugins'
import { byField, byOf, type LocalSessions, type RunFacts } from '@openagt/sessions'
import { type InboxLine } from '@openagt/agent-driver'
import type { LiveRoom, RpcHost } from '../rpc.js'
import { callerPerson } from '../team/caller.js'

// A module's functions (`@openagt/ui/rpc`), which the page calls at `/_rpc/<module>/<name>`
// (rpc-serve.ts) and no other way: this file is none of the RPCs the page calls by name.

export type { ModuleCallResult } from '../dashboard/module-host.js'

/**
 * Call function `name` of a module's server part in one project (`@openagt/ui/rpc`): how a
 * module's browser part reads, or changes, what a command cannot answer fast enough. Refused for
 * an unknown project, a package that is neither a module of that project nor this computer's, and a
 * module with no server part. With `null` for the project, it is a call of a package that is this
 * computer's, in no project ({@link callComputerModule}).
 */
export async function callModule(ctx: DashboardContext, projectId: string | null, pkg: string, name: string, input: unknown): Promise<ModuleCallResult> {
  if (projectId === null) return callComputerModule(ctx, pkg, name, input)
  const found = await projectModule(ctx, projectId, pkg)
  if (!found.ok) return found
  // What a module does may start a session of the project, or end one: the pages that list them are told at once.
  return callModuleFunction(found.server, name, found.host, input, { changed: () => ctx.runsWatch.poke(found.host.root) })
}

/**
 * Where room `room` of a module's live function `name` is kept, in one project (`@openagt/ui/rpc`'s
 * `live`): none for an unknown project, a package that is no module of it, or a room the module
 * does not have.
 */
export async function moduleLiveRoom(ctx: DashboardContext, projectId: string, pkg: string, name: string, room: string): Promise<LiveRoom | undefined> {
  const found = await projectModule(ctx, projectId, pkg)
  return found.ok ? liveRoomOf(found.server, name, found.host, room) : undefined
}

/** A module's server part in one project, and the host its functions are given there; or why there is none. */
async function projectModule(ctx: DashboardContext, projectId: string, pkg: string): Promise<{ ok: true; server: string; host: RpcHost } | { ok: false; error: string }> {
  const root = await resolveProjectPath(projectId)
  const module = root ? await findModuleIn(root, pkg).catch(() => undefined) : undefined
  if (!root) return { ok: false, error: 'unknown project' }
  if (!module) return { ok: false, error: `${pkg} is no module of this project` }
  if (!module.server) return { ok: false, error: `${pkg} has no server part` }
  const { sessions } = ctx
  const project = projectOnce(projectId, root)
  const host = serverHost(root, await distributionApp(), {
    ...computerDeps(sessions),
    project,
    runs: async wanted => sessions.list(await project(), wanted),
    questions: async agentId => sessions.questions(await runRefAt(projectId, root, agentId)).catch(() => []),
    say: (agentId, line) => sayFor(sessions, projectId, root, agentId, line),
    record: (agentId, facts) => recordFor(sessions, projectId, root, agentId, facts),
    note: async (agentId, act) => {
      try {
        await sessions.note(await runRefAt(projectId, root, agentId), act)
      } catch {
        // Unwritten: the press it says still did what it did.
      }
    },
  })
  return { ok: true, server: module.server, host }
}

/** What every function is handed of this computer: its projects and its sessions. */
const computerDeps = (sessions: LocalSessions): ComputerHostDeps => ({
  projects: async () => Promise.all((await contextProjects().list()).map(project => projectRefAt(project.id, project.path))),
  sessions,
})

/** The project `projectId` at `root`, as a module is given it, read once for the call and only when asked: a session with no project is none. */
function projectOnce(projectId: string, root: string): () => Promise<ProjectRef | undefined> {
  let project: Promise<ProjectRef | undefined> | undefined
  return () => (project ??= projectId === SESSIONS_ID ? Promise.resolve(undefined) : projectRefAt(projectId, root))
}

/** Say one line to run `agentId`, in the project at `root`. A message or an answer a press says is the person's who pressed it: the line says who, unless it does already. */
async function sayFor(sessions: LocalSessions, projectId: string, root: string, agentId: string, line: InboxLine): Promise<void> {
  const by = line.kind === 'message' || line.kind === 'answer' ? byField(byOf(line.by) ?? callerPerson()) : {}
  await sessions.steer(await runRefAt(projectId, root, agentId), { ...line, ...by })
}

/**
 * Write `facts` down on run `agentId`'s record, in the project at `root`: what a module's press did,
 * such as the pull request it opened. The record is what its page reads once the branch is gone.
 */
async function recordFor(sessions: LocalSessions, projectId: string, root: string, agentId: string, facts: RunFacts): Promise<void> {
  await sessions.record(await runRefAt(projectId, root, agentId), facts)
}

/**
 * Call function `name` of the server part of a package that is this computer's, in no project:
 * what such a module keeps is the computer's or the person's (their name and picture), so it is
 * read and changed with no project added, here only. Refused for any other package.
 */
async function callComputerModule({ sessions }: DashboardContext, pkg: string, name: string, input: unknown): Promise<ModuleCallResult> {
  const module = await findComputerModule(pkg).catch(() => undefined)
  if (!module) return { ok: false, error: `${pkg} is not this computer's` }
  if (!module.server) return { ok: false, error: `${pkg} has no server part` }
  return callModuleFunction(module.server, name, computerHost(await distributionApp(), computerDeps(sessions)), input)
}
