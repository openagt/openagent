import { nodeGitRunner, worktreeBranch, type GitRunner } from '@openagt/git'
import { sessionsHome } from '@openagt/local-data'
import { agentBranchName, worksInFolder, worktreePath, type GitBranchesFacts } from '@openagt/sessions/folder'
import type { SessionContext, SessionPlugin } from '@openagt/sessions/plugin'
import { pathWithCommands } from './command-link.js'
import { copiesLine, copyRepos, makeCheckout, projectsToAdd, release } from './session-steps.js'
import { discardWorktree } from './reclaim.js'
import { addSessionRepos, checkedRepos, foundCopies, moreRepos, sessionRepos } from './session-folder.js'
import { OWN_SKILL } from './skill-links.js'

/** The agent is told `line` with its first prompt. */
function tell(ctx: SessionContext, line: string | undefined): void {
  if (line !== undefined) ctx.context.push({ text: line })
}

/** What was found out, over what was known. */
function found(ctx: SessionContext, facts: GitBranchesFacts | undefined): void {
  if (facts !== undefined) ctx.facts['git-branches'] = { ...ctx.facts['git-branches'], ...facts }
}

/** git-branches' part of a session: the session's checkout and its copies of repos, what its agent is told of them, and the branch it left its work on. `git`, for a test. */
export function inSession(git?: GitRunner): SessionPlugin['sessions'] {
  return {
    folder: {
      async make(ctx) {
        const { id, project, settings } = ctx
        const run = git ?? nodeGitRunner(ctx.env)
        const options = ctx.options['git-branches']
        // The repos are named by whoever wrote the options: a name that is no folder's, or a folder that is no repository's, refuses the session, before anything is made.
        await checkedRepos(options?.repos ?? [], run)
        if (project && !worksInFolder(ctx.options)) {
          const checkout = await makeCheckout({ id, project, options, ...(ctx.resume ? { resumed: { branch: ctx.facts['git-branches']?.branch } } : {}), settings }, run)
          ctx.workspace = checkout.workspace
          found(ctx, checkout.facts)
        }
        const copied = await copyRepos(id, { repos: options?.repos, beside: ctx.repos }, run)
        // A session with no project starts in the folder that holds its copies: only a resume given more has new ones to say.
        if (project || (ctx.resume && copied?.copies?.made.length)) found(ctx, copied)
      },
      nameRepos: (folders, session) => (session ? moreRepos(sessionsHome(), session.id, session.repos, folders, git) : sessionRepos(folders, git)),
      async addRepos({ id, repos: have }, folders) {
        const { repos, made, path } = await addSessionRepos(sessionsHome(), id, have, folders, git)
        return { repos, ...(made.length > 0 ? { tell: copiesLine({ folder: path, branch: agentBranchName(id), made }) } : {}) }
      },
      foundRepos: ({ id, repos }) => foundCopies(sessionsHome(), id, repos, git),
      release: session => release(session, git),
      async remove({ dir }, id) {
        const checkout = worktreePath(dir, id)
        const dropped = await discardWorktree(dir, checkout, git ? { git } : {})
        if (!dropped.ok) throw new Error(`its folder ${checkout} is not a git worktree; left alone`)
      },
    },
    /**
     * The `branches` command is on its agent's PATH, and the agent is told where the copies of its repos made for this
     * start are, then which projects it may bring in. A session with no project starts in the
     * folder that holds its copies, and is told only of the ones a resume made beside the ones it had. A
     * resumed session that has its copies already is not told again.
     */
    beforeAgent(ctx) {
      ctx.env['PATH'] = pathWithCommands([OWN_SKILL.package!], ctx.env['PATH'] ?? process.env['PATH'])
      const copies = ctx.facts['git-branches']?.copies
      if (copies && copies.made.length > 0 && (ctx.project || ctx.resume)) tell(ctx, copiesLine(copies))
      const { projects: picked, repos } = ctx.options['git-branches'] ?? {}
      // The person's projects it may bring in (Any projects): the ones its options name, else the ones a module says.
      const added = projectsToAdd(ctx.id, { inProject: ctx.project !== undefined, projects: picked ?? ctx.projects, repos, resumed: ctx.resume !== undefined })
      Object.assign(ctx.env, added.env)
      tell(ctx, added.tell)
    },
    /** The branch the agent left its work on: it renames its branch itself. A session with no branch of its own has none. */
    async afterAgent(ctx) {
      const facts = ctx.facts['git-branches']
      if (facts?.branch === undefined || ctx.workspace === undefined) return
      facts.branch = (await worktreeBranch(ctx.workspace, git).catch(() => undefined)) ?? facts.branch
    },
  }
}
