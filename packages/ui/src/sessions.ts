import type { By, InboxLine } from '@openagt/agent-driver'
import type { ProjectRef } from '@openagt/plugins'
import type { RunFacts, RunQuestion, RunSummary, RunsWanted } from '@openagt/sessions'

/** Which session is meant: its id, and the project it is in; none for a session with no project. */
export interface RunRef {
  id: string
  project?: ProjectRef
}

/**
 * This computer's sessions, as the dashboard lists them, and as a module's press acts on one
 * (`RpcHost`): a parameter of its command (`CliOptions.sessions`), which the distribution gives from
 * `@openagt/sessions` (`sessionsHere`). The dashboard runs no agent and reads no session's files nor
 * its log; what the pages of sessions read of one, and do to it, is that package's own (its server
 * part).
 */
export interface Sessions {
  /**
   * Say one line to a session: a working one takes it between two of its agent's steps, or when its
   * turn ends for a line sent for later; one that has ended goes on with a message or an answer.
   * Throws, in words for the person, where it cannot be said: to one another computer started, say.
   */
  steer(run: RunRef, line: InboxLine): Promise<void>
  /**
   * Write in a session's log what was done to it from outside its agent, and by whom (a press on its
   * page: a push, a merge): the words its page shows where it happened.
   */
  note(run: RunRef, act: { act: string; by?: By }): Promise<void>
  /**
   * Write down on a session's record what a module found out about it once its process was gone: the
   * pull request a press opened (`github.pr`), the work a press landed (`git-branches.landed`, the
   * branch's last commit, with `baseCommit`, the commit its work began at).
   */
  record(run: RunRef, facts: RunFacts): Promise<void>
  /** The sessions of a project, or those with no project, newest first: a working one as it stands now. */
  list(project?: ProjectRef, wanted?: RunsWanted): Promise<RunSummary[]>
  /** The questions a session still waits on, in the order asked. */
  questions(run: RunRef): Promise<RunQuestion[]>
  /** Where a session's live screen answers, on this computer's loopback; none for a session with none. */
  screen(run: RunRef): Promise<string | undefined>
}
