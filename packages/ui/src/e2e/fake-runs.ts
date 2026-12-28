// The run host of the E2E stories and the demo (see README.md): this computer's own host,
// sessions', with its checks, its steering and its Stop, whose runs' processes are
// `fake-run-bin.js` in place of `agent-runner run`. So a Start goes the whole production way (the
// dashboard's call, the host, a detached run writing the files the dashboard reads) offline, and
// only the coding agent is scripted.
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { appendInbox, promptLines, takeInbox } from '@openagt/agent-driver'
import { localHost, waitingPath, type LocalHostDeps, type SpawnedResume, type SpawnedRun } from '@openagt/sessions'
import { AGENT_ID_ENV, sessionsHomeOf, type DriverModel, type ModuleDefinition, type RunHost } from '@openagt/hooks'
import { FAKE_RUN } from './fixture.js'

/**
 * Where every start and resume of a world appends what it was handed, one JSON line each, when it
 * is set: the only place a story can see it, the run being detached.
 */
export const STARTS_FILE_ENV = 'OPENAGENT_E2E_STARTS_FILE'

/** What a start or a resume was handed, as {@link STARTS_FILE_ENV} has it. */
export interface HostCall {
  call: 'start' | 'resume'
  id: string
  prompt?: string
  driver?: string
  model?: string
  publish?: string
  base?: string
  text?: string
  answer?: string
  /** The images the prompt or the text went with, by their names. */
  images?: string[]
  /** The files the prompt or the text went with, by their names. */
  files?: string[]
}

function record(call: HostCall): void {
  const file = process.env[STARTS_FILE_ENV]
  if (file) appendFileSync(file, JSON.stringify(call) + '\n')
}

/** The run's own process, detached, as agent-runner's is: what it does is in its environment. */
function detach(repo: string, args: string[], env: Record<string, string | undefined>): void {
  const defined = Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  // Marked with its run's id, as agent-runner's is: what it starts is found as the run's (#2608).
  const id = args[1]
  spawn(process.execPath, [FAKE_RUN, ...args], { cwd: repo, env: { ...process.env, ...defined, ...(id !== undefined ? { [AGENT_ID_ENV]: id } : {}) }, detached: true, stdio: 'ignore' }).unref()
}

async function spawnRun(repo: string, run: SpawnedRun): Promise<void> {
  record({ call: 'start', id: run.id, prompt: run.prompt, ...pick(run, ['driver', 'model', 'publish', 'base']), ...(run.images ? { images: run.images } : {}), ...(run.files ? { files: run.files } : {}) })
  // A run its process cannot make: refused before it begins, as a run whose checkout cannot be made is.
  if (run.prompt.includes('refuse')) throw new Error('the project has no such command')
  if ((await sessionsHomeOf(repo)) !== undefined) throw new Error('The scripted runs are runs of a project: start this one in a project.')
  detach(repo, ['run', run.id], { ...run.env, PROMPT: run.prompt, DRIVER: run.driver, MODEL: run.model, PUBLISH: run.publish, IN_FOLDER: run.inFolder ? '1' : undefined, IMAGES: run.images?.join(','), FILES: run.files?.join('\n') })
}

async function spawnResume(repo: string, given: SpawnedResume): Promise<void> {
  // One that goes on with what waits for it, as `run --resume --inbox` does: the first line is what it goes on with, the rest wait on.
  let run = given
  if (given.inbox) {
    const path = waitingPath(repo, given.id)
    const [first, ...rest] = promptLines(await takeInbox(path))
    if (first === undefined) return
    for (const line of rest) await appendInbox(path, line)
    run = { id: given.id, ...(first.kind === 'answer' ? { answer: first.answer } : { text: first.text, ...(first.publish !== undefined ? { publish: first.publish as NonNullable<SpawnedResume['publish']> } : {}), ...(first.images?.length ? { images: first.images } : {}), ...(first.files?.length ? { files: first.files } : {}) }) }
  }
  record({ call: 'resume', id: run.id, ...pick(run, ['text', 'answer', 'publish']), ...(run.images ? { images: run.images } : {}), ...(run.files ? { files: run.files } : {}) })
  detach(repo, ['continue', run.id], { TEXT: run.text, ANSWER: run.answer, PUBLISH: run.publish, IMAGES: run.images?.join(','), FILES: run.files?.join('\n') })
}

/** The fields of `from` named, those it has. */
function pick<T extends object, K extends keyof T>(from: T, keys: readonly K[]): Partial<Record<K, string>> {
  return Object.fromEntries(keys.filter(key => from[key] !== undefined).map(key => [key, String(from[key])])) as Partial<Record<K, string>>
}

/** What this computer's host works with when the runs are scripted: nothing stands in the way of a run, which needs no coding agent's CLI and no login. */
export const FAKE_HOST: LocalHostDeps = { spawnRun, spawnResume, ready: async () => ({ problems: [], warnings: [] }), loginFor: async () => undefined }

/** This computer's host with the runs scripted. */
export function fakeRunHost(): RunHost {
  return localHost(FAKE_HOST)
}

const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'].map(id => ({ id }))
const model = (id: string, name: string, more: Partial<DriverModel> = {}): DriverModel => ({ id, name, efforts: LEVELS, defaultEffort: 'medium', ...more })

/** The models each scripted agent lists, as many and as named as a real one's. */
const MODELS: Record<string, DriverModel[]> = {
  'claude-code': [
    model('opus', 'Opus 5.5', { resolvedId: 'claude-opus-5-5', recommended: true }),
    model('fable', 'Fable 5.2', { resolvedId: 'claude-fable-5-2' }),
    model('sonnet', 'Sonnet 5.5', { resolvedId: 'claude-sonnet-5-5' }),
    model('haiku', 'Haiku 5.5', { resolvedId: 'claude-haiku-5-5' }),
    model('claude-fable-5-1', 'Fable 5.1'),
    { id: 'claude-haiku-4-5', name: 'Haiku 4.5' },
    model('claude-sonnet-5', 'Sonnet 5'),
    model('claude-opus-5', 'Opus 5'),
    model('claude-opus-4-8', 'Opus 4.8'),
  ],
  codex: [
    model('gpt-6.2-sol', 'GPT-6.2-Sol', { defaultEffort: 'low' }),
    model('gpt-6.2-astra', 'GPT-6.2-Astra', { defaultEffort: 'low' }),
    model('gpt-6.1-terra', 'GPT-6.1 Terra', { defaultEffort: 'low' }),
    model('gpt-6.1-sol', 'GPT-6.1-Sol', { defaultEffort: 'low' }),
    model('gpt-6-luna', 'GPT-6-Luna'),
  ],
}

/** A coding agent's module with its agents scripted as the host's runs are: each can run here and lists its models, with no CLI, no login and no settings of the person's to ask. */
export function readyAgents(module: ModuleDefinition): ModuleDefinition {
  const agents = module.hooks['run.agent'] ?? []
  // An agent whose program ships a list of its own (Codex) ships the scripted one: no model is missing on the demo's account.
  return {
    ...module,
    hooks: {
      ...module.hooks,
      'run.agent': agents.map(agent => ({
        ...agent,
        ready: async () => ({ problems: [], warnings: [] }),
        driver: given => Object.assign(agent.driver(given), { listModels: async () => MODELS[agent.id] ?? [] }),
        ...(agent.shippedModels ? { shippedModels: async () => MODELS[agent.id] ?? [] } : {}),
        saved: async () => ({ effort: () => undefined }),
      })),
    },
  }
}
