import { useEffect, useRef, useState } from 'react'
import { computerRpcClient, useAskOn, usePolled, type ModuleHost } from '@openagt/ui/module'
import type { ComputerRpcClient } from '@openagt/ui/rpc'
import type { AgentDriverOptions } from '../src/session-options.js'
import type { AgentDefaults } from '../src/in-force.js'
import type { AgentOffered, AgentState } from '../src/in-dashboard/server.js'

// The package's server part, which every piece here reads through: what it reads is this
// computer's (the agent providers, their accounts), so it is called in
// no project. And the reads more than one piece shares, kept for the page's life under one name each.

type Server = typeof import('../src/in-dashboard/server.js')

/** The server part, for the host the piece is drawn with. */
export const server = (host: Pick<ModuleHost, 'callComputer'>): ComputerRpcClient<Server> => computerRpcClient<Server>(host)

/** How often what an agent needs to run here is asked again: often while an install runs, less while one is missing. */
const BUSY_MS = 2_000
const MISSING_MS = 8_000
const SELDOM_MS = 30_000

/** How often an open page asks for the models again, so one that came out shows in it (#3202): the server asks each agent about as often. */
const MODELS_MS = 15 * 60_000

/**
 * The agent providers with the models each offers, by their names; `undefined` until answered. Each
 * account offers its own (#2523): the ones of the agent `on` names are asked on the account it
 * starts on, where one is picked, the others' on the account their sessions take first. Kept for the
 * page's life, so a menu opened later names the models from its first frame; another account
 * picked, the ones known stand until its own are read. `loading`: none are known yet, and no read of them failed.
 */
export function useAgentsOffered(host: ModuleHost, { driver, account }: Pick<AgentDriverOptions, 'driver' | 'account'> = {}): { agents: AgentOffered[] | undefined; loading: boolean; reload: () => Promise<void> } {
  const on = driver !== undefined && account !== undefined ? { driver, account } : {}
  const key = Object.values(on).join('/')
  const { value, failing, reload } = usePolled<AgentOffered[] | undefined>(() => server(host).agents(on), undefined, MODELS_MS, [key], { remember: `sessions:agents:${key}` })
  const last = useRef(value)
  if (value !== undefined) last.current = value
  return { agents: last.current, loading: last.current === undefined && !failing, reload }
}

/** What each agent provider runs where nothing is picked, in the project or in none: what a start there is on. Kept in this browser, so the button names the model from its first frame. */
export function useDefaults(host: ModuleHost, projectId: string | undefined): { byAgent: Record<string, AgentDefaults> | undefined; loading: boolean; reload: () => Promise<void> } {
  const { value, failing, reload } = usePolled<Record<string, AgentDefaults> | undefined>(() => server(host).defaults(projectId !== undefined ? { projectId } : {}), undefined, SELDOM_MS, [projectId], { remember: `sessions:defaults:${projectId ?? ''}`, stored: true })
  return { byAgent: value, loading: value === undefined && !failing, reload }
}

/** Whether each agent provider can run here, asked again at the pace its last answer calls for: often while an install runs, less while an agent is missing. */
export function useAgentStates(host: Pick<ModuleHost, 'callComputer'>): { states: AgentState[] | undefined; reload: () => Promise<void> } {
  const [every, setEvery] = useState(SELDOM_MS)
  const { value, reload, refresh } = usePolled<AgentState[] | undefined>(() => server(host).states({}), undefined, every, [], { remember: 'sessions:states', stored: true })
  useAskOn(every, refresh)
  const next = value?.some(state => state.fixing) ? BUSY_MS : value?.some(state => !state.ready) ? MISSING_MS : SELDOM_MS
  useEffect(() => {
    if (next !== every) setEvery(next)
  }, [next, every])
  return { states: value, reload }
}

