import { useState, type ComponentType } from 'react'
import { Button, Panel, PanelRow, useModuleHost, usePolled } from '@openagt/ui/module'
import type { OthersAccount } from '../src/accounts/accounts.js'
import { dayAdded } from './accounts.js'
import { server } from './reads.js'

/**
 * For an owner of a team, the accounts on this computer that only other people's sessions use, so
 * every account on it has a place where it is seen and taken off (#3467). Nothing while there is
 * none, as for a member. Neither their usage nor their emails: those are their own.
 */
export function OthersAccounts<Id extends string>({ agents, busy, onRemove }: { agents: readonly { id: Id; name: string; account: string; Logo: ComponentType<{ className?: string }> }[]; busy: boolean; onRemove: (agent: Id, name: string) => Promise<void> }) {
  const host = useModuleHost()
  const { value: others, reload } = usePolled<Record<string, OthersAccount[]>>(() => server(host).others({}), {}, null, [])
  // The one whose removal waits for the yes.
  const [removing, setRemoving] = useState<string>()
  const rows = agents.flatMap(agent => (others[agent.id] ?? []).map(account => ({ agent, account, key: `${agent.id} ${account.name}` })))
  if (rows.length === 0) return null
  return (
    <section aria-label="Other people's accounts" className="mt-4">
      <p className="mb-2 text-xs text-muted-foreground">Accounts that other people added and do not share. Only their own sessions use them.</p>
      <Panel>
        {rows.map(({ agent, account, key }) => (
          <PanelRow
            key={key}
            aria-label={`${account.name}, ${account.of} ${agent.account} account`}
            state={<agent.Logo className="size-4 text-muted-foreground" />}
            title={account.name}
            meta={[<span>{account.of}</span>, account.added !== undefined && <span>{`added ${dayAdded(account.added)}`}</span>]}
            under={
              removing === key && (
                <span role="group" aria-label={`Remove ${account.name}`} className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="min-w-0 grow basis-60 text-muted-foreground">{`Their sessions can no longer use this account, and its login is deleted from this computer.`}</span>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() =>
                      void onRemove(agent.id, account.name)
                        .then(reload)
                        .finally(() => setRemoving(undefined))
                    }
                  >
                    Remove
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRemoving(undefined)}>
                    Cancel
                  </Button>
                </span>
              )
            }
            actions={
              removing === key ? undefined : (
                <Button size="sm" variant="secondary" className="hover:text-danger" disabled={busy} aria-label={`Remove ${account.name}, ${account.of} account`} onClick={() => setRemoving(key)}>
                  Remove
                </Button>
              )
            }
          />
        ))}
      </Panel>
    </section>
  )
}
