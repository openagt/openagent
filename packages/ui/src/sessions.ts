import type { By, DriverReadiness, InboxLine } from '@openagt/agent-driver'
import type { ProjectRef, RunAct, RunFacts, RunFeedEvent, RunRef, RunRequest, RunSummary, RunsWanted } from '@openagt/hooks'

/**
 * This computer's sessions, as the dashboard starts, steers and reads them: a parameter of its
 * command (`CliOptions.sessions`), which the distribution gives from `@openagt/sessions`
 * (`localHost`). The dashboard runs no agent and reads no session's files itself.
 */
export interface Sessions {
  /** What would stop a session started with these options, asked before the Start: problems do, warnings do not. */
  check(request: Pick<RunRequest, 'project' | 'options'>): Promise<DriverReadiness>
  /** Start a session, answered as soon as it has its id: it goes on on its own. */
  start(request: RunRequest): Promise<{ id: string }>
  /**
   * Say one line to a session: a working one takes it between two of its agent's steps, or when its
   * turn ends for a line sent for later; one that has ended goes on with a message or an answer.
   */
  steer(run: RunRef, line: InboxLine): Promise<void>
  /**
   * Stop a working session: politely, letting the agent end its turn where it is; with `force`, at once.
   * `by`, who stopped it, goes in its log.
   */
  stop(run: RunRef, opts?: { force?: boolean; by?: By }): Promise<void>
  /**
   * Write in a session's log what was done to it from outside its agent, and by whom (a press on its
   * page: a push, a merge): the `act` its page shows where it happened.
   */
  note(run: RunRef, act: RunAct): Promise<void>
  /**
   * Delete a session that is not working: its checkout, whatever it holds, and its record, so no list
   * has it any more. Its branch and their commits stay: they are git's.
   */
  delete(run: RunRef): Promise<void>
  /**
   * Write down on a session's record what a module found out about it once its process was gone: the
   * pull request a press opened (`github.pr`), the work a press landed (`git-branches.landed`, the
   * branch's last commit, with `baseCommit`, the commit its work began at).
   */
  record(run: RunRef, facts: RunFacts): Promise<void>
  /** The sessions of a project, or those with no project, newest first: a working one as it stands now. */
  list(project?: ProjectRef, wanted?: RunsWanted): Promise<RunSummary[]>
  /**
   * A session's events from its start, the end-of-replay marker once they are in, then each one as it
   * comes with the message the agent is writing, until `signal` aborts; nothing for one that is not
   * here. A session that ended is followed still: a resume brings it more.
   */
  events(run: RunRef, signal: AbortSignal): AsyncIterable<RunFeedEvent>
  /** The text a session's log names `name` (`GivenItem.kept`), as it was for the session; none when it is not kept here. */
  kept(name: string): Promise<string | undefined>
}
