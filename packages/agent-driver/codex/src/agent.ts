import { inFolder, type AgentProvider } from '@openagt/agent-driver'
import { CODEX_CALLS } from './calls.js'
import { CodexDriver, codexReady, type CodexReadyOptions } from './codex.js'
import { CODEX_LOGO } from './logo.js'
import { codexLogins } from './logins.js'

/**
 * Codex as an agent provider sessions are on (#2394). A session's agent has full access: the
 * default sandbox keeps the agent in its workspace, which would stop it pushing its branch and
 * opening its pull request. The person's Codex accounts are the list `codex` ({@link codexLogins}).
 * `checks` is how its CLI and the person's skills are asked, swapped in tests.
 */
export function codexAgent(checks: Pick<CodexReadyOptions, 'probe' | 'isRoot' | 'agentsSkills'> = {}): AgentProvider {
  return {
    id: 'codex',
    label: 'Codex',
    logo: CODEX_LOGO,
    program: { bin: 'codex', npm: '@openai/codex' },
    calls: CODEX_CALLS,
    accounts: codexLogins(),
    shippedModels: () => new CodexDriver().bundledModels(),
    ready: ({ personal, addedAccount }) => codexReady({ ...checks, personal, addedAccount }),
    driver: ({ env, personal, accounts }) => new CodexDriver({ sandbox: 'danger-full-access', env, personal, ...(accounts ? { accounts } : {}) }),
    // Codex finds a session by its id wherever it is asked; in the folder it ran in, it works where it worked.
    resumeCommand: ({ id, cwd }) => inFolder(cwd, `codex resume ${id}`),
  }
}
