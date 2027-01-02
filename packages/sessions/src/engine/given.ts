import type { PromptLine } from '@openagt/agent-driver'
import { contextPickOf, type ContextPick, type SessionOptions } from '../session-options.js'

// What a message gives the session from it on: its options are OpenAgent's (`SessionOptions`), one slice per
// module, and its driver hands them back with the line. Whoever can write to a session's inbox can name
// anything in them, so each is taken only as far as it is what it should be.

/** The options a line came with: none for an answer, or a message that changes nothing. */
function optionsOf(line: PromptLine): SessionOptions {
  return line.kind === 'message' ? ((line.options ?? {}) as SessionOptions) : {}
}

/**
 * The repos a message gives the session, by their folders: the ones its options name (the session
 * box's Repos), which the session copies into the session's folder; the ones it has already add nothing.
 */
export function givenRepos(line: PromptLine): string[] {
  const repos = optionsOf(line)['git-branches']?.repos
  return Array.isArray(repos) ? repos.flatMap(repo => (typeof repo?.from === 'string' && repo.from.trim() !== '' ? [repo.from] : [])) : []
}

/**
 * The Context a message gives the session from it on (the session box's Context): how much
 * conversation it holds before its agent compacts it; none for a message that names none.
 */
export function givenContext(line: PromptLine): ContextPick | undefined {
  return contextPickOf(optionsOf(line)['agent-driver']?.context)
}

/** The model and the effort a session goes on with: each absent for its agent provider's own default. */
export interface AgentPick {
  model?: string
  effort?: string
}

/**
 * The model and the effort a message gives the session from it on (the session box's Model and
 * Effort): what its options name of them, none for a message that names neither. A model named
 * without an effort runs at its own default level; an effort named alone goes with the model in force.
 */
export function givenAgent(line: PromptLine): AgentPick | undefined {
  const slice = optionsOf(line)['agent-driver']
  const model = named(slice?.model, MODEL_ID)
  const effort = named(slice?.effort, EFFORT)
  if (model === undefined && effort === undefined) return undefined
  return { ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }
}

/**
 * The account a message moves the session to (the session box's Account), by its name on the
 * agent provider's list: none for a message that names none. The name only picks among the accounts
 * the session may use (`AccountRotation`): it goes on no command line.
 */
export function givenAccount(line: PromptLine): string | undefined {
  const account = optionsOf(line)['agent-driver']?.account
  return typeof account === 'string' && account.trim() !== '' && account.length <= 200 ? account.trim() : undefined
}

/**
 * A model's id as the agent providers name them (`opus`, `claude-opus-5-5[1m]`, `gpt-6-sol`): what a
 * message names that is no such id is no pick. Whoever can write to a session's inbox can name one,
 * and it goes on the agent's command line.
 */
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,99}$/

/** An effort's name, as the agent providers name them (`high`, `xhigh`, `extra-high`). */
const EFFORT = /^[a-z][a-z-]{0,29}$/

/** A word that names something of the shape `shape`. */
function named(value: unknown, shape: RegExp): string | undefined {
  return typeof value === 'string' && shape.test(value.trim()) ? value.trim() : undefined
}

/** What a session goes on with once it takes a pick: the model picked at the pick's effort, or the model in force at the effort picked. */
export function pickedFrom(inForce: AgentPick, pick: AgentPick): AgentPick {
  const model = pick.model ?? inForce.model
  return { ...(model !== undefined ? { model } : {}), ...(pick.effort !== undefined ? { effort: pick.effort } : {}) }
}
