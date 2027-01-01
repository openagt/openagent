import { useRef, useState } from 'react'
import { CodeWords, Markdown, Slot, useKeptDraft, useModuleHost, type ModuleHost } from '@openagt/ui/module'
import { claimState, ticketBody } from '../src/module.js'
import { readTicketFile } from '../src/ticket-file.js'
import { TicketPageShell, TicketPageNote, TicketPageShape } from './TicketPageShell.js'
import { TicketFacts, TicketHeader, ticketSlug } from './TicketHeader.js'
import { TicketEditor, type TypedFields } from './TicketEditor.js'
import { useTicket } from './lib/use-ticket.js'
import type { WorkspaceTicketDetail } from './lib/types.js'

/** The ticket whose page opens on its edit form: Edit ticket was chosen on its plan's tab. */
let editOnOpen: string | null = null

/** Open ticket `file`'s page on its edit form, from its plan's tab, beside it: the form edits the ticket, which that tab shows. */
export function openToEdit(host: ModuleHost, projectId: string, file: string): void {
  editOnOpen = file
  host.openPage('tickets', [file], projectId, { beside: true })
}

// One ticket's own page: its whole text, not just the head the list row reads, under the head it
// shares with its plan's page. `slug` is the same filename the list row and the URL carry, so this
// is a direct read by identity rather than a search through the list.
export function TicketDetailPage({
  projectId,
  slug,
}: {
  projectId: string
  /** The ticket's filename inside `tickets/`, same as `WorkspaceTicket.file`. */
  slug: string
}) {
  const host = useModuleHost()
  const { read, state, reload, released } = useTicket(projectId, slug)
  const ticket = read && 'ticket' in read ? read.ticket : null
  const onBack = () => host.backToPage('tickets')
  // The ticket written by hand in place of its text, until saved or left.
  const [editing, setEditing] = useState(() => {
    if (editOnOpen !== slug) return false
    editOnOpen = null
    return true
  })
  // What is typed in its form is kept in this browser until it is saved or put away with Cancel, as a new ticket's is: a page left, a reload or a closed tab loses none of it.
  const [typed, setTyped] = useKeptDraft<TypedFields>(`ticket:${projectId}:${slug}`, {})
  // The ticket as last read: a read that fails, or the ticket deleted meanwhile, leaves the form open on it, with what is typed.
  const lastRead = useRef<{ ticket: WorkspaceTicketDetail; holderStatus?: string | undefined } | undefined>(undefined)
  if (ticket && read && 'ticket' in read) lastRead.current = { ticket, holderStatus: read.holderStatus }
  const edited = editing ? lastRead.current : undefined

  return (
    <TicketPageShell
      onBack={onBack}
      crumbs={ticket ? [{ label: ticketSlug(ticket.file), file: true }] : []}
      aside={ticket && read && 'ticket' in read && !editing ? <TicketFacts projectId={projectId} ticket={ticket} holderStatus={read.holderStatus} sessions={read.sessions} /> : undefined}
    >
      <Slot of={{ state, value: read }} shape={<TicketPageShape />}>
        {read =>
          edited ? (
            <>
              <h1 className="mb-6 text-2xl font-semibold tracking-tight max-md:text-xl">Edit ticket</h1>
              <TicketEditor
                projectId={projectId}
                file={edited.ticket.file}
                initial={readTicketFile(edited.ticket.content)}
                typed={typed}
                onChange={now => setTyped(() => now)}
                issueLabel={edited.ticket.issue?.label}
                workedBy={edited.ticket.locked && claimState(edited.holderStatus) === 'working' ? (edited.ticket.lockedBySession?.name ?? edited.ticket.lockedBy) : undefined}
                // The form stays until the ticket is read as saved: closed sooner, it shows the last read.
                onSaved={() => {
                  setTyped(() => ({}))
                  void reload().then(() => setEditing(false))
                }}
                onCancel={() => {
                  setTyped(() => ({}))
                  setEditing(false)
                }}
              />
            </>
          ) : read && 'error' in read ? (
            <TicketPageNote>
              <span role="alert">Could not read the ticket: <CodeWords text={read.error} /></span>
            </TicketPageNote>
          ) : !ticket || !read ? (
            // Deleted by hand, or a stale/hand-typed link: a closed ticket still reads, as closed.
            <TicketPageNote>This ticket does not exist.</TicketPageNote>
          ) : (
            <>
              <TicketHeader
                projectId={projectId}
                ticket={ticket}
                holderStatus={read.holderStatus}
                tab="ticket"
                // A closed ticket is kept as it closed: saved, it would be open again.
                onEdit={ticket.closed ? undefined : () => setEditing(true)}
                onReleased={released}
              />
              <div className="max-w-180">
                <Markdown text={ticketBody(ticket.content)} look="page" />
              </div>
            </>
          )
        }
      </Slot>
    </TicketPageShell>
  )
}
