/**
 * The environment variable that names a running agent by its session's id, set by whoever starts the
 * session (the runner) for the agent's whole life: a ticket's claim names the agent by it, and a main
 * agent's subagents are found by it. Unlike its branch, which is renamed once the agent names its
 * session, the id does not change.
 */
export const SESSION_ID_ENV = 'OPENAGENT_SESSION_ID'
