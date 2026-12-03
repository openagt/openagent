/**
 * The environment variable that names a running agent by its run's id, set by whoever starts the
 * run (the runner) for the agent's whole life: a ticket's claim names the agent by it, and a main
 * agent's subagents are found by it. Unlike its branch, which is renamed once the agent names its
 * session, the id does not change.
 */
export const AGENT_ID_ENV = 'AGENT_ID'

/**
 * What every list calls a run, one rule for all of them, so the same run never goes by two names:
 * its short name, the two to five words a small model gave it, else what the person asked, else the
 * branch it worked on, which the module that keeps its branch gives. None when the run has none of
 * these yet, and the list says what it has instead.
 */
export function runName(run: { title?: string | undefined; prompt?: string | undefined }, branch?: string): string | undefined {
  return run.title?.trim() || run.prompt?.trim() || branch?.trim() || undefined
}
