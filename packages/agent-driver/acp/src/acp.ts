import { spawn as nodeSpawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { agentEnv, attachLog, combineFraming, combineSignals, continuingTurn, finishTurn, makeEmit, oneLine, promptExtras, promptSent, readWorkspaceFile, runCodingAgentTurn, steeredMessage, type Driver, type DriverEvent, type DriverModel, type DriverPromptOptions, type CodingAgentSession, type DriverStartOptions, type DriverTurn, type PersonalSetup, type SessionLog, type SpawnLike } from '@openagt/agent-driver'
import type { AcpAgent } from './acp-agent.js'
import { AcpTurnParser, DEFAULT_EFFORT, effortOption, initializeParams, modelOption, refusal, type BackgroundWaits } from './acp-turn.js'
import { RpcClient, text, type Json } from './rpc.js'

export interface AcpDriverOptions {
  /** Environment of the agent's process. Default `process.env`. */
  env?: NodeJS.ProcessEnv
  /** Which parts of the person's own setup the agent loads. Default all of them. */
  personal?: PersonalSetup
  /** `spawn` override for tests. Default `node:child_process.spawn`. */
  spawn?: SpawnLike
  waits?: BackgroundWaits
}

/**
 * The {@link Driver} of any coding agent that speaks the Agent Client Protocol (ACP), on whatever
 * logins the agent has: what is one agent's own is its {@link AcpAgent}. It runs unrestricted: every
 * permission the agent asks for is given.
 *
 * What ACP has no word for, this driver does not do: a cap on the conversation, a session with no
 * tools, an account's usage.
 */
export class AcpDriver implements Driver {
  readonly id: AcpAgent['id']
  readonly fullWindowOnly = true

  constructor(
    private readonly agent: AcpAgent,
    private readonly opts: AcpDriverOptions = {},
  ) {
    this.id = agent.id
  }

  async start(opts: DriverStartOptions): Promise<CodingAgentSession> {
    const env = { ...(this.opts.env ?? process.env), ...opts.env }
    return new AcpSession(this.agent, { ...this.opts, env: await environmentOf(this.agent, env, opts.cwd, this.opts.personal, opts.skillsFolder) }, opts)
  }

  /**
   * The models the agent offers on its logins, each with its levels of effort. ACP lists the
   * models of a session, and the levels of the one it is on: so a session is opened, put on each
   * model in turn, and closed with no prompt sent. A few hundred models take a second.
   */
  async listModels(opts: { signal?: AbortSignal } = {}): Promise<DriverModel[]> {
    const cwd = process.cwd()
    const env = await environmentOf(this.agent, this.opts.env ?? process.env, cwd, this.opts.personal)
    return new Promise((resolve, reject) => {
      const { agent } = this
      const spawn = this.opts.spawn ?? (nodeSpawn as unknown as SpawnLike)
      const child = spawn(agent.bin, agent.args, { cwd, env })
      const settle = (then: () => void): void => {
        clearTimeout(timer)
        opts.signal?.removeEventListener('abort', onAbort)
        child.kill('SIGTERM')
        then()
      }
      const failed = (why: string, code?: string): void => settle(() => reject(Object.assign(new Error(why), code !== undefined ? { code } : {})))
      const onAbort = (): void => failed(`${agent.label} was not asked for its models: the read was stopped`)
      const timer = setTimeout(() => failed(`${agent.label} did not list its models within ${MODELS_TIMEOUT_MS / 1000}s`), MODELS_TIMEOUT_MS)
      const stderr: Buffer[] = []
      child.stderr?.on('data', (chunk: Buffer | string) => stderr.push(Buffer.from(chunk)))
      child.on('error', err => failed(`\`${agent.bin}\` could not start: ${err.message}`, (err as NodeJS.ErrnoException).code))
      child.on('close', code => failed(`\`${[agent.bin, ...agent.args].join(' ')}\` ended before it listed its models (code ${code})${stderr.length > 0 ? `: ${oneLine(Buffer.concat(stderr).toString('utf8'))}` : ''}`))
      child.stdin?.on('error', () => {})
      if (opts.signal?.aborted) return onAbort()
      opts.signal?.addEventListener('abort', onAbort)

      const rpc = new RpcClient(line => child.stdin?.write(line + '\n'))
      const ask = (method: string, params: Json, then: (result: Json) => void): void =>
        rpc.request(method, params, result => (then(result), []), error => (failed(refusal(agent, error)), []))
      if (child.stdout) createInterface({ input: child.stdout }).on('line', line => void rpc.read(line, () => []))
      ask('initialize', initializeParams(agent), () =>
        ask('session/new', { cwd, mcpServers: [] }, session => {
          const sessionId = text(session['sessionId'])
          const offered = modelOption(session)
          if (sessionId === undefined || offered === undefined) return failed(`${agent.label} answered without a model list`)
          const models = new Map<string, DriverModel>()
          const listed = (value: string, name: string, options: Json): void => {
            const efforts = (effortOption(options)?.choices ?? []).filter(choice => choice.value !== DEFAULT_EFFORT).map(({ value: id }) => ({ id }))
            models.set(value, { id: value, name, ...(efforts.length > 0 ? { efforts } : {}), ...(value === offered.value ? { recommended: true as const } : {}) })
            if (models.size < offered.choices.length) return
            // Closed before the process ends: a session nobody prompted is then no session of the person's.
            const inOrder = offered.choices.map(choice => models.get(choice.value)!)
            ask('session/close', { sessionId }, () => settle(() => resolve(inOrder)))
          }
          if (offered.choices.length === 0) return settle(() => resolve([]))
          for (const { value, name } of offered.choices) ask('session/set_config_option', { sessionId, configId: offered.id, value }, options => listed(value, name, options))
        }),
      )
    })
  }
}

const MODELS_TIMEOUT_MS = 30_000

async function environmentOf(agent: AcpAgent, env: NodeJS.ProcessEnv, cwd: string, personal?: PersonalSetup, skillsFolder?: string): Promise<NodeJS.ProcessEnv> {
  return (await agent.environment?.(env, { cwd, ...(personal !== undefined ? { personal } : {}), ...(skillsFolder !== undefined ? { skillsFolder } : {}) })) ?? env
}

let sessionCounter = 0

/** One workspace-bound session: every `prompt` is its own process of the agent's, on a fresh conversation or, for a `resume` prompt, on the session's continued. */
class AcpSession implements CodingAgentSession {
  readonly id: string
  readonly cwd: string
  readonly log?: SessionLog
  private readonly startOpts: DriverStartOptions
  /** The conversation a `resume` prompt continues: the one the session was started to resume, then the last turn's. */
  private lastCodingAgentSessionId: string | undefined

  constructor(
    private readonly agent: AcpAgent,
    private readonly config: AcpDriverOptions & { env: NodeJS.ProcessEnv },
    startOpts: DriverStartOptions,
  ) {
    const attached = attachLog(startOpts)
    this.startOpts = attached.opts
    if (attached.log) this.log = attached.log
    this.cwd = startOpts.cwd
    this.id = `${agent.id}-${++sessionCounter}`
    this.lastCodingAgentSessionId = startOpts.resumeCodingAgentSessionId
  }

  async prompt(words: string, opts: DriverPromptOptions = {}): Promise<DriverTurn> {
    const emit = makeEmit(event => {
      // Known as the turn starts: one that fails has a conversation to go on with too.
      if (event.type === 'coding-agent-session') this.lastCodingAgentSessionId = event.codingAgentSessionId
      this.startOpts.onEvent?.(event)
    }, this.agent.id)
    const resumeId = opts.resume ? this.lastCodingAgentSessionId : undefined
    const turnOn = (emitFn: (event: DriverEvent) => void): Promise<DriverTurn> => this.turnOn(words, opts, resumeId, emitFn)
    const turn = resumeId === undefined ? await turnOn(emit) : await continuingTurn(this.agent.id, resumeId, emit, isConversationGone, turnOn)
    return finishTurn(this, turn, opts, emit)
  }

  private turnOn(words: string, opts: DriverPromptOptions, resumeId: string | undefined, emit: (event: DriverEvent) => void): Promise<DriverTurn> {
    // A resumed conversation already carries its framing.
    const framing = resumeId === undefined ? combineFraming(this.startOpts.system, opts.system) : ''
    const parser = new AcpTurnParser(
      this.agent,
      {
        text: promptSent(words, opts),
        cwd: this.cwd,
        ...(opts.images !== undefined ? { images: opts.images } : {}),
        ...(framing !== '' ? { framing } : {}),
        ...(opts.model !== undefined ? { model: opts.model } : {}),
        ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
        ...(resumeId !== undefined ? { resumeId } : {}),
      },
      this.config.waits,
    )
    return runCodingAgentTurn({
      bin: this.agent.bin,
      args: [...this.agent.args],
      cwd: this.cwd,
      env: agentEnv(this.config.env, this.log),
      prompt: words,
      ...promptExtras(opts),
      spawn: this.config.spawn ?? (nodeSpawn as unknown as SpawnLike),
      emit,
      signals: combineSignals(this.startOpts.signal, opts.signal),
      parser,
      driver: this.agent.id,
      ...(this.startOpts.stop ? { stop: this.startOpts.stop } : {}),
      ...(opts.inbox !== undefined ? { inbox: opts.inbox, steered: line => steeredMessage(line, opts), ...(opts.ownTurn ? { ownTurn: opts.ownTurn } : {}) } : {}),
    })
  }

  readCode(path: string): Promise<string> {
    return readWorkspaceFile(this.cwd, path)
  }

  dispose(): Promise<void> {
    // Each prompt spawns and reaps its own process; nothing durable to free.
    return Promise.resolve()
  }
}

/** Whether a turn failed because the conversation it continues is not there. ACP has no code for it: the words are what agents say. */
function isConversationGone(err: unknown): boolean {
  return /session not found/i.test(err instanceof Error ? err.message : String(err))
}
