import type { AgentState } from './setup.js'

// The ids of the agent providers' items (`ui.attention`) and what a state says, with no Node in
// them: the server's items and the dashboard's fixes read the same ids.

/** The item about this computer: no agent provider can run yet. */
export const CONNECT_ITEM = 'connect'

/** The item about the session to start, for the agent `id`: its id names the agent the fix acts on. */
export function agentItem(id: string): string {
  return `agent:${id}`
}

/** The agent an item about the session to start is for, by {@link agentItem}'s id. */
export function agentOfItem(item: string | undefined): string | undefined {
  return item?.startsWith('agent:') ? item.slice('agent:'.length) : undefined
}

/** Whether the agent's program is missing here. One that is there and does not start is not, though installing it again is its fix too. */
export function notInstalled(state: AgentState): boolean {
  return !state.ready && /^\S+ not found/.test(state.problem ?? '')
}

/** Whether what is in the way of the agent is its own login. */
export function signedOut(state: AgentState): boolean {
  return / signed in/.test(state.problem ?? '')
}

/** The note about this computer that the agent `id` has a newer version out. */
export function updateItem(id: string): string {
  return `update:${id}`
}

/** sessions' entry in Settings: Sessions. */
export const SESSIONS_SETTINGS = 'sessions'
