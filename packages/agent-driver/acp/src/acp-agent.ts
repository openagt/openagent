import type { AccountReading, AgentAccount, DriverImplId, PersonalSetup } from '@openagt/agent-driver'
import type { Json, RpcError } from './rpc.js'

// What is one ACP agent's own. The protocol says how a conversation opens, a prompt goes in and a
// turn comes out, the same for every agent; how the agent is started, what its tools take, and what
// it adds to the protocol (ACP's `_meta` and methods of its own) differ, and are said here.

/** A tool call, as far as the agent has said it: each update adds to it. */
export interface AcpCall {
  id: string
  /** The tool's name, where the agent says it; else the kind ACP gives the call (`execute`, `read`). */
  name: string
  title?: string
  /** The tool's input, as the agent's model wrote it. */
  input: Json
  /** What the tool answered beside its text, in the agent's own shape. */
  output: Json
  /** The files it concerns. */
  paths: string[]
}

/** A command the agent left running in the background: its turn may end before it. */
export interface LeftRunning {
  id: string
  /** Its process, watched for its end: none of the protocol's messages says it. */
  pid?: number
  command?: string
}

/** What the agent says of a subagent of its own: a session it opened under this one. */
export interface ChildUpdate {
  id: string
  name?: string
  /** What it does now, or one of its own updates, in the shape of ACP's `session/update`. */
  said: { status: 'working' | 'ended' | 'failed' | 'stopped' } | { update: Json }
}

/** How an agent runs on one of a person's accounts of it. */
export interface AcpAccounts {
  /** The environment it runs in on `account`, from a session's. */
  environment(account: AgentAccount, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv
  /** Have `account` hold the conversation as it went on last, whichever account that was on: it goes on there. */
  bring(conversation: string, account: AgentAccount, env: NodeJS.ProcessEnv): Promise<void>
}

/** One agent provider that speaks ACP. */
export interface AcpAgent {
  readonly id: DriverImplId
  /** Its name for a person. */
  readonly label: string
  readonly bin: string
  /** What starts its ACP server on stdio. */
  readonly args: readonly string[]
  /** What a person does when it has no login for the model, as the end of a sentence. */
  readonly signIn: string
  /** What this client says it takes of what the agent adds to ACP (`clientCapabilities._meta`). */
  readonly clientMeta?: Json
  /** The environment it runs in: `env`, with what gives it the folders of skills in `skillsFolder`, keeps out the parts of the person's setup that are off, and, with `asksFirst`, has it ask before it uses any tool. */
  environment?(env: NodeJS.ProcessEnv, opts: { cwd: string; skillsFolder?: string; personal?: PersonalSetup; asksFirst?: boolean }): Promise<NodeJS.ProcessEnv>
  /** Whether the provider of `model` may use what is sent to it to improve the model: such a model is run only where it is picked. */
  mayTrain?(model: string): boolean
  /** The one of `models` that names a session on `model`, by their ids; none, and it is not named. */
  namingModel?(model: string, models: readonly string[]): string | undefined
  /** The one argument that says what a call does. Unsaid: its files, else its title. */
  argument?(call: AcpCall): string | undefined
  /** The agent's own few words for what a call does. */
  summary?(call: AcpCall): string | undefined
  /** The exit code of a command that is over. */
  exitCode?(call: AcpCall): number | undefined
  /** The command a call that is over left running. */
  leftRunning?(call: AcpCall): LeftRunning | undefined
  /** The subagent a call starts. */
  startsChild?(call: AcpCall): { name?: string; role?: string; model?: string; prompt?: string } | undefined
  /** Why the agent waits, in words for the person, where an update says so beside ACP's own fields: the model's provider failed, and is asked again. */
  waits?(update: Json): string | undefined
  /** How it runs on the person's accounts. Unsaid: on its own login alone. */
  readonly accounts?: AcpAccounts
  /** What a refused request says of its account's usage limit: it is at it, and when it frees, where the agent says. None for another refusal. */
  limit?(error: RpcError): Pick<AccountReading, 'resetsAt'> | undefined
  /** What a notification that is not ACP's says of a subagent. */
  childUpdate?(method: string, params: Json): ChildUpdate | undefined
}
