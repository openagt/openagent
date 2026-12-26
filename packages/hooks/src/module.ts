import type { AccountAccess } from './account.js'
import type { AppAttention, AppLifecycle, AppRoute } from './app.js'
import type { AutomationLimit } from './automation.js'
import type { AppUninstall, CliCommand } from './cli.js'
import type { IssueAssignedAgents } from './issue.js'
import type { ProjectRef } from './project.js'
import type { PullRequestMerged } from './pull-request.js'
import type { RunAgent } from './agent.js'
import type { RunFolders, RunHost, RunRepos, RunSkills, RunStep } from './run.js'
import type { SettingScope } from './settings.js'

/** The hooks a module's Node part fills, by name. */
export interface NodeHooks {
  /** Its steps of the run pipeline. */
  'run.step'?: readonly RunStep[]
  /** The coding agents it drives. */
  'run.agent'?: readonly RunAgent[]
  /** The places it runs runs in. */
  'run.host'?: readonly RunHost[]
  /** Its skills for a run. */
  'run.skills'?: RunSkills
  /** The runs' own folders, found and let go, where it is the one that makes them. */
  'run.folder'?: RunFolders
  /** The repos a session has beside its project, where it is the one that copies them. */
  'run.repos'?: RunRepos
  /** Its accounts, used outside a run. */
  'account.access'?: AccountAccess
  /** Its part in the app's life. */
  'app.lifecycle'?: AppLifecycle
  /** What it says needs the person. */
  'app.attention'?: AppAttention
  /** The addresses it answers for callers that are no page of the app's. */
  'app.route'?: readonly AppRoute[]
  /** Where it holds the runs automations start by themselves. */
  'automation.limit'?: AutomationLimit
  /** The agents assigned to a project's issues, as it keeps that work. */
  'issue.assignedAgents'?: IssueAssignedAgents
  /** What it closes as a pull request merged. */
  'pullRequest.merged'?: PullRequestMerged
  /** The words it adds to the `openagent` command. */
  'cli.command'?: readonly CliCommand[]
  /** Its part in `openagent --uninstall`. */
  'app.uninstall'?: AppUninstall
}

export type HookName = keyof NodeHooks

export const HOOK_NAMES: readonly HookName[] = ['run.step', 'run.agent', 'run.host', 'run.skills', 'run.folder', 'run.repos', 'account.access', 'app.lifecycle', 'app.attention', 'app.route', 'automation.limit', 'issue.assignedAgents', 'pullRequest.merged', 'cli.command', 'app.uninstall']

/**
 * What makes a module a plugin: an Enabled row, a setting kept per person, per computer or per
 * project. One kept per project has a row for every project too, which a project follows until it
 * is switched there.
 */
export interface PluginInfo {
  scope: SettingScope
  /** Its name as a person reads it ("Automations"): its module's name when unsaid. */
  label?: string
  /** What it does, in one short sentence: what its package says of itself when unsaid. */
  about?: string
  /** The plugins it works through, by their modules' names (`scheduled-agents`): switched on, it switches them on too, where it is. */
  needs?: string[]
}

/** A module's Node part: what its package's `./module` entry default-exports. */
export interface ModuleDefinition {
  /** Its name: its package's name without the scope (`git-branches`), as run options and settings name it. */
  name: string
  /** For a plugin: where its Enabled row is kept. A core module, without it, is always on. */
  plugin?: PluginInfo
  hooks: NodeHooks
}

/** Type a module's default export: `export default defineModule({ ... })`. */
export function defineModule(definition: ModuleDefinition): ModuleDefinition {
  return definition
}

/** What a module may be named: lower-case words joined by dashes. */
export const MODULE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
