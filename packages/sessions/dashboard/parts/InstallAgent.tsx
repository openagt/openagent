import { useEffect, useState } from 'react'
import { FixAction, serverPart, type ModuleHost } from '@openagt/ui/module'
import type { AgentState } from '../../src/in-dashboard/server.js'
import { server, useAgentStates } from '../reads.js'

// The install of an agent provider whose program is missing, run with the command its package declared:
// where its accounts are listed, where one is connected, and wherever an agent is picked, in another
// package's page too, whose own host calls its own server part.

type Calls = Pick<ModuleHost, 'callComputer'>

const SESSIONS = serverPart('@openagt/sessions')

/** The press that installs an agent's program, with the command it runs, while it runs, and why it failed. */
export function InstallAgent({ state, onChanged, size, variant, host = SESSIONS }: { state: AgentState; onChanged: () => void; size?: 'default' | 'sm' | undefined; variant?: 'secondary' | undefined; host?: Calls }) {
  const [error, setError] = useState<string | undefined>()
  if (state.ready || state.fix?.kind !== 'install') return null
  const press = async (): Promise<void> => {
    setError(undefined)
    const done = await server(host).install({ agent: state.agent })
    if (!done.ok) setError(done.error)
    onChanged()
  }
  const failed = error ?? state.failed
  return (
    <FixAction
      size={size}
      variant={variant}
      label={`Install ${state.label}`}
      busy={state.fixing !== undefined}
      busyWords={`Installing ${state.label}…`}
      command={state.fix.command}
      {...(failed !== undefined ? { failed } : {})}
      onPress={() => void press()}
    />
  )
}

/** Under a pick of an agent provider, the press that installs each of `missing`, by their ids. `onInstalled` is told once one is there, to read what it offers. */
export function InstallMissing({ missing, onInstalled, host = SESSIONS }: { missing: readonly string[]; onInstalled: () => void; host?: Calls }) {
  const { states, reload } = useAgentStates(host)
  const shown = (states ?? []).filter(state => missing.includes(state.agent))
  const there = shown.filter(state => state.ready).map(state => state.agent).join()
  useEffect(() => {
    if (there !== '') onInstalled()
  }, [there]) // eslint-disable-line react-hooks/exhaustive-deps
  const toInstall = shown.filter(state => !state.ready && state.fix?.kind === 'install')
  if (toInstall.length === 0) return null
  return (
    <div className="min-w-0 space-y-2">
      {toInstall.map(state => (
        <InstallAgent key={state.agent} state={state} onChanged={() => void reload()} size="sm" variant="secondary" host={host} />
      ))}
    </div>
  )
}
