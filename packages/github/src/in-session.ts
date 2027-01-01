import { isBranchName } from '@openagt/git'
import { worksInFolder } from '@openagt/sessions/folder'
import { defaultLogin } from '@openagt/sessions'
import type { SessionContext, SessionPlugin } from '@openagt/sessions/plugin'
import { humansLine } from './co-authors.js'
import { pushToFork, readRequest, workAsAccount, type GithubSessionDeps } from './session-steps.js'
import { HEADER_LINE } from './session-link.js'

/**
 * What github does in a session (`SessionPlugin`): the account the session works as is taken first of all, so
 * everything of it that reaches GitHub goes as that account; before its agent starts, its pushes are settled and the
 * agent told what working as an account asks of it; and once the agent is done, its pull requests are read back. How
 * each is done is `session-steps.ts`'s: what it answers is put on the session's context here.
 */
export function inSession(deps?: GithubSessionDeps): SessionPlugin['sessions'] {
  return {
    // The branch a pull request goes into ends up on the session's command line: only a branch name goes there.
    refuse: ({ github }) => (github?.prBase !== undefined && !isBranchName(github.prBase) ? `not a branch name: ${String(github.prBase)}` : undefined),
    start: ctx => takeAccount(ctx, deps),
    async beforeAgent(ctx) {
      await settlePushes(ctx, deps)
      // What a session with no account commits and posts is the person's own.
      if (ctx.facts.github?.account === undefined) return
      tell(ctx, await humansLine(ctx.options.caller, ctx.project?.dir))
      tell(ctx, HEADER_LINE)
    },
    afterAgent: ctx => readRequestBack(ctx, deps),
  }
}

/** The agent is told `line` with its first prompt. */
function tell(ctx: SessionContext, line: string | undefined): void {
  if (line !== undefined) ctx.context.push({ text: line })
}

/** The account the session works as on GitHub: its environment gets what the account needs, and its record names it. */
async function takeAccount(ctx: SessionContext, deps?: GithubSessionDeps): Promise<void> {
  const account = await workAsAccount({ id: ctx.id, project: ctx.project, options: ctx.options.github, caller: ctx.options.caller, inFolder: worksInFolder(ctx.options), defaultLogin: await defaultLogin(ctx.settings) }, deps)
  if (account === undefined) return
  Object.assign(ctx.env, account.env)
  ctx.facts.github = { ...ctx.facts.github, account: account.login }
}

/** Its checkout and its copies of repos push to the account's fork where the account cannot write to the project. */
async function settlePushes(ctx: SessionContext, deps?: GithubSessionDeps): Promise<void> {
  const settled = await pushToFork({ publish: ctx.options.publish, project: ctx.project, workspace: ctx.workspace, copies: ctx.facts['git-branches']?.copies, env: ctx.env }, deps)
  Object.assign(ctx.env, settled.env)
  for (const line of settled.tell) tell(ctx, line)
}

/** The pull requests the session has. */
async function readRequestBack(ctx: SessionContext, deps?: GithubSessionDeps): Promise<void> {
  const { id, project, workspace, facts, options } = ctx
  const github = await readRequest({ id, project, workspace, inFolder: worksInFolder(options), calledOn: options.github?.calledOn, work: facts['git-branches'], known: facts.github }, ctx.sessionStarted, deps)
  if (github !== undefined) facts.github = github
}
