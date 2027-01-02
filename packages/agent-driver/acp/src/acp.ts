import { spawn as nodeSpawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { accountTurn, agentEnv, attachLog, combineFraming, combineSignals, continuingTurn, finishTurn, makeEmit, oneLine, promptExtras, promptSent, readWorkspaceFile, runAgentProviderTurn, steeredMessage, type AccountRotation, type Driver, type DriverEvent, type DriverModel, type DriverPromptOptions, type AgentProviderSession, type DriverStartOptions, type DriverTurn, type PersonalSetup, type SessionLog, type SpawnLike } from '@openagt/agent-driver'
import type { AcpAgent } from './acp-agent.js'
import { AcpTurnParser, DEFAULT_EFFORT, deletesSessions, effortOption, initializeParams, modelOption, refusal, startingModel, type BackgroundWaits } from './acp-turn.js'
import { RpcClient, text, type Json } from './rpc.js'

export interface AcpDriverOptions {
  /** Environment of the agent's process. Default `process.env`. */
  env?: NodeJS.ProcessEnv
  /** Which parts of the person's own setup the agent loads. Default all of them. */
  personal?: PersonalSetup
  /** Run on the person's accounts of the agent ({@link AcpAgent.accounts}), another that has the session's model taking over at a limit. Default the agent's own login. */
  accounts?: AccountRotation
  /** `spawn` override for tests. Default `node:child_process.spawn`. */
  spawn?: SpawnLike
  waits?: BackgroundWaits
}

/**
 * The {@link Driver} of any agent provider that speaks the Agent Client Protocol (ACP), on the
 * logins the agent has, or the person's accounts of it: what is one agent's own is its {@link AcpAgent}. It runs unrestricted: every
 * permission the agent asks for is given.
 *
 * What ACP has no word for, this driver does not do: a cap on the conversation, an account's usage.
 */
export class AcpDriver implements Driver {
  readonly id: AcpAgent['id']
  readonly fullWindowOnly = true
  readonly namingModel?: (model: string | undefined, signal?: AbortSignal) => Promise<string | undefined>

  constructor(
    private readonly agent: AcpAgent,
    private readonly opts: AcpDriverOptions = {},
  ) {
    this.id = agent.id
    if (agent.namingModel) {
      this.namingModel = async (model, signal) => {
        const models = await this.listModels(signal ? { signal } : {})
        const on = model ?? models.find(one => one.recommended)?.id
        return on !== undefined ? agent.namingModel!(on, models.map(({ id }) => id)) : undefined
      }
    }
  }

  async start(opts: DriverStartOptions): Promise<AgentProviderSession> {
    const env = { ...(this.opts.env ?? process.env), ...opts.env }
    return new AcpSession(this.agent, { ...this.opts, env: await environmentOf(this.agent, env, opts.cwd, this.opts.personal, opts) }, opts)
  }

  /**
   * The models the agent offers on the account a session takes first, each with its levels of effort. ACP lists the
   * models of a session, and the levels of the one it is on: so a session is opened, put on one
   * model after the other, each once the one before is answered (asked all at once, OpenCode answers each
   * with the levels of the last), and deleted with no prompt sent: kept, it would be the person's last
   * session, whose model OpenCode starts the next on.
   */
  async listModels(opts: { signal?: AbortSignal } = {}): Promise<DriverModel[]> {
    const cwd = process.cwd()
    const own = await environmentOf(this.agent, this.opts.env ?? process.env, cwd, this.opts.personal)
    const first = this.opts.accounts?.first(own)
    const env = first !== undefined ? (this.agent.accounts?.environment(first, own) ?? own) : own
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
      ask('initialize', initializeParams(agent), able =>
        ask('session/new', { cwd, mcpServers: [] }, session => {
          const sessionId = text(session['sessionId'])
          const offered = modelOption(session)
          if (sessionId === undefined || offered === undefined) return failed(`${agent.label} answered without a model list`)
          const models: DriverModel[] = []
          const starting = startingModel(agent, offered)
          const listed = (value: string, name: string, options: Json): void => {
            const efforts = (effortOption(options)?.choices ?? []).filter(choice => choice.value !== DEFAULT_EFFORT).map(({ value: id }) => ({ id }))
            const defaultEffort = startingEffort(efforts.map(({ id }) => id))
            models.push({ id: value, name, ...(efforts.length > 0 ? { efforts } : {}), ...(defaultEffort !== undefined ? { defaultEffort } : {}), ...(value === starting ? { recommended: true as const } : {}), ...(agent.mayTrain?.(value) ? { mayTrain: true as const } : {}) })
          }
          const next = ([choice, ...rest]: typeof offered.choices): void => {
            if (choice === undefined) return ask(deletesSessions(able) ? 'session/delete' : 'session/close', { sessionId }, () => settle(() => resolve(models)))
            ask('session/set_config_option', { sessionId, configId: offered.id, value: choice.value }, options => (listed(choice.value, choice.name, options), next(rest)))
          }
          next(offered.choices)
        }),
      )
    })
  }
}

const MODELS_TIMEOUT_MS = 30_000

/** The level a model thinks at where none is picked, of its `levels`, the least first: `medium`, else the middle one, the lower of two. `none` is no thinking, and is passed over where there is another. */
function startingEffort(levels: readonly string[]): string | undefined {
  if (levels.includes('medium')) return 'medium'
  const thinking = levels.filter(level => level !== 'none')
  return thinking[Math.floor((thinking.length - 1) / 2)] ?? levels[0]
}

async function environmentOf(agent: AcpAgent, env: NodeJS.ProcessEnv, cwd: string, personal?: PersonalSetup, { skillsFolder, noTools }: Pick<DriverStartOptions, 'skillsFolder' | 'noTools'> = {}): Promise<NodeJS.ProcessEnv> {
  return (await agent.environment?.(env, { cwd, ...(personal !== undefined ? { personal } : {}), ...(skillsFolder !== undefined ? { skillsFolder } : {}), ...(noTools ? { asksFirst: true } : {}) })) ?? env
}

let sessionCounter = 0

/** One workspace-bound session: every `prompt` is its own process of the agent's, on a fresh conversation or, for a `resume` prompt, on the session's continued. */
class AcpSession implements AgentProviderSession {
  readonly id: string
  readonly cwd: string
  readonly log?: SessionLog
  private readonly startOpts: DriverStartOptions
  /** The conversation a `resume` prompt continues: the one the session was started to resume, then the last turn's. */
  private lastAgentProviderSessionId: string | undefined
  /** The account the session is on, by name, when it runs on accounts: kept until its limit moves it on. */
  private readonly current: { account?: string } = {}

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
    this.lastAgentProviderSessionId = startOpts.resumeAgentProviderSessionId
  }

  async prompt(words: string, opts: DriverPromptOptions = {}): Promise<DriverTurn> {
    const emit = makeEmit(event => {
      // Known as the turn starts: one that fails has a conversation to go on with too.
      if (event.type === 'agent-provider-session') this.lastAgentProviderSessionId = event.agentProviderSessionId
      this.startOpts.onEvent?.(event)
    }, this.agent.id)
    const { env, accounts } = this.config
    const on = this.agent.accounts
    const turn =
      accounts && on
        ? await accounts.turn(env, {
            current: this.current,
            text: words,
            opts,
            emit,
            stopped: () => this.startOpts.signal?.aborted === true || this.startOpts.stop?.aborted === true || opts.signal?.aborted === true,
            continueFrom: id => {
              this.lastAgentProviderSessionId = id
            },
            run: async (account, said, sent) => {
              if (sent.resume && this.lastAgentProviderSessionId !== undefined) await on.bring(this.lastAgentProviderSessionId, account, env)
              const parser = this.parser(said, sent)
              return accountTurn(() => this.turnOn(said, sent, parser, on.environment(account, env), emit), () => parser.accountReading())
            },
          })
        : await this.turnOn(words, opts, this.parser(words, opts), env, emit)
    return finishTurn(this, turn, opts, emit)
  }

  /** The reader of one turn: on the session's conversation for a `resume` prompt, else a fresh one with the framing, which a resumed one already carries. */
  private parser(words: string, opts: DriverPromptOptions): AcpTurnParser {
    const resumeId = opts.resume ? this.lastAgentProviderSessionId : undefined
    const framing = resumeId === undefined ? combineFraming(this.startOpts.system, opts.system) : ''
    return new AcpTurnParser(
      this.agent,
      {
        text: promptSent(words, opts),
        cwd: this.cwd,
        ...(opts.images !== undefined ? { images: opts.images } : {}),
        ...(framing !== '' ? { framing } : {}),
        ...(opts.model !== undefined ? { model: opts.model } : {}),
        ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
        ...(resumeId !== undefined ? { resumeId } : {}),
        ...(this.startOpts.noTools ? { noTools: true } : {}),
      },
      this.config.waits,
    )
  }

  /** One turn, its own process of the agent, in `env`. */
  private turnOn(words: string, opts: DriverPromptOptions, parser: AcpTurnParser, env: NodeJS.ProcessEnv, emit: (event: DriverEvent) => void): Promise<DriverTurn> {
    const { resumeId } = parser
    const agent = (emitFn: (event: DriverEvent) => void): Promise<DriverTurn> =>
      runAgentProviderTurn({
        bin: this.agent.bin,
        args: [...this.agent.args],
        cwd: this.cwd,
        env: agentEnv(env, this.log),
        prompt: words,
        ...promptExtras(opts),
        spawn: this.config.spawn ?? (nodeSpawn as unknown as SpawnLike),
        emit: emitFn,
        signals: combineSignals(this.startOpts.signal, opts.signal),
        parser,
        driver: this.agent.id,
        ...(this.startOpts.stop ? { stop: this.startOpts.stop } : {}),
        ...(opts.inbox !== undefined ? { inbox: opts.inbox, steered: line => steeredMessage(line, opts), ...(opts.ownTurn ? { ownTurn: opts.ownTurn } : {}) } : {}),
      })
    return resumeId === undefined ? agent(emit) : continuingTurn(this.agent.id, resumeId, emit, isConversationGone, agent)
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
