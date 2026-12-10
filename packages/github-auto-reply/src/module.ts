import { defineModule, RunOrder, sessionsHome, type RunContext } from '@openagt/hooks'
import { homedir } from 'node:os'
import { nodeGhRunner, type GhRunner } from '@openagt/github'
import { ANSWER_ISSUE, REPLY, forgetLooks } from './replies.js'
import { OWED_ENV, owedForPath, owedPath, takeOwed } from './owed.js'

/** What a run is told once in its conversation: OpenAgent brings it the comments on its pull requests, and its callers' and their teammates' next words where it was called, so it never looks for them itself, and how it clears one. */
export const BRINGS_COMMENTS =
  'OpenAgent brings you new comments on your pull requests, and what whoever called you on an issue or a pull request, or a teammate of theirs, writes there next, as messages, as they come: do not look for new ones on GitHub yourself. Once you have answered one, where it was written, or done what it asks, clear it: `github-auto-reply owed done <its address>`.'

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
  ctx.context.push(BRINGS_COMMENTS)
  if (ctx.resume === undefined && ctx.for !== undefined) {
    // Kept by the account the check started it as; with none, the account runs use, which the run's profile may have named since.
    const account = ctx.options.github?.account
    if (account !== undefined) await takeOwed(owedForPath(dir, ctx.for, account), owedPath(dir, ctx.id))
    await takeOwed(owedForPath(dir, ctx.for), owedPath(dir, ctx.id))
  }
}

/** An issue's address on its git host: the host, the repository's owner and name, and its number. */
const ISSUE_URL = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/issues\/(\d+)$/

/**
 * An answer-issue run puts 👀 on its issue as it starts, so whoever opened it sees an agent took it,
 * as a /reply run's does on the comment it goes on with. Put as the account the run works as
 * (`GH_TOKEN`, set at `RunOrder.ACCOUNTS`), never a person's: a run with no account of OpenAgent's
 * puts none. Once, on the run's first start; one that cannot be put is left, and the run goes on.
 */
export async function seeIssue(ctx: RunContext, gh: GhRunner = nodeGhRunner()): Promise<void> {
  if (ctx.resume !== undefined || ctx.for === undefined || !ANSWER_ISSUE.test(ctx.prompt) || !ctx.env['GH_TOKEN']) return
  const issue = ISSUE_URL.exec(ctx.for)
  if (issue === null) return
  const [, host, owner, repo, number] = issue
  await gh(['api', '--hostname', host!, '-X', 'POST', `repos/${owner}/${repo}/issues/${number}/reactions`, '-f', 'content=eyes'], ctx.project?.dir ?? homedir(), ctx.env).catch(() => undefined)
}

/**
 * github-auto-reply, a plugin kept per project (#2394): an agent whose pull request got a
 * maintainer's comment, a red check or a conflict answers it. Where its Enabled row is on, the
 * project's runs get its skill, whose front matter is the scheduler's row; the row's check is this
 * package's command, `github-auto-reply replies`. Its second skill, answer-issue, has a row of its
 * own, checked by `github-auto-reply issues`: an agent answers each new issue (#2588), its 👀 on the issue as its run starts. What the check keeps in a project's clone goes
 * when the project is removed. A session's page shows what its run owes on GitHub (`./dashboard`).
 */
export default defineModule({
  name: 'github-auto-reply',
  // Its skill's row is the scheduler's: switched on, Automations comes on with it, which switches the row on and starts the scheduler.
  plugin: { scope: 'project', label: 'GitHub replies', about: 'Wakes an agent when its pull request gets a comment, a red check or a conflict.', needs: ['scheduled-agents'] },
  hooks: {
    // Its command is the check's, by name: on the PATH of the check and of the run.
    'run.skills': () => [
      { name: REPLY, dir: new URL('../', import.meta.url), command: 'github-auto-reply' },
      // Its own row, switched on apart: an agent answers each new issue within a minute or two (#2588).
      { name: 'answer-issue', dir: new URL('../commands/answer-issue/', import.meta.url), command: 'github-auto-reply' },
    ],
    'run.step': [
      { order: RunOrder.CONTEXT, name: 'bring the pull requests\' comments', run: bringsComments },
      { order: RunOrder.CONTEXT, name: "put 👀 on the issue an answer-issue run answers", run: ctx => seeIssue(ctx) },
    ],
    'app.lifecycle': { projectRemoved: project => forgetLooks(project.dir) },
  },
})
