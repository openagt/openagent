// What the tests of a session with a checkout share: a session run from start to end with git-branches among its modules.
import { hostname } from 'node:os'
import type { GitRunner } from '@openagt/git'
import type { GitPlugin } from '@openagt/git/plugin'
import type { Plugins, ProjectRef, Settings } from '@openagt/plugins'
import { fakePlugins } from '@openagt/plugins/testing'
import type { GitBranchesOptions } from '@openagt/sessions/folder'
import type { ReleasedFolder, SessionContext, SessionPlugin } from '@openagt/sessions/plugin'
import { fakeSession } from '@openagt/sessions/testing'
import { EMPTY_KEPT_MS, makePlace as makePlaceOf, reclaimCheckout, sweep, testSession as testSessionWithout } from '@openagt/sessions/testing/session'
import { inSession } from '../in-session.js'
import { gitBranchesModule } from '../module.js'

/** What a test's session goes through (`testSession` of sessions), with this package's module before the others. */
export function testSession(deps: Parameters<typeof testSessionWithout>[0] = {}): ReturnType<typeof testSessionWithout> {
  return testSessionWithout({ ...deps, before: [gitBranchesModule(deps.git ? { git: deps.git } : {}), ...(deps.before ?? [])] })
}

/** The modules a sweep is handed: this package's, and what `gives` says a git host's gives. */
export function withCheckouts(gives: Partial<GitPlugin> = {}): Plugins {
  return fakePlugins<SessionPlugin & Partial<GitPlugin>>({ ...gives, sessions: inSession() })
}

/**
 * This computer's sweep once {@link EMPTY_KEPT_MS} went by with no message to the sessions: the checkout
 * of one that committed nothing goes, and its empty branch with it. A session's own process is gone.
 * Counted from the real clock: a session's end is written by it, whatever clock the session was given.
 */
export async function sweptWhenKeptOut(repo: string, host: string = hostname()): Promise<void> {
  await sweep(repo, { plugins: withCheckouts(), host, isAlive: () => false, now: () => new Date(Date.now() + EMPTY_KEPT_MS) })
}

/** A session to make a place to work for, or to take it back of, as these tests name what they need of it. */
interface PlaceFor {
  id: string
  project?: ProjectRef
  options?: GitBranchesOptions
  /** Where it worked; none when its checkout was never made. */
  workspace?: string
  inFolder?: boolean
  goesOn?: 'waiting'
  baseCommit?: string | undefined
  settings?: Settings
}

function sessionOf({ id, project, options = {}, workspace, inFolder, goesOn, baseCommit, settings }: PlaceFor, git: GitRunner): SessionContext {
  return fakeSession({
    id,
    ...(project ? { project } : {}),
    options: { 'git-branches': { ...options, ...(inFolder ? { worksIn: 'folder' as const } : {}) } },
    ...(workspace !== undefined ? { workspace } : {}),
    ...(goesOn ? { outcome: { status: goesOn, question: 'Ship it?' } } : {}),
    ...(baseCommit !== undefined ? { facts: { 'git-branches': { baseCommit } } } : {}),
    ...(settings ? { settings } : {}),
    plugins: fakePlugins<SessionPlugin>({ sessions: inSession(git) }),
  })
}

/** Where a session works, as sessions makes it with this package's part, and what its agent is told of it. */
export async function makePlace(session: PlaceFor, git: GitRunner): Promise<{ workspace: string | undefined; tell?: string }> {
  const ctx = sessionOf(session, git)
  await makePlaceOf(ctx, git)
  return { workspace: ctx.workspace, ...(ctx.context[0] ? { tell: ctx.context[0].text } : {}) }
}

/** What becomes of a session's checkout at its end, as sessions takes it back with this package's part. */
export async function reclaim(session: PlaceFor, git: GitRunner): Promise<ReleasedFolder> {
  const ctx = sessionOf(session, git)
  await reclaimCheckout(ctx, git)
  return ctx.facts['git-branches']!.reclaimed!
}

/** The branch the agent left its work on in the checkout `workspace`, made on `branch`. */
export async function readBranch(workspace: string, branch: string, git: GitRunner): Promise<string | undefined> {
  const ctx = fakeSession({ workspace, facts: { 'git-branches': { branch } } })
  await inSession(git).afterAgent!(ctx)
  return ctx.facts['git-branches']?.branch
}
