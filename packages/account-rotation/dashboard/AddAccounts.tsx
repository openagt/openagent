import { useEffect, useRef } from 'react'
import { Plus } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, HEADING_PRESS_CLASS } from '@openagt/ui/module'
import type { UiAccountsAddProps } from '@openagt/sessions/parts'
import { useAddAccount } from './adding.js'
import { AGENTS } from './agents.js'

/**
 * "Add", at the accounts card's title (`accounts.add`): whose agent the account is for, then its sign-in in a window.
 * A sign-in found under way, started before the page was opened, opens its window here; why one did not go through
 * while nobody watched it is said under the card.
 */
export function AddAccounts({ lists, onChanged, say }: UiAccountsAddProps) {
  const press = useRef<HTMLButtonElement>(null)
  // The person's own name is offered for an account, unless one of the agent's has it already.
  const add = useAddAccount({ adopt: true, onEnded: onChanged, taken: agent => [...(lists.find(each => each.list === agent)?.names ?? [])] })
  const { adding, naming, dismissed } = add
  // An account is added with its agent's program: one not installed is offered none.
  const addable = AGENTS.filter(agent => lists.some(each => each.list === agent.id && each.installed))
  const failed = AGENTS.flatMap(agent => {
    const why = adding?.[agent.id]?.failed
    return why !== undefined && why !== dismissed && naming !== agent.id ? [`${agent.name}: ${why}`] : []
  }).join('\n')
  useEffect(() => say(failed === '' ? undefined : failed), [failed]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {addable.length > 0 && (
        <DropdownMenu>
          {/* Unpainted, as a part's heading's presses are, pulled out by its own padding so its last mark ends on the card's edge. */}
          <DropdownMenuTrigger ref={press} className={HEADING_PRESS_CLASS} aria-label="Add an account">
            <Plus className="size-3.5" aria-hidden />
            Add
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[10rem]">
            {addable.map(agent => (
              <DropdownMenuItem key={agent.id} aria-label={`Add a ${agent.account} account`} onClick={() => add.open(agent.id)}>
                <agent.Logo className="size-3.5" />
                {`${agent.account} account`}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {add.dialog(press)}
    </>
  )
}
