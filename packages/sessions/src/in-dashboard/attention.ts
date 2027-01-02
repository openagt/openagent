import type { PackagePlugins, Settings } from '@openagt/plugins'
import type { AttentionArgs, AttentionItem } from '@openagt/ui/plugin'
import type { AgentState } from './setup.js'
import { CONNECT_ITEM, agentItem, signedOut, notInstalled, updateItem } from './attention-items.js'
import { profileAgent } from '../profile-agent.js'
import type { SessionOptions } from '../session-options.js'
import { updatesHere, type AgentUpdate } from './updates.js'

// What the agent providers need of the person (`ui.attention`, #2394): on this computer, an agent
// provider to run sessions on, as long as none can run; and above the box that would start a session,
// what stops the agent its picks would run on, with the press that fixes it. Each is fixed by one
// of sessions' own actions (`attention.fix`): `connect` opens the window an account is added
// in, `install` installs the agent's program with the command its package declared. And an agent
// provider here with a newer version out, a note about this computer that is an update (not a step to
// set up): the Settings gear says it, as every update (his pick, 2026-12-10), Settings' Updates row
// counts it, and Settings › Updates has its press.

/** How long the items wait for the first read of the versions (npm, and each agent's own): later, the next read has them. */
const UPDATES_WAIT_MS = 2_000

/** The agents on this computer with their versions, as far as they are read within {@link UPDATES_WAIT_MS}. */
export function updatesSoon(plugins: PackagePlugins): Promise<AgentUpdate[]> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve([]), UPDATES_WAIT_MS)
    timer.unref()
    updatesHere(plugins)
      .read()
      .then(resolve, () => resolve([]))
      .finally(() => clearTimeout(timer))
  })
}

/** An agent provider's newer version, as a note about this computer that is an update: Settings › Updates has its press. */
export function updateNote(update: AgentUpdate): AttentionItem {
  const detail = `${update.label} ${update.latest} is out. This computer has ${update.installed}.`
  const said = update.updating ? { words: `Updating ${update.label}…`, update: { updating: true as const } } : { words: `${update.label} ${update.latest} is out`, update: {} }
  return { kind: 'note', scope: 'computer', id: updateItem(update.agent), ...said, detail, fix: { label: 'Settings › Updates', settings: 'updates' } }
}

/** What is in the way of the agent, in words. */
export function agentWords(state: AgentState): string {
  return notInstalled(state) ? `${state.label} is not installed.` : signedOut(state) ? `${state.label} is not signed in.` : (state.problem ?? `${state.label} cannot start.`)
}

/** The names of the agents, as a sentence lists them: "Claude Code or Codex". */
function either(states: readonly AgentState[]): string {
  const names = states.map(state => state.label)
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : (names[0] ?? 'an agent provider')
}

/** The item of the agent a session would be on, where it cannot run: what is in the way, and the press that fixes it. */
function sessionItem(state: AgentState): AttentionItem {
  const id = agentItem(state.agent)
  if (state.fixing) return { kind: 'setup', scope: 'session', id, words: `Installing ${state.label}…`, ...(state.fix ? { detail: `\`${state.fix.command}\`` } : {}) }
  // Signed out, it is one step, said as the press that takes it: connecting the agent here, in the app, not a command to type.
  if (signedOut(state) && state.list !== undefined) {
    return { kind: 'setup', scope: 'session', id, words: `Connect ${state.label}`, detail: `Sessions run on ${state.label}, with your own account.`, fix: { label: `Connect ${state.label}`, action: 'connect' } }
  }
  const fix = state.fix?.kind === 'install' ? { label: `Install ${state.label}`, action: 'install' } : state.list !== undefined && !notInstalled(state) ? { label: 'Add account', action: 'connect' } : undefined
  const words = agentWords(state)
  // The command an install runs is said under its words, so the person sees what is done on their computer; why the last one failed, after it.
  const detail = [fix?.action === 'install' ? `\`${state.fix!.command}\`` : state.problem !== words ? state.problem : undefined, state.failed].filter(Boolean).join(' ')
  return { kind: 'setup', scope: 'session', id, words, ...(detail ? { detail } : {}), ...(fix ? { fix } : {}) }
}

/**
 * What the agent providers need of the person: with no agent provider that can run here, one to
 * connect (about this computer, asked with no project); with session options asked (the launcher's), what stops the agent they
 * would run on: the one they name, else their profile's, else the first. Asked
 * about this computer alone, a note for each agent with a newer version out.
 */
export async function agentAttention(args: Omit<AttentionArgs, 'options'> & { options?: SessionOptions }, settings: Pick<Settings, 'get'>, states: () => Promise<AgentState[]>, updates: () => Promise<AgentUpdate[]>): Promise<AttentionItem[]> {
  // Asked about this computer alone (no project, no session to start): its agents' newer versions.
  const [all, versions] = await Promise.all([states(), args.project === undefined && args.options === undefined ? updates() : []])
  const items: AttentionItem[] = versions.filter(update => update.behind).map(updateNote)
  if (all.length === 0) return items
  // The step of this computer's, asked about it: a project's pages say what stops a session there by the item about the session to start.
  if (args.project === undefined && !all.some(state => state.ready)) {
    items.push({
      kind: 'setup',
      scope: 'computer',
      id: CONNECT_ITEM,
      words: 'Connect an agent provider',
      detail: `Sessions run on ${either(all)}, with your own account. One is enough; add the other any time.`,
      fix: { label: 'Connect an agent provider…', action: 'connect' },
    })
  }
  if (args.options !== undefined) {
    const named = args.options['agent-driver']?.driver ?? (await profileAgent(settings, args.options.profiles?.profile)).driver
    const state = all.find(one => one.agent === named) ?? all[0]!
    // With no agent that can run, it is the step of connecting one, said again.
    if (!state.ready) items.push({ ...sessionItem(state), ...(all.some(one => one.ready) ? {} : { step: CONNECT_ITEM }) })
  }
  return items
}
