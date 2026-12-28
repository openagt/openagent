import type { By } from '@openagt/agent-driver'

// Who did something to a session, as its page and the terminal say it: node-free, so the
// dashboard's bundle and the server share one copy.

/** Whether `by` is OpenAgent itself, not a person. */
export function byOpenAgent(by: By): by is Extract<By, { openagent: string }> {
  return 'openagent' in by
}

/** Who did something, as a session's page names them: a person by the first word of their name, else their username; OpenAgent by why it did. */
export function whoWords(by: By): string {
  if (!byOpenAgent(by)) return by.name?.trim().split(/\s+/)[0] || `@${by.login}`
  if (by.openagent === 'scheduler') return by.for !== undefined ? `the scheduler, for @${by.for}'s comment` : 'the scheduler'
  return by.openagent === 'update' ? 'OpenAgent, for an update' : 'OpenAgent, to start again'
}

/** What was done and by whom: "Stopped by Rom", or the deed alone when nobody is known to have done it. */
export function actWords(act: string, by: By | undefined): string {
  return by !== undefined ? `${act} by ${whoWords(by)}` : act
}

/** Whether `by` is the person `login` names: what was done by the session's own person is not said to be theirs. */
export function isPerson(by: By | undefined, login: string | undefined): boolean {
  return by !== undefined && login !== undefined && !byOpenAgent(by) && by.login.toLowerCase() === login.toLowerCase()
}
