import type { GitBranchesOptions } from './folder/branches-options.js'
import type { GitHostOptions, Publish } from './on-git-host.js'
import type { PluginsOptions } from '@openagt/plugins'
import type { SkillsOptions } from './skills-options.js'
import type { TeamCaller } from '@openagt/team'

/**
 * A session's options: one slice per module, each written by the module's control under the message
 * box, read by its session step, and kept on the session's record. A profile is a saved set of them. Each
 * package says what its own slice is.
 */
export interface SessionOptions {
  'agent-driver'?: AgentDriverOptions
  github?: GitHostOptions
  'git-branches'?: GitBranchesOptions
  skills?: SkillsOptions
  /** The Auto menu's pick, which git-branches and github act on: how far the session takes its work; absent, only what its prompt asks. */
  publish?: Publish
  plugins?: PluginsOptions
  profiles?: ProfilesOptions
  /** On a computer shared by a team, who the session is for: their logins, and the shared ones, are the ones it uses. Set by the app, never picked. */
  caller?: TeamCaller
}

/**
 * How much conversation a session holds (Dani's ask, 2026-12-03): a cap in tokens, under which its
 * agent compacts it (less usage, better answers, faster), or `full`, the model's whole window.
 */
export type ContextPick = number | 'full'

/** The least a cap may be: Claude Code takes no smaller window to compact at. */
export const LEAST_CONTEXT_CAP = 100_000

/** A context pick as a setting, a record or a command line keeps one, as far as it is one: `full`, or a whole number of tokens of at least {@link LEAST_CONTEXT_CAP}. */
export function contextPickOf(value: unknown): ContextPick | undefined {
  if (value === 'full') return 'full'
  const tokens = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens >= LEAST_CONTEXT_CAP ? tokens : undefined
}

/** The pick of no account, over one the session's profile has: its session starts on the first with room, as where none is picked. No account goes by it, as one needs a name. */
export const AUTOMATIC_ACCOUNT = ''

/** agent-driver's slice: the agent provider, its model and effort, its context cap, and the accounts its turns take. */
export interface AgentDriverOptions {
  /** The agent provider, by its id (`claude-code`, `codex`, `opencode`). */
  driver?: string
  model?: string
  effort?: string
  /** How much conversation the session holds before its agent compacts it: tokens, or the model's full window; sessions' own default when absent. */
  context?: ContextPick
  /** The account of the agent provider's the session starts on, by its name, the next one with room taking over at its limit; the first with room, the one that resets first, when absent, {@link AUTOMATIC_ACCOUNT}, or none this computer has. */
  account?: string
  /** The Claude accounts the session's turns take, as the Accounts page names them; every one of the computer's when none is named. With none of those named on it, the session does not start. */
  claude?: string[]
  /** The Codex accounts, the same way. */
  codex?: string[]
  /** The OpenCode accounts, the same way. */
  opencode?: string[]
}

/** What one agent provider starts on. */
export type AgentPicks = Pick<AgentDriverOptions, 'model' | 'effort' | 'account'>

/** agent-driver's slice of a profile: the agent provider a session starts on, and what each one starts on, by its id, whichever it is (#3232). */
export type ProfileAgentOptions = Omit<AgentDriverOptions, keyof AgentPicks> & { agents?: Record<string, AgentPicks> }

/** profiles' slice: the profile the session is on, whose options it gets under the ones picked for it. */
export interface ProfilesOptions {
  /** The profile, by its id; Default when absent. */
  profile?: string
}
