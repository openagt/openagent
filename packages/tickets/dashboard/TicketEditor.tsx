import { useEffect, useRef, useState } from 'react'
import { CodeWords, Button, Input, Label, Textarea, rpcClient, useModuleHost, type ModuleHost } from '@openagt/ui/module'
import { newTicketFile, readTicketFile, topicsIn, writeTicketFile, type TicketFields } from '../src/ticket-file.js'
import { listTickets, ticketsChanged } from './lib/list.js'
import { focusTitleOnceShown } from './TicketHeader.js'

/** The fields of a ticket's form that were changed in it, and what they say. */
export type TypedFields = Partial<Omit<TicketFields, 'kept'>>

/** What `put` answered, when it refused: its reason. */
function refusal(output: unknown): string | undefined {
  const said = output as { ok?: unknown; reason?: unknown } | null
  return said && typeof said === 'object' && said.ok === false ? (typeof said.reason === 'string' ? said.reason : 'the ticket could not be saved') : undefined
}

/** Ticket `file` as it is now, a read of its own; throws when it is open no more: saved, it would be open again. */
async function ticketNow(host: ModuleHost, projectId: string, file: string): Promise<TicketFields> {
  const shown = await rpcClient<typeof import('../src/server.js')>(host).show(projectId, { file })
  if (!shown || shown.ticket.closed) throw new Error('the ticket was closed or deleted meanwhile.')
  return readTicketFile(shown.ticket.content)
}

/** Today on this computer, as a ticket's name starts: yyyy-mm-dd. */
function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/**
 * A ticket written by hand: its title, priority, topics, what it waits on and its text, saved with
 * the tickets command's `put`, like any other change to the tickets. Editing keeps
 * the lines above the title it does not show (`Issue:`, `PR:`); a new ticket is named by today
 * and its title, never over one already there.
 */
export function TicketEditor({
  projectId,
  file,
  initial,
  typed = {},
  issueLabel,
  workedBy,
  onChange,
  onSaved,
  onCancel,
}: {
  projectId: string
  /** The ticket edited; none for a new one. */
  file?: string | undefined
  /** The ticket as it is, blank for a new one. */
  initial: TicketFields
  /** What was typed in it before, when the form was left: its changed fields. */
  typed?: TypedFields | undefined
  /** The issue the ticket follows: its title and text are rewritten from it when it changes. */
  issueLabel?: string | undefined
  /** The session at work on the ticket, by its name: it started from the ticket as it was. */
  workedBy?: string | undefined
  /** The fields that differ from the ticket's, as they change: kept until it is saved or cancelled. */
  onChange: (typed: TypedFields) => void
  onSaved: (file: string) => void
  onCancel: () => void
}) {
  const host = useModuleHost()
  // The ticket as the form opened on it: a field that still reads so was not changed here.
  const [opened] = useState(initial)
  const [title, setTitle] = useState(typed.title ?? initial.title)
  const [priority, setPriority] = useState(typed.priority ?? initial.priority)
  const [topics, setTopics] = useState((typed.topics ?? initial.topics).join(', '))
  const [waiting, setWaiting] = useState(typed.waiting ?? initial.waiting)
  const [body, setBody] = useState(typed.body ?? initial.body)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    onChange({
      ...(title !== opened.title && { title }),
      ...(priority !== opened.priority && { priority }),
      ...(topics !== opened.topics.join(', ') && { topics: topicsIn(topics) }),
      ...(waiting !== opened.waiting && { waiting }),
      ...(body !== opened.body && { body }),
    })
  }, [title, priority, topics, waiting, body])

  const priorityOk = priority.trim() === '' || (/^\d+$/.test(priority.trim()) && Number(priority) <= 10)
  const untitled = title.trim() === ''
  // Pressed without a title: the field says it needs one, until it has one.
  const [askedTitle, setAskedTitle] = useState(false)
  const titleField = useRef<HTMLInputElement>(null)
  const priorityField = useRef<HTMLInputElement>(null)

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      let name = file
      if (name === undefined) {
        const listed = await listTickets(host, projectId)
        if ('error' in listed) throw new Error(listed.error)
        name = newTicketFile(title, today(), new Set(listed.tickets.map(ticket => ticket.file)))
      }
      // An agent or another tab may have written the ticket since: what was not changed here stays as it is there.
      const now = file === undefined ? opened : await ticketNow(host, projectId, file)
      const content = writeTicketFile({
        priority: priority === opened.priority ? now.priority : priority.trim(),
        topics: topics === opened.topics.join(', ') ? now.topics : topicsIn(topics),
        waiting: waiting === opened.waiting ? now.waiting : waiting,
        title: title === opened.title ? now.title : title,
        body: body === opened.body ? now.body : body,
        kept: now.kept,
      })
      const result = await host.act(projectId, ['put', name], 'tickets', content)
      if (!result.ok) throw new Error(result.error)
      const refused = refusal(result.output)
      if (refused) throw new Error(refused)
      ticketsChanged(projectId)
      focusTitleOnceShown(name)
      onSaved(name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <form
      className="max-w-180 space-y-4"
      onSubmit={event => {
        event.preventDefault()
        if (saving) return
        // What stops the save is said where it is, and the keyboard is taken there.
        if (untitled) {
          setAskedTitle(true)
          titleField.current?.focus()
        } else if (!priorityOk) priorityField.current?.focus()
        else void save()
      }}
    >
      {workedBy && <p className="text-sm text-muted-foreground">Session “{workedBy}” is working on this ticket and may not see your change.</p>}
      {issueLabel && (
        <p id="ticket-issue-note" className="text-sm text-muted-foreground">
          This ticket follows issue {issueLabel}: when the issue changes, your changes to the title and text may be overwritten.
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor="ticket-title">Title</Label>
        <Input
          ref={titleField}
          id="ticket-title"
          value={title}
          onChange={event => setTitle(event.target.value)}
          placeholder="What should be done, in a few words"
          // On a phone each field is a finger's 44, as the form's presses are.
          className="max-md:h-11"
          aria-invalid={askedTitle && untitled}
          // The issue's note is said at the two fields it may write again.
          aria-describedby={[askedTitle && untitled && 'ticket-title-missing', issueLabel && 'ticket-issue-note'].filter(Boolean).join(' ') || undefined}
          autoFocus
        />
        {askedTitle && untitled && (
          <p id="ticket-title-missing" className="text-xs text-danger">
            Give the ticket a title.
          </p>
        )}
      </div>
      <div className="flex gap-4 max-sm:flex-col">
        <div className="space-y-2 sm:w-32">
          <Label htmlFor="ticket-priority">Priority</Label>
          <Input ref={priorityField} id="ticket-priority" value={priority} onChange={event => setPriority(event.target.value)} inputMode="numeric" placeholder="0–10" className="max-md:h-11" aria-invalid={!priorityOk} aria-describedby={priorityOk ? undefined : 'ticket-priority-error'} />
        </div>
        <div className="flex-1 space-y-2">
          <Label htmlFor="ticket-topics">Topics</Label>
          <Input id="ticket-topics" value={topics} onChange={event => setTopics(event.target.value)} placeholder="ui, install" className="max-md:h-11" />
        </div>
      </div>
      {!priorityOk && (
        <p id="ticket-priority-error" className="text-xs text-danger">
          Priority is a whole number from 0 to 10, or empty for none.
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor="ticket-waiting">Waiting on</Label>
        <Input id="ticket-waiting" value={waiting} onChange={event => setWaiting(event.target.value)} placeholder="Nothing" className="max-md:h-11" aria-describedby="ticket-waiting-note" />
        <p id="ticket-waiting-note" className="text-xs text-muted-foreground">
          No agent plans or works on the ticket until you empty this field.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="ticket-body">Text</Label>
        <Textarea
          id="ticket-body"
          aria-describedby={issueLabel ? 'ticket-issue-note' : undefined}
          value={body}
          onChange={event => setBody(event.target.value)}
          // Enter makes a new line in the text; with Ctrl or ⌘ it saves the ticket.
          onKeyDown={event => {
            if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }}
          rows={14}
          className="font-mono text-sm"
          placeholder={'## TLDR\n\nWhat is wrong or missing, and what done looks like.\n\n## Why it matters\n\n…'}
        />
        <p className="text-xs text-muted-foreground">Markdown</p>
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          Not saved: <CodeWords text={error} />
        </p>
      )}
      {/* Kept in view at the window's foot (on a phone, on the bar of pages) while the form is longer than the window, what scrolls under it fading at its edge, as the automation form's foot. */}
      <div className="sticky bottom-(--foot) -mx-3 flex justify-end gap-2 bg-background px-3 py-3 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-4 before:bg-gradient-to-t before:from-background max-md:*:h-11 max-md:*:flex-1">
        <Button type="button" variant="secondary" size="lg" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" size="lg" loading={saving}>
          {saving ? 'Saving…' : file === undefined ? 'Create ticket' : 'Save'}
        </Button>
      </div>
    </form>
  )
}
