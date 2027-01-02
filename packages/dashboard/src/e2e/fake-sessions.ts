// The sessions of the E2E stories and the demo (see README.md): `@openagt/sessions`' own, with
// their checks, their steering and their Stop, whose sessions' processes are
// `fake-session-bin.js` in place of `agent-runner run`. So a Start goes the whole production way (the
// dashboard's call, the sessions, a detached session writing the files the dashboard reads) offline, and
// only the agent provider is scripted.
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { appendInbox, promptLines, takeInbox, type DriverModel, type AgentProvider } from '@openagt/agent-driver'
import { openSessions, waitingPath, type LocalSessions, type SpawnedResume, type SpawnedSession } from '@openagt/sessions'
import { SESSION_ID_ENV } from '@openagt/sessions/folder'
import type { Plugins } from '@openagt/plugins'
import { sessionsHomeOf } from '@openagt/local-data'
import { FAKE_SESSION } from './fixture.js'

/**
 * Where every start and resume of a world appends what it was handed, one JSON line each, when it
 * is set: the only place a story can see it, the session being detached.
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

/** The session's own process, detached, as agent-runner's is: what it does is in its environment. */
function detach(repo: string, args: string[], env: Record<string, string | undefined>): void {
  const defined = Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined))
  // Marked with its session's id, as agent-runner's is: what it starts is found as the session's (#2608).
  const id = args[1]
  spawn(process.execPath, [FAKE_SESSION, ...args], { cwd: repo, env: { ...process.env, ...defined, ...(id !== undefined ? { [SESSION_ID_ENV]: id } : {}) }, detached: true, stdio: 'ignore' }).unref()
}

async function spawnSession(repo: string, session: SpawnedSession): Promise<void> {
  record({ call: 'start', id: session.id, prompt: session.prompt, ...pick(session, ['driver', 'model', 'publish', 'base']), ...(session.images ? { images: session.images } : {}), ...(session.files ? { files: session.files } : {}) })
  // A session its process cannot make: refused before it begins, as a session whose copy cannot be made is.
  if (session.prompt.includes('refuse')) throw new Error('the project has no such command')
  if ((await sessionsHomeOf(repo)) !== undefined) throw new Error('The scripted sessions are sessions of a project: start this one in a project.')
  detach(repo, ['run', session.id], { ...session.env, PROMPT: session.prompt, DRIVER: session.driver, MODEL: session.model, PUBLISH: session.publish, IN_FOLDER: session.inFolder ? '1' : undefined, IMAGES: session.images?.join(','), FILES: session.files?.join('\n') })
}

export async function spawnResume(repo: string, given: SpawnedResume): Promise<void> {
  // One that goes on with what waits for it, as `run --resume --inbox` does: the first line is what it goes on with, the rest wait on.
  let session = given
  if (given.inbox) {
    const path = waitingPath(repo, given.id)
    const [first, ...rest] = promptLines(await takeInbox(path))
    if (first === undefined) return
    for (const line of rest) await appendInbox(path, line)
    session = { id: given.id, ...(first.kind === 'answer' ? { answer: first.answer } : { text: first.text, ...(first.publish !== undefined ? { publish: first.publish as NonNullable<SpawnedResume['publish']> } : {}), ...(first.images?.length ? { images: first.images } : {}), ...(first.files?.length ? { files: first.files } : {}) }) }
  }
  record({ call: 'resume', id: session.id, ...pick(session, ['text', 'answer', 'publish']), ...(session.images ? { images: session.images } : {}), ...(session.files ? { files: session.files } : {}) })
  detach(repo, ['continue', session.id], { TEXT: session.text, ANSWER: session.answer, PUBLISH: session.publish, IMAGES: session.images?.join(','), FILES: session.files?.join('\n') })
}

/** The fields of `from` named, those it has. */
function pick<T extends object, K extends keyof T>(from: T, keys: readonly K[]): Partial<Record<K, string>> {
  return Object.fromEntries(keys.filter(key => from[key] !== undefined).map(key => [key, String(from[key])])) as Partial<Record<K, string>>
}

/** This computer's sessions with their sessions scripted: nothing stands in the way of a session, which needs no agent provider's CLI and no login. */
export function scriptedSessions(plugins: Plugins): LocalSessions {
  return openSessions({ plugins, spawnSession, spawnResume, ready: async () => ({ problems: [], warnings: [] }), loginFor: async () => undefined })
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

/** The agent providers scripted as the sessions are: each can run here and lists its models, with no CLI, no login and no settings of the person's to ask. */
export function readyAgents(agents: readonly AgentProvider[]): AgentProvider[] {
  return agents.map(agent => ({
    ...agent,
    ready: async () => ({ problems: [], warnings: [] }),
    driver: given => Object.assign(agent.driver(given), { listModels: async () => MODELS[agent.id] ?? [] }),
    // An agent whose program ships a list of its own (Codex) ships the scripted one: no model is missing on the demo's account.
    ...(agent.shippedModels ? { shippedModels: async () => MODELS[agent.id] ?? [] } : {}),
    saved: async () => ({ effort: () => undefined }),
  }))
}
