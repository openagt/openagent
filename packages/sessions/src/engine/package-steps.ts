import { mkdir } from 'node:fs/promises'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import { sessionsHome } from '@openagt/local-data'
import { worksInFolder } from '../folder/branches-options.js'
import { leaveFolder, openInFolder } from '../folder/in-folder.js'
import { dropScratch, openScratch } from '../folder/scratch.js'
import { SESSION_FOLDER_STAYS, sessionFolder } from '../folder/session-folders.js'
import type { ReleasedFolder, SessionContext } from '../plugin.js'
import { folderPart, folderPartFor } from './folder-part.js'

// Where a session works, and what becomes of it: a checkout of its own, which a module makes and takes back
// (`sessions.folder`, git-branches'), the project's own folder, or, with no project, a folder of its own.

/** What an agent that works in the project's own folder is told with its prompt: the branches skill, written for a checkout of its own, says the rest. */
export const IN_FOLDER_LINE =
  "You work in the project's own folder, not in a checkout of your own: the person has it open, and may have uncommitted changes in it. Stay on the branch it is on, and leave what you did not change as it is. Create a branch, commit, or push only when a message asks for it."

/**
 * Where the session works, the copies of its repos, and its scratch folder: its commands' scratch
 * files go there, where the person sees them, rather than loose in /tmp. A checkout is on the
 * context as soon as it is made: a session that fails after that still has it reclaimed.
 */
export async function makePlace(ctx: SessionContext, git: GitRunner = nodeGitRunner(ctx.env)): Promise<void> {
  const { id, project } = ctx
  const { base, branch, repos = [] } = ctx.options['git-branches'] ?? {}
  const inFolder = worksInFolder(ctx.options)
  if (inFolder && (base !== undefined || branch !== undefined)) throw new Error("A session that works in the project's folder is on the branch the folder has out: it starts from no other.")
  // The project's own folder is never what a session that is to have a checkout falls back to: one resumed would leave its work behind.
  const takesPart = project && !inFolder ? 'This session works in a checkout of its own' : repos.length + ctx.repos.length > 0 ? 'This session has copies of repos' : undefined
  const part = takesPart === undefined ? folderPart(ctx.plugins) : folderPartFor(ctx.plugins, takesPart)
  await part?.make(ctx)
  if (ctx.workspace === undefined) {
    if (project) {
      await openInFolder(project.dir, id, git)
      ctx.workspace = project.dir
      ctx.context.push({ text: IN_FOLDER_LINE })
    } else {
      ctx.workspace = sessionFolder(sessionsHome(), id)
      await mkdir(ctx.workspace, { recursive: true })
    }
  }
  ctx.env['TMPDIR'] = await openScratch(sessionsHome(), id)
}

/**
 * The session is over: its checkout goes once its work is safe, which the module that made it knows
 * (`sessions.folder.release`). One that waits for an answer keeps it on purpose: the answer resumes it there;
 * so does one paused while OpenAgent restarted, which goes on there. A session with no project works in its
 * folder, kept for the person and for the session going on later. One that worked in the project's folder
 * leaves it as it is, whatever it holds. Its scratch folder goes with its checkout, and here
 * while it holds nothing: its next leg makes it again.
 */
export async function reclaimCheckout(ctx: SessionContext, git?: GitRunner): Promise<void> {
  const facts = (ctx.facts['git-branches'] ??= {})
  facts.reclaimed = await release(ctx, git)
  await dropScratch(sessionsHome(), ctx.id, 'empty')
}

async function release({ id, project, workspace, options, outcome, facts, plugins }: SessionContext, git?: GitRunner): Promise<ReleasedFolder> {
  const inFolder = worksInFolder(options)
  if (project && inFolder) await leaveFolder(project.dir, id, git).catch(() => {})
  if (workspace === undefined) return { reclaimed: false, reason: 'no checkout' }
  if (outcome?.status === 'waiting' || outcome?.status === 'paused') return { reclaimed: false, reason: outcome.status }
  if (!project) return { reclaimed: false, reason: SESSION_FOLDER_STAYS }
  const baseCommit = facts['git-branches']?.baseCommit
  const released = await folderPart(plugins)?.release({ id, project, ...(inFolder ? {} : { checkout: workspace }), ...(baseCommit !== undefined ? { baseCommit } : {}), keepEmpty: true, copies: true })
  return inFolder || released === undefined ? { reclaimed: false, reason: "it worked in the project's folder" } : released
}
