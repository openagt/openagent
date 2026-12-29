import { copyRepos, makeCheckout, nodeGitRunner, openScratch, projectsToAdd, readBranch, reclaim, worksInFolder, type GitBranchesFacts } from '@openagt/git-branches'
import { HEADER_LINE, humansLine, pushToFork, readRequest, workAsAccount, type GithubRunDeps } from '@openagt/github'
import { sessionsHome } from '@openagt/local-data'
import type { GitRunner } from '@openagt/git'
import { copiesLine, findBeside, listedProjects, repositoryHere } from '@openagt/projects'
import { linkSkills } from '@openagt/skills'
import type { RunSkill } from '@openagt/skills/plugin'
import type { RunContext } from '../plugin.js'
import { defaultLogin } from '../profiles-setting.js'

// The steps of a session that the packages under this one do: git-branches, github, projects and
// skills. They know no session: each function of theirs is handed what it asks for, and what it
// answers is put on the session's context here, for the steps after it.

/** The agent is told `line` with its first prompt. */
function tell(ctx: RunContext, line: string | undefined): void {
  if (line !== undefined) ctx.context.push({ text: line })
}

/** What git-branches found out, over what was known. */
function found(ctx: RunContext, facts: GitBranchesFacts | undefined): void {
  if (facts !== undefined) ctx.facts['git-branches'] = { ...ctx.facts['git-branches'], ...facts }
}

/** Whether the session works as one of OpenAgent's GitHub accounts: what it commits and posts otherwise is the person's own. */
const worksAsAccount = (ctx: RunContext): boolean => ctx.facts.github?.account !== undefined

/** The account the session works as on GitHub: its environment gets what the account needs, and its record names it. */
export async function takeAccount(ctx: RunContext, deps?: GithubRunDeps): Promise<void> {
  const account = await workAsAccount({ id: ctx.id, project: ctx.project, options: ctx.options.github, caller: ctx.options.caller, inFolder: worksInFolder(ctx.options), defaultLogin: await defaultLogin(ctx.settings) }, deps)
  if (account === undefined) return
  Object.assign(ctx.env, account.env)
  ctx.facts.github = { ...ctx.facts.github, account: account.login }
}

export async function checkRepository(ctx: RunContext, git?: GitRunner): Promise<void> {
  if (ctx.project) await repositoryHere(ctx.project, ctx.settings, git)
}

export async function findProjectRepos(ctx: RunContext): Promise<void> {
  const beside = ctx.project ? await findBeside(ctx.project, ctx) : []
  if (beside.length > 0) ctx.facts.projects = { ...ctx.facts.projects, beside }
}

/**
 * Where the session works, the copies of its repos, and its scratch folder: its commands' scratch
 * files go there, where the person sees them, rather than loose in /tmp. The checkout is on the
 * context as soon as it is made: a session that fails after that still has it reclaimed.
 */
export async function makePlace(ctx: RunContext, git: GitRunner = nodeGitRunner(ctx.env)): Promise<void> {
  const { id, project, settings } = ctx
  const options = ctx.options['git-branches']
  const checkout = await makeCheckout({ id, project, options, ...(ctx.resume ? { resumed: { branch: ctx.facts['git-branches']?.branch } } : {}), settings }, git)
  ctx.workspace = checkout.workspace
  found(ctx, checkout.facts)
  tell(ctx, checkout.tell)
  if (project) found(ctx, await copyRepos(id, { repos: options?.repos, beside: ctx.facts.projects?.beside }, git))
  ctx.env['TMPDIR'] = await openScratch(sessionsHome(), id)
}

export async function settlePushes(ctx: RunContext, deps?: GithubRunDeps): Promise<void> {
  const settled = await pushToFork({ publish: ctx.options.publish, project: ctx.project, workspace: ctx.workspace, copies: ctx.facts['git-branches']?.copies, env: ctx.env }, deps)
  Object.assign(ctx.env, settled.env)
  for (const line of settled.tell) tell(ctx, line)
}

export async function linkItsSkills(ctx: RunContext, skills: readonly RunSkill[], git?: GitRunner): Promise<void> {
  const { id, project, workspace, settings } = ctx
  if (workspace === undefined) return
  ctx.env['PATH'] = await linkSkills({ id, project, workspace, inFolder: worksInFolder(ctx.options), options: ctx.options.skills, path: ctx.env['PATH'], settings }, skills, git)
}

/**
 * Where the copies of its repos made for this start are. A session with no project starts in the
 * folder that holds them, and is told only of the ones a resume made beside the ones it had. A
 * resumed session that has its copies already is not told again.
 */
export function tellCopies(ctx: RunContext): void {
  const copies = ctx.facts['git-branches']?.copies
  if (copies && copies.made.length > 0 && (ctx.project || ctx.resume)) tell(ctx, copiesLine(copies))
}

export async function tellProjects(ctx: RunContext): Promise<void> {
  const { projects: picked, repos } = ctx.options['git-branches'] ?? {}
  // A session with no project is handed the person's projects (Any projects): the ones its options
  // name, else the ones on this computer's list.
  const projects = picked ?? (ctx.project ? [] : await listedProjects(ctx.settings))
  const added = projectsToAdd(ctx.id, { inProject: ctx.project !== undefined, projects, repos, resumed: ctx.resume !== undefined })
  Object.assign(ctx.env, added.env)
  tell(ctx, added.tell)
}

export async function tellHumans(ctx: RunContext): Promise<void> {
  if (worksAsAccount(ctx)) tell(ctx, await humansLine(ctx.options.caller, ctx.project?.dir))
}

export function tellHeader(ctx: RunContext): void {
  if (worksAsAccount(ctx)) tell(ctx, HEADER_LINE)
}

/** The branch the agent left its work on. A session's own folder has none. */
export async function readBranchBack(ctx: RunContext, git?: GitRunner): Promise<void> {
  const facts = ctx.facts['git-branches']
  if (facts?.branch === undefined || ctx.workspace === undefined) return
  facts.branch = await readBranch(ctx.workspace, facts.branch, git)
}

/** The pull requests the session has; `since` is when its agent started in this process, none when it never did. */
export async function readRequestBack(ctx: RunContext, since: string | undefined, deps?: GithubRunDeps): Promise<void> {
  const { id, project, workspace, facts, options } = ctx
  const github = await readRequest({ id, project, workspace, inFolder: worksInFolder(options), calledOn: options.github?.calledOn, work: facts['git-branches'], known: facts.github }, since, deps)
  if (github !== undefined) facts.github = github
}

export async function reclaimCheckout(ctx: RunContext, git?: GitRunner): Promise<void> {
  const { id, project, workspace, outcome } = ctx
  const facts = (ctx.facts['git-branches'] ??= {})
  const goesOn = outcome?.status === 'waiting' || outcome?.status === 'paused' ? outcome.status : undefined
  facts.reclaimed = await reclaim({ id, project, workspace, inFolder: worksInFolder(ctx.options), goesOn, baseCommit: facts.baseCommit }, git)
}
