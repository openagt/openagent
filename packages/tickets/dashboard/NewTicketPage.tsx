import { useKeptDraft, useModuleHost } from '@openagt/ui/module'
import type { TicketFields } from '../src/ticket-file.js'
import { TicketEditor, type TypedFields } from './TicketEditor.js'
import { TicketPageShell } from './TicketPageShell.js'

const BLANK: TicketFields = { priority: '', topics: [], waiting: '', title: '', body: '', kept: [] }

/** A ticket written by hand in one project: once created, its own page, in the form's place in the history, so Back goes where New ticket was pressed. */
export function NewTicketPage({ projectId }: { projectId: string }) {
  const host = useModuleHost()
  // What is typed is kept in this browser until it is created or put away with Cancel, as a new automation is: Back, a reload or a closed tab loses none of it.
  const [draft, setDraft, forget] = useKeptDraft<TypedFields>(`ticket:${projectId}`, {})
  const back = () => host.backToPage('tickets')
  return (
    <TicketPageShell onBack={back} crumbs={[{ label: 'New ticket' }]}>
      <h1 className="mb-6 text-xl font-semibold">New ticket</h1>
      <TicketEditor
        projectId={projectId}
        initial={BLANK}
        typed={draft}
        onChange={typed => setDraft(() => typed)}
        onSaved={file => {
          forget()
          host.adjustPage([file])
        }}
        onCancel={() => {
          forget()
          back()
        }}
      />
    </TicketPageShell>
  )
}
