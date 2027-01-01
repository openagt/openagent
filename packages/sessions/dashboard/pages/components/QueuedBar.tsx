import { useContext, type ReactNode } from 'react'
import { CornerDownLeft, PencilLine, X } from 'lucide-react'
import { CodeWords, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/ui/module'
import { OpenAgentDownContext } from '@openagt/ui/module/sessions'

// The messages queued for after the agent's turn (⌘Enter), as Claude Code on the web keeps them: not
// in the chat, which they are no part of yet, but in a thin bar right above the message box, under
// the pull request's bar when it is there. "1 message queued", then a row per message, in the order
// queued: its first line, and its three presses: send now (the agent reads it at its next step),
// edit (it goes back into the box), remove. Once the agent reads one, the chat has it where it landed.

/** A message queued for after the turn, and what its presses do. */
export interface QueuedRow {
  id: string
  text: string
  /** The agent reads it at its next step, not at the turn's end. */
  onSendNow: () => void
  /** It goes back into the box. */
  onEdit: () => void
  /** It is taken back, and nothing more. */
  onRemove: () => void
}

/** The bar; nothing when no message is queued. `busy`: a send now is on its way. `refused`: why the session refused the last one. */
export function QueuedBar({ messages, busy = false, refused }: { messages: readonly QueuedRow[]; busy?: boolean; refused?: string | undefined }) {
  const down = useContext(OpenAgentDownContext)
  if (messages.length === 0) return null
  const count = `${messages.length} ${messages.length === 1 ? 'message' : 'messages'} queued`
  return (
    <section aria-label="Queued messages" className="mb-2 rounded-lg border border-border bg-card py-1 pr-1 pl-3 text-sm shadow-xs">
      <div className="flex h-6 items-center text-xs text-muted-foreground">{count}</div>
      {/* Many of them scroll: the message box under them stays in the window. */}
      <ul className="flex max-h-[35dvh] flex-col overflow-y-auto">
        {messages.map(message => (
          <li key={message.id} aria-label={message.text} className="flex h-8 min-w-0 shrink-0 items-center gap-0.5">
            <span title={message.text} className="min-w-0 flex-1 truncate pr-1 text-foreground">
              {message.text.replace(/\s+/g, ' ').trim()}
            </span>
            <Press label="Send now" disabled={down || busy} onClick={message.onSendNow}>
              <CornerDownLeft className="size-3.5" aria-hidden />
            </Press>
            <Press label="Edit" disabled={down} onClick={message.onEdit}>
              <PencilLine className="size-3.5" aria-hidden />
            </Press>
            <Press label="Remove" disabled={down} onClick={message.onRemove}>
              <X className="size-3.5" aria-hidden />
            </Press>
          </li>
        ))}
      </ul>
      {refused !== undefined && (
        <p role="alert" className="pb-1 text-xs text-danger">
          <CodeWords text={refused} />
        </p>
      )}
    </section>
  )
}

/** One of a row's presses: an icon, its name said by its tooltip. */
function Press({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button type="button" aria-label={label} disabled={disabled} onClick={onClick} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50">
            {children}
          </button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
