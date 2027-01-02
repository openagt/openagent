import { object, text, type AcpAgent, type AcpCall, type ChildUpdate, type Json, type RpcError } from '@openagt/agent-driver-acp'
import { accountEnv } from './account-files.js'
import { bringConversation } from './conversation.js'
import { opencodeEnvironment } from './environment.js'
import { mayTrain } from './free-models.js'
import { namingModel } from './naming-model.js'

// OpenCode as an ACP agent (`opencode acp`), as observed on OpenCode 2.7.0: what its tools take and
// answer, and what it adds to the protocol.

/** What OpenCode says of its subagents, where the client asks for it: a notification of its own, and the capability that asks. */
const CHILD_UPDATE = 'opencode/session/child_update'
const CHILD_UPDATES = 'opencode/child-session-updates'

const CHILD_STATUS: Readonly<Record<string, 'working' | 'ended' | 'failed' | 'stopped'>> = { created: 'working', running: 'working', completed: 'ended', failed: 'failed', interrupted: 'stopped' }

/** The input that says what a tool did, for the tools whose files do not. */
const ARGUMENTS: Readonly<Record<string, string>> = { shell: 'command', grep: 'pattern', glob: 'pattern', websearch: 'query', skill: 'id', subagent: 'prompt', execute: 'code' }

/**
 * What OpenCode calls an error that is an account's limit at a provider, or its credit gone. Not the
 * free models' own (`provider.free-limit`): that is this computer's, whichever account asks.
 */
const LIMITS = ['provider.quota', 'provider.chatgpt-limit', 'provider.chatgpt-workspace-limit', 'provider.go-limit', 'provider.budget-limit', 'provider.model-budget-limit']
/** The provider takes no more for now: OpenCode asked again for minutes before it said so. */
const TOO_MANY = 'provider.rate-limit'
const TOO_MANY_MS = 15 * 60_000

/** Whether an error is the account's usage limit, and when that frees where the provider said. */
function limit({ data = {} }: RpcError): { resetsAt?: number } | undefined {
  const name = text(data['errorName'])
  if (name === undefined || (name !== TOO_MANY && !LIMITS.includes(name))) return undefined
  const after = typeof data['retryAfterMs'] === 'number' ? data['retryAfterMs'] : name === TOO_MANY ? TOO_MANY_MS : undefined
  return after !== undefined ? { resetsAt: Date.now() + after } : {}
}

const metadata = (call: AcpCall): Json => object(call.output['metadata'])

export const OPENCODE: AcpAgent = {
  id: 'opencode',
  label: 'OpenCode',
  bin: 'opencode',
  args: ['acp'],
  signIn: 'run `opencode auth login` in a terminal, then start again.',
  clientMeta: { [CHILD_UPDATES]: true },
  environment: opencodeEnvironment,
  mayTrain,
  namingModel,
  accounts: { environment: accountEnv, bring: bringConversation },
  limit,
  argument: call => text(call.input[ARGUMENTS[call.name] ?? '']),
  summary: call => (call.name === 'shell' ? undefined : text(call.input['description'])),
  exitCode(call) {
    const exit = metadata(call)['exit']
    return typeof exit === 'number' ? exit : undefined
  },
  leftRunning(call) {
    const { status, shellID, pid } = metadata(call)
    // One marked `persistent` is a server the person asked for: nothing waits for its end.
    if (call.name !== 'shell' || status !== 'running' || typeof shellID !== 'string' || call.input['persistent'] === true) return undefined
    const command = text(call.input['command'])
    return { id: shellID, ...(typeof pid === 'number' ? { pid } : {}), ...(command !== undefined ? { command } : {}) }
  },
  startsChild(call) {
    // With a session's id, it is a message to a subagent that is there already.
    if (call.name !== 'subagent' || call.input['sessionID'] !== undefined) return undefined
    const [name, role, model, prompt] = ['description', 'agent', 'model', 'prompt'].map(key => text(call.input[key]))
    return { ...(name !== undefined ? { name } : {}), ...(role !== undefined ? { role } : {}), ...(model !== undefined ? { model } : {}), ...(prompt !== undefined ? { prompt } : {}) }
  },
  waits(update) {
    const error = object(object(object(update['_meta'])['opencode/retry'])['error'])
    const why = text(error['message'])
    return why !== undefined ? `The model's provider failed, and OpenCode is retrying: ${why}` : undefined
  },
  childUpdate(method, params): ChildUpdate | undefined {
    const id = text(params['childSessionId'])
    if (method !== CHILD_UPDATE || id === undefined) return undefined
    const name = text(params['title'])
    const child = { id, ...(name !== undefined ? { name } : {}) }
    if (params['type'] === 'update') return { ...child, said: { update: object(params['update']) } }
    const status = CHILD_STATUS[text(params['status']) ?? '']
    return status !== undefined ? { ...child, said: { status } } : undefined
  },
}
