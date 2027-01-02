import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { PassThrough, Readable } from 'node:stream'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { AgentExitError, ConversationGoneError, type AccountRotation, type DriverEvent, type DriverPromptOptions, type DriverStartOptions, type SpawnLike, type SpawnedProcess } from '@openagt/agent-driver'
import { AcpDriver, type AcpDriverOptions } from './acp.js'
import type { AcpAgent } from './acp-agent.js'
import type { Json } from './rpc.js'

// The driver of an ACP agent, its process a scripted one.

const AGENT: AcpAgent = { id: 'opencode', label: 'The agent', bin: 'agent', args: ['acp'], signIn: 'log in.', clientMeta: { more: true } }

/** The levels of effort of each model of the scripted agent. */
const MODELS: Record<string, string[]> = { 'a/big': ['default', 'low', 'high'], 'b/small': [], 'a/learns': ['none', 'low', 'medium', 'high'] }

interface Scripted {
  /** The method it refuses, with the message. */
  refuse?: { method: string; message: string; data?: Json }
  /** It ends with this code when asked for this. */
  dies?: { on: string; code: number; stderr: string }
  /** The model its conversations start on. Default `a/big`. */
  startsOn?: string
}

interface Seen {
  args: readonly string[]
  env: NodeJS.ProcessEnv
  asked: { method: string; params: Json }[]
}

/** An ACP agent that answers every prompt with "Done", and ends once stdin closes. */
function scripted(script: Scripted = {}, runs: Seen[] = []): SpawnLike {
  return (_command, args, { env }) => {
    const { refuse, dies } = script
    const seen: Seen = { args, env, asked: [] }
    runs.push(seen)
    const [stdin, stdout, stderr] = [new PassThrough(), new PassThrough(), new PassThrough()]
    let closed: ((code: number | null) => void) | undefined
    const exit = (code: number): void => {
      if (stdout.writableEnded) return
      stdout.end()
      stdout.on('end', () => setImmediate(() => closed?.(code)))
    }
    const on = { model: script.startsOn ?? 'a/big', effort: 'default' }
    const configOptions = (): Json[] => [
      { id: 'm', category: 'model', currentValue: on.model, options: [{ group: 'all', options: Object.keys(MODELS).map(value => ({ value, name: value.toUpperCase() })) }] },
      ...(MODELS[on.model]!.length > 0 ? [{ id: 'e', category: 'thought_level', currentValue: on.effort, options: MODELS[on.model]!.map(value => ({ value, name: value })) }] : []),
    ]
    createInterface({ input: stdin }).on('line', line => {
      const { id, method, params } = JSON.parse(line) as { id?: number; method: string; params: Json }
      seen.asked.push({ method, params })
      const answer = (more: Json): void => void stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...more }) + '\n')
      if (dies?.on === method) return void (stderr.write(dies.stderr), exit(dies.code))
      if (refuse?.method === method) return answer({ error: { code: -32602, message: refuse.message, ...(refuse.data !== undefined ? { data: refuse.data } : {}) } })
      if (method === 'initialize') return answer({ result: { agentCapabilities: { sessionCapabilities: { delete: {} } } } })
      if (method === 'session/new') return answer({ result: { sessionId: 's1', configOptions: configOptions() } })
      if (method === 'session/resume') return answer({ result: { configOptions: configOptions() } })
      if (method === 'session/set_config_option') {
        if (params['configId'] === 'm') Object.assign(on, { model: params['value'], effort: 'default' })
        else on.effort = params['value'] as string
        // As OpenCode: what was asked meanwhile is done before it is answered.
        return void setImmediate(() => answer({ result: { configOptions: configOptions() } }))
      }
      if (method === 'session/prompt') {
        stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: params['sessionId'], update: { sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: 'Done' } } } }) + '\n')
        return answer({ result: { stopReason: 'end_turn' } })
      }
      if (id !== undefined) answer({ result: {} })
    })
    stdin.on('finish', () => exit(0))
    const child: SpawnedProcess = {
      stdin,
      stdout,
      stderr,
      on(event, listener) {
        if (event === 'close') closed = listener as typeof closed
        return child
      },
      kill: () => exit(143),
    }
    return child
  }
}

/** One prompt on a session of a scripted agent: what was said, and what the agent was asked. */
async function prompted(prompt: DriverPromptOptions = {}, start: Partial<DriverStartOptions> = {}, script: Scripted = {}, opts: AcpDriverOptions = {}) {
  const runs: Seen[] = []
  const events: DriverEvent[] = []
  const session = await new AcpDriver(AGENT, { spawn: scripted(script, runs), env: {}, ...opts }).start({ cwd: '/ws', onEvent: event => events.push(event), ...start })
  const turn = await session.prompt('go', prompt)
  return { session, runs, events, turn, asked: (method: string) => runs.at(-1)!.asked.filter(one => one.method === method).map(one => one.params) }
}

test('a prompt opens a conversation in the workspace, and its answer ends the turn', async () => {
  const { runs, events, turn, asked } = await prompted({}, { env: { GH_TOKEN: 'the-session' } }, {}, { env: { GH_TOKEN: 'the-person', KEEP: 'yes' } })
  assert.deepEqual(runs[0]!.args, ['acp'])
  assert.deepEqual([runs[0]!.env['GH_TOKEN'], runs[0]!.env['KEEP']], ['the-session', 'yes'])
  assert.deepEqual(asked('initialize')[0]!['clientCapabilities'], { _meta: { more: true } })
  assert.deepEqual(asked('session/new'), [{ cwd: '/ws', mcpServers: [] }])
  assert.deepEqual(asked('session/prompt'), [{ sessionId: 's1', prompt: [{ type: 'text', text: 'go' }] }])
  assert.deepEqual([turn.text, turn.agentProviderSessionId], ['Done', 's1'])
  assert.deepEqual(events.slice(0, 3), [{ type: 'start', prompt: 'go' }, { type: 'agent-provider-session', agentProviderSessionId: 's1' }, { type: 'model', model: 'a/big' }])
})

test("the model is set, then the effort, a level of that model's; what the conversation is on already is not set again", async () => {
  const both = await prompted({ model: 'a/big', effort: 'high' })
  assert.deepEqual(both.asked('session/set_config_option'), [{ sessionId: 's1', configId: 'e', value: 'high' }])
  assert.deepEqual(both.events.find(event => event.type === 'model'), { type: 'model', model: 'a/big', effort: 'high' })

  const other = await prompted({ model: 'b/small', effort: 'high' })
  assert.deepEqual(other.asked('session/set_config_option'), [{ sessionId: 's1', configId: 'm', value: 'b/small' }], 'a model with no levels is given none')
  assert.deepEqual(other.events.find(event => event.type === 'model'), { type: 'model', model: 'b/small' })

  await assert.rejects(prompted({ model: 'c/gone' }, {}, { refuse: { method: 'session/set_config_option', message: 'Model not found: c/gone' } }), /Model not found: c\/gone/)
})

test('the framing goes before the first prompt, for the agent alone; a continued conversation has it already', async () => {
  const { session, runs, asked } = await prompted({}, { system: 'You are an agent of OpenAgent.' })
  assert.deepEqual(asked('session/prompt')[0]!['prompt'], [{ type: 'text', text: 'You are an agent of OpenAgent.', annotations: { audience: ['assistant'] } }, { type: 'text', text: 'go' }])
  await session.prompt('on', { resume: true })
  assert.equal(runs.length, 2, 'each prompt is a process of its own')
  assert.deepEqual(asked('session/resume'), [{ sessionId: 's1', cwd: '/ws', mcpServers: [] }])
  assert.deepEqual(asked('session/prompt')[0]!['prompt'], [{ type: 'text', text: 'on' }])
  await session.prompt('anew')
  assert.equal(asked('session/new').length, 1, 'a prompt that resumes nothing starts afresh')
})

test('a session started to resume a conversation goes on with it; one the agent does not have is gone, not failed', async () => {
  const resumed = await prompted({ resume: true }, { resumeAgentProviderSessionId: 'old' })
  assert.deepEqual([resumed.asked('session/resume')[0]!['sessionId'], resumed.turn.agentProviderSessionId], ['old', 'old'])
  await assert.rejects(prompted({ resume: true }, { resumeAgentProviderSessionId: 'old' }, { refuse: { method: 'session/resume', message: 'Session not found: old' } }), ConversationGoneError)
})

test('a turn that failed leaves its conversation to go on with', async () => {
  const runs: Seen[] = []
  const script: Scripted = { refuse: { method: 'session/prompt', message: 'Overloaded' } }
  const session = await new AcpDriver(AGENT, { spawn: scripted(script, runs), env: {} }).start({ cwd: '/ws' })
  await assert.rejects(session.prompt('go'), /Overloaded/)
  delete script.refuse
  assert.equal((await session.prompt('go on', { resume: true })).text, 'Done')
  assert.deepEqual(runs[1]!.asked.map(one => one.method), ['initialize', 'session/resume', 'session/prompt'])
})

test('an image no longer kept here is said in words, and the message still goes', async () => {
  const { asked } = await prompted({ images: [`${'0'.repeat(64)}.png`] })
  assert.match(JSON.stringify(asked('session/prompt')[0]!['prompt']), /no longer on this computer/)
})

test('an agent that ends before its turn does fails it, with what it printed', async () => {
  await assert.rejects(prompted({}, {}, { dies: { on: 'session/prompt', code: 1, stderr: 'out of memory' } }), err => err instanceof AgentExitError && /out of memory/.test(err.message))
})

test('the agent is told the environment for its workspace, its skills and the parts of the setup that are off', async () => {
  const personal = { memory: true, connectors: true, skills: false }
  let told: unknown
  const agent: AcpAgent = { ...AGENT, environment: async (env, opts) => ((told = opts), { ...env, OWN: '1' }) }
  const runs: Seen[] = []
  const session = await new AcpDriver(agent, { spawn: scripted({}, runs), env: {}, personal }).start({ cwd: '/ws', skillsFolder: '/skills' })
  await session.prompt('go')
  assert.deepEqual(told, { cwd: '/ws', personal, skillsFolder: '/skills' })
  assert.equal(runs[0]!.env['OWN'], '1')
})

test("the models are those of a session that is deleted unprompted, each with its own levels, the agent's default recommended", async () => {
  const runs: Seen[] = []
  const models = await new AcpDriver(AGENT, { spawn: scripted({}, runs), env: {} }).listModels()
  assert.deepEqual(models, [
    { id: 'a/big', name: 'A/BIG', efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'low', recommended: true },
    { id: 'b/small', name: 'B/SMALL' },
    { id: 'a/learns', name: 'A/LEARNS', efforts: [{ id: 'none' }, { id: 'low' }, { id: 'medium' }, { id: 'high' }], defaultEffort: 'medium' },
  ])
  assert.deepEqual(runs[0]!.asked.map(one => one.method).filter(method => method !== 'session/set_config_option'), ['initialize', 'session/new', 'session/delete'])
})

test('models that cannot be listed say why', async () => {
  const listed = (script: Scripted) => new AcpDriver(AGENT, { spawn: scripted(script), env: {} }).listModels()
  await assert.rejects(listed({ refuse: { method: 'session/new', message: 'No provider' } }), /No provider/)
  await assert.rejects(listed({ dies: { on: 'initialize', code: 3, stderr: 'bad config\n' } }), /`agent acp` ended before it listed its models \(code 3\): bad config/)
  const missing: SpawnLike = () => {
    const child: SpawnedProcess = {
      stdin: new PassThrough(),
      stdout: Readable.from([]),
      stderr: Readable.from([]),
      on(event, listener) {
        if (event === 'error') setImmediate(() => (listener as (err: Error) => void)(Object.assign(new Error('spawn agent ENOENT'), { code: 'ENOENT' })))
        return child
      },
      kill: () => undefined,
    }
    return child
  }
  await assert.rejects(new AcpDriver(AGENT, { spawn: missing, env: {} }).listModels(), { code: 'ENOENT' })
  await assert.rejects(new AcpDriver(AGENT, { spawn: scripted(), env: {} }).listModels({ signal: AbortSignal.abort() }), /the read was stopped/)
})

/** The scripted agent, one model of which may learn from what is sent to it. */
const LEARNS: AcpAgent = { ...AGENT, mayTrain: model => model === 'a/learns' }

test('a model that may learn from what is sent to it is run only where it is picked: another of its provider is recommended, and started on', async () => {
  const models = await new AcpDriver(LEARNS, { spawn: scripted({ startsOn: 'a/learns' }), env: {} }).listModels()
  assert.deepEqual(models.map(model => [model.id, model.recommended, model.mayTrain]), [['a/big', true, undefined], ['b/small', undefined, undefined], ['a/learns', undefined, true]])
  const ranOn = async (prompt: DriverPromptOptions, start: Partial<DriverStartOptions> = {}) => {
    const events: DriverEvent[] = []
    await (await new AcpDriver(LEARNS, { spawn: scripted({ startsOn: 'a/learns' }), env: {} }).start({ cwd: '/ws', onEvent: event => events.push(event), ...start })).prompt('go', prompt)
    return events.flatMap(event => (event.type === 'model' ? [event.model] : []))
  }
  assert.deepEqual(await ranOn({}), ['a/big'])
  assert.deepEqual(await ranOn({ model: 'a/learns' }), ['a/learns'])
  assert.deepEqual(await ranOn({ resume: true }, { resumeAgentProviderSessionId: 'old' }), ['a/learns'], 'a conversation gone on with stays on its model')
})

test('a session with no tools has its agent ask first, and leaves no conversation behind', async () => {
  let told: unknown
  const agent: AcpAgent = { ...AGENT, environment: async (env, opts) => ((told = opts), env) }
  const runs: Seen[] = []
  const session = await new AcpDriver(agent, { spawn: scripted({}, runs), env: {} }).start({ cwd: '/ws', noTools: true })
  assert.equal((await session.prompt('name it')).text, 'Done')
  assert.deepEqual(told, { cwd: '/ws', asksFirst: true })
  assert.deepEqual(runs[0]!.asked.at(-1), { method: 'session/delete', params: { sessionId: 's1' } })
})

test('the model that names a session is the one its agent says for the model the session is on, or for the one it runs by itself', async () => {
  assert.equal(new AcpDriver(AGENT).namingModel, undefined)
  const names = new AcpDriver({ ...AGENT, namingModel: (model, models) => `${model} of ${models.length}` }, { spawn: scripted(), env: {} }).namingModel!
  assert.equal(await names('b/small'), 'b/small of 3')
  assert.equal(await names(undefined), 'a/big of 3')
})

test('on accounts, a turn runs in its account\'s environment, with the conversation brought there first, and says what its account was stopped by', async () => {
  const brought: string[] = []
  const agent: AcpAgent = {
    ...AGENT,
    accounts: { environment: ({ name }, env) => ({ ...env, ON: name }), bring: async (conversation, { name }) => void brought.push(`${conversation} to ${name}`) },
    limit: ({ data }) => (data?.['limit'] === true ? { resetsAt: 7 } : undefined),
  }
  const readings: unknown[] = []
  const runs: Seen[] = []
  const accounts: AccountRotation = {
    first: () => ({ name: 'Rom' }),
    turn: async (_env, on) => {
      const { turn, failure, ...reading } = await on.run({ name: 'Rom' }, on.text, on.opts)
      readings.push(reading)
      if (!turn) throw failure
      return turn
    },
  }
  const start = (script: Scripted) => new AcpDriver(agent, { spawn: scripted(script, runs), env: { KEEP: 'yes' }, accounts }).start({ cwd: '/ws' })
  const session = await start({})
  await session.prompt('go')
  await session.prompt('on', { resume: true })
  assert.deepEqual([runs[1]!.env['ON'], runs[1]!.env['KEEP'], brought], ['Rom', 'yes', ['s1 to Rom']])
  await assert.rejects((await start({ refuse: { method: 'session/prompt', message: 'used up', data: { limit: true } } })).prompt('go'), /used up/)
  assert.deepEqual(readings.at(-1), { limited: true, resetsAt: 7, model: 'a/big', agentProviderSessionId: 's1' })
  await new AcpDriver(agent, { spawn: scripted({}, runs), env: {}, accounts }).listModels()
  assert.equal(runs.at(-1)!.env['ON'], 'Rom', 'the models are those of the account a session takes first')
})
