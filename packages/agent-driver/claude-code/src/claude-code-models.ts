import { spawn as nodeSpawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SpawnLike } from '@openagt/agent-driver'
import type { DriverEffort, DriverModel } from '@openagt/hooks'

/** How long {@link readClaudeModels} waits for the CLI's answer. */
export const MODELS_TIMEOUT_MS = 30_000

/**
 * How long the CLI is left running once it has answered. It answers from the list its folder keeps,
 * also when that one has expired, and only then fetches the new one, which its next answer is from
 * (2.1.356: 0.3 s later). Stopped as it answers, it would say the expired list at every ask (#3202).
 */
export const REFRESH_MS = 5_000

/** The request that asks the CLI for its session setup, the model list among it. */
const INITIALIZE = { type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }

/** Options for {@link readClaudeModels}. */
export interface ReadClaudeModelsOptions {
  /** CLI binary to spawn. Default `"claude"` (resolved on `PATH`). */
  bin?: string
  /** Extra CLI args, such as the switches that keep the person's own settings out. */
  extraArgs?: string[]
  /** Environment for the child process. Default `process.env`. */
  env?: NodeJS.ProcessEnv
  /** `spawn` override for tests. Default `node:child_process.spawn`. */
  spawn?: SpawnLike
  /** Abort the read. */
  signal?: AbortSignal
  /** Override the timeout. Default {@link MODELS_TIMEOUT_MS}. */
  timeoutMs?: number
  /** Override how long the CLI is left running after its answer. Default {@link REFRESH_MS}. */
  refreshMs?: number
  /**
   * Ask in an empty Claude Code folder of its own (`CLAUDE_CONFIG_DIR`), removed once the CLI has
   * exited. Claude Code answers the list from what its folder keeps of an earlier ask: for a login
   * in the environment, which keeps nothing there, the folder's would be whatever login asked first.
   */
  freshFolder?: boolean
}

/**
 * Ask Claude Code which models it offers: the list its own `/model` picker shows, for the person's
 * login. The CLI is started in its stream-json mode and sent only its `initialize` control request,
 * whose answer carries the list; no prompt is sent, so no model runs. The CLI is stopped
 * {@link REFRESH_MS} after it answered, which nobody waits for; at once in a `freshFolder`, whose list is not kept.
 */
export function readClaudeModels(opts: ReadClaudeModelsOptions = {}): Promise<DriverModel[]> {
  return new Promise<DriverModel[]>((resolvePromise, rejectPromise) => {
    if (opts.signal?.aborted) {
      rejectPromise(new Error('Claude Code was not asked for its models: the read was stopped'))
      return
    }
    const spawn = opts.spawn ?? (nodeSpawn as unknown as SpawnLike)
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...(opts.extraArgs ?? [])]
    const folder = opts.freshFolder ? mkdtempSync(join(tmpdir(), 'openagent-claude-models-')) : undefined
    const env = folder !== undefined ? { ...(opts.env ?? process.env), CLAUDE_CONFIG_DIR: folder } : (opts.env ?? process.env)
    const child = spawn(opts.bin ?? 'claude', args, { cwd: process.cwd(), env })
    const removeFolder = () => {
      if (folder !== undefined) rmSync(folder, { recursive: true, force: true })
    }

    let settled = false
    let refreshing: NodeJS.Timeout | undefined
    const settle = (answer: { models: DriverModel[] } | { error: string; code?: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      // Unref'd: only a CLI still running holds a command that is done open, until it is stopped here.
      if ('models' in answer && folder === undefined) refreshing = setTimeout(() => child.kill('SIGTERM'), opts.refreshMs ?? REFRESH_MS).unref()
      else child.kill('SIGTERM')
      if ('models' in answer) resolvePromise(answer.models)
      else rejectPromise(Object.assign(new Error(answer.error), answer.code !== undefined ? { code: answer.code } : {}))
    }
    const onAbort = () => settle({ error: 'Claude Code was not asked for its models: the read was stopped' })
    opts.signal?.addEventListener('abort', onAbort)
    // Not unref'd: it is what guarantees the promise settles.
    const timeoutMs = opts.timeoutMs ?? MODELS_TIMEOUT_MS
    const timer = setTimeout(() => settle({ error: `Claude Code did not list its models within ${Math.round(timeoutMs / 1000)}s` }), timeoutMs)

    let pending = ''
    child.stdout?.on('data', (chunk: Buffer | string) => {
      pending += String(chunk)
      let newline: number
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline)
        pending = pending.slice(newline + 1)
        const answer = parseInitializeLine(line)
        if (answer) settle(answer)
      }
    })
    // A CLI that is not on this computer, or cannot be run, says so by the code: the reader says it in its own words.
    child.on('error', err => {
      removeFolder()
      const { code } = err as NodeJS.ErrnoException
      settle({ error: `\`${opts.bin ?? 'claude'}\` could not start: ${err.message}`, ...(code !== undefined ? { code } : {}) })
    })
    // Removed once the CLI is gone, not when it answered: until then it may still write there.
    child.on('close', code => {
      clearTimeout(refreshing)
      removeFolder()
      settle({ error: `Claude Code exited (code ${code}) before it listed its models` })
    })
    // A CLI that exits before it reads the request closes the pipe under the write: `close` above
    // says so, and the EPIPE, with no one listening for it, would be thrown at the process.
    child.stdin?.on('error', () => {})
    child.stdin?.write(`${JSON.stringify(INITIALIZE)}\n`)
  })
}

/**
 * Read one line of the CLI's output: the models when it is the answer to the `initialize` request,
 * the CLI's own error when that request failed, `undefined` for any other line.
 *
 * The CLI's first entry, `default`, is not a model: it is "no pick". It is left out, so every entry
 * names one model, and the model it runs is the recommended one. An alias carries the full id
 * it runs today (`claude-opus-5-5` for `opus`), the id a run on it names.
 */
export function parseInitializeLine(line: string): { models: DriverModel[] } | { error: string } | undefined {
  let message: unknown
  try {
    message = JSON.parse(line)
  } catch {
    return undefined
  }
  const outer = record(message)
  if (outer?.['type'] !== 'control_response') return undefined
  const response = record(outer['response'])
  if (response?.['request_id'] !== INITIALIZE.request_id) return undefined
  if (response['subtype'] === 'error') return { error: `Claude Code could not list its models: ${String(response['error'] ?? 'no reason given')}` }
  const listed = record(response['response'])?.['models']
  if (!Array.isArray(listed)) return { error: 'Claude Code answered without a model list' }
  const models: DriverModel[] = []
  const recommended = listed.map(record).find(model => model?.['value'] === 'default')?.['resolvedModel']
  for (const entry of listed) {
    const model = record(entry)
    const id = model?.['value']
    const name = model?.['displayName']
    const resolved = model?.['resolvedModel']
    if (typeof id !== 'string' || typeof name !== 'string' || id === 'default') continue
    // How hard the model may think, as the CLI lists it (`--effort`). It says nothing about how
    // much conversation a model holds: that is what this package knows of the model.
    const efforts = model?.['supportsEffort'] === true && Array.isArray(model['supportedEffortLevels'])
      ? (model['supportedEffortLevels'] as unknown[]).filter((level): level is string => typeof level === 'string').map(effortOf)
      : []
    const window = contextWindowOf(typeof resolved === 'string' ? resolved : id)
    models.push({
      id,
      name,
      ...(typeof resolved === 'string' && resolved !== id ? { resolvedId: resolved } : {}),
      ...(efforts.length > 0 ? { efforts } : {}),
      ...(efforts.some(({ id }) => id === DEFAULT_EFFORT) ? { defaultEffort: DEFAULT_EFFORT } : {}),
      ...(window !== undefined ? { contextWindow: window } : {}),
    })
  }
  // Two entries can run one model (an alias, and its full id): the first is the one.
  const first = typeof recommended === 'string' ? models.find(model => (model.resolvedId ?? model.id) === recommended) : undefined
  if (first) first.recommended = true
  return { models }
}

/** The effort a Claude model thinks at where no settings name one: the CLI does not list it, its documentation says it (code.claude.com/docs/en/model-config). */
const DEFAULT_EFFORT = 'medium'

/**
 * What Claude Code says of each effort level, word for word as `claude -p "/effort help"` prints it
 * (2.1.356): its model list names the levels and describes none. Only its own words: a level it
 * adds has no description until its line is copied here (`claude-code-effort-wire.test.ts` compares them).
 */
export const EFFORT_DESCRIPTIONS: Record<string, string> = {
  low: 'Quick, straightforward implementation',
  medium: 'Balanced approach with standard testing',
  high: 'Comprehensive implementation with extensive testing',
  xhigh: 'Extended reasoning with thorough analysis (on supported models)',
  max: 'Maximum capability with deepest reasoning (on supported models)',
}

function effortOf(id: string): DriverEffort {
  const description = EFFORT_DESCRIPTIONS[id]
  return { id, ...(description !== undefined ? { description } : {}) }
}

/**
 * How much conversation a Claude model holds, until a run on it says (the CLI tells it in each
 * turn's result, `contextWindowIn`, but not in its model list): the number that turns tokens into
 * "how full is this session". Only what the CLI was seen to say of each model (2.1.318 and 2.1.356, 2026-12):
 * a model this does not know shows no fullness until its first turn says it, which is honest.
 */
const CONTEXT_WINDOWS: { match: RegExp; tokens: number }[] = [
  { match: /^claude-(opus|sonnet)-5-6($|-)/, tokens: 1_000_000 },
  { match: /^claude-(opus|sonnet|haiku)-5-5($|-)/, tokens: 1_000_000 },
  { match: /^claude-fable-5-[12]($|-)/, tokens: 1_000_000 },
  { match: /^claude-(opus|sonnet|haiku)-4-/, tokens: 200_000 },
]

/** The window of a model by its full id, or `undefined` for a model this does not know. */
export function contextWindowOf(id: string): number | undefined {
  return CONTEXT_WINDOWS.find(entry => entry.match.test(id))?.tokens
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
}
