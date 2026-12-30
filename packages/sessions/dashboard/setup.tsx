import { useState } from 'react'
import { Dialog, FixAction, useModuleHost, useViewsAt, type UiActionAt, type UiActionResult } from '@openagt/ui/module'
import type { AgentState } from '../src/in-dashboard/server.js'
import { agentOfItem } from '../src/in-dashboard/attention-items.js'
import { ConnectAgent, isAccountsList } from './AccountsCard.js'
import { server, useAgentStates } from './reads.js'

// What gets a coding agent running here, where the shell draws what needs the person
// (`ui.attention`, the items `../src/in-dashboard/attention.ts` says): the install of an agent whose program
// is missing, run with the command its package declared, and the press that gives it an account (`ConnectAgent`).

/** The press that installs an agent's program, with the command it runs, while it runs, and why it failed. */
export function InstallAgent({ state, onChanged, size, variant }: { state: AgentState; onChanged: () => void; size?: 'default' | 'sm' | undefined; variant?: 'secondary' | undefined }) {
  const host = useModuleHost()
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

/** Install the agent an item is about: the press under the line above the message box. */
export const installFix: UiActionAt<'attention.fix'> = {
  place: 'attention.fix',
  id: 'install',
  label: 'Install',
  busyLabel: 'Installing…',
  async run(host, on): Promise<UiActionResult> {
    const agent = on.item !== undefined ? agentOfItem(on.item) : undefined
    if (agent === undefined) return { ok: false, error: 'Which coding agent to install is not said.' }
    return server(host).install({ agent })
  },
}

/**
 * Connect a coding agent: for an item about one agent, the window its account is added in, where a module adds
 * accounts; for the one about this computer, each agent's press, the first the primary, an agent whose program is
 * missing installed first.
 */
function ConnectDialog({ on, onDone }: { on: { item?: string }; onDone: (result?: UiActionResult) => void }) {
  const host = useModuleHost()
  const { states, reload } = useAgentStates(host)
  const adds = useViewsAt('accounts.connect', undefined).length > 0
  const one = on.item !== undefined ? agentOfItem(on.item) : undefined
  const list = states?.find(state => state.agent === one)?.list
  if (one !== undefined && adds) return list !== undefined && isAccountsList(list) ? <ConnectAgent list={list} open onEnded={() => onDone({ ok: true })} onClosed={() => onDone()} /> : null
  const done = (): void => {
    void reload()
    onDone({ ok: true })
  }
  return (
    <Dialog open onOpenChange={open => !open && onDone()} title="Connect a coding agent">
      <p className="text-sm text-muted-foreground">Sessions run on a coding agent, with your own account. One is enough; add the other any time.</p>
      <div className="mt-4 flex max-w-full flex-wrap items-center gap-2">
        {(states ?? []).map((state, at) =>
          state.fix?.kind === 'install' && !state.ready ? (
            <InstallAgent key={state.agent} state={state} onChanged={() => void reload()} {...(at === 0 ? {} : { variant: 'secondary' as const })} />
          ) : state.list !== undefined && isAccountsList(state.list) ? (
            <ConnectAgent key={state.agent} list={state.list} {...(at === 0 ? { primary: true as const } : {})} onEnded={done} />
          ) : null,
        )}
      </div>
    </Dialog>
  )
}

export const connectFix: UiActionAt<'attention.fix'> = {
  place: 'attention.fix',
  id: 'connect',
  label: 'Connect a coding agent…',
  Dialog: ConnectDialog,
}
