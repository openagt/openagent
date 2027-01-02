import { defineModule } from '@openagt/plugins'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import { opencodeAgent } from './agent.js'

/** opencode, a plugin kept per computer, as the program and its logins are: OpenCode among the agent providers a session can be on. */
export default defineModule<SessionPlugin>({
  name: 'opencode',
  plugin: { scope: 'computer', label: 'OpenCode', about: 'Sessions can run on OpenCode, with every model provider you sign it in to.' },
  sessions: { agents: [opencodeAgent()] },
})
