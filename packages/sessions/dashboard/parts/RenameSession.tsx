import { useRef, useState, type FormEvent } from 'react'
import { CodeWords, Button, Dialog, Input, useAction, useOpenAgentDown } from '@openagt/ui/module'
import { asSessionName, MAX_SESSION_NAME } from '../../src/session-name.js'
import { projectSessions } from './server.js'

/**
 * The "Rename session" dialog (#3444), which the session's menu opens: one field, on the name the session
 * has now, selected, so typing replaces it. A session with no short name goes by what it was asked: the
 * field then starts from that, cut to a name's length.
 */
export function RenameSession({ projectId, sessionId, name, onDone }: { projectId: string; sessionId: string; name: string; onDone: () => void }) {
  const [typed, setTyped] = useState(() => asSessionName(name))
  const field = useRef<HTMLInputElement>(null)
  const { busy, error, run } = useAction()
  const down = useOpenAgentDown()
  const next = asSessionName(typed)
  const same = next === name.trim()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (next === '' || busy || down) return
    if (same) return onDone()
    void run(() => projectSessions.rename(projectId, { sessionId, name: next }), 'Could not rename the session.').then(outcome => {
      if (outcome.ok) onDone()
    })
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onDone() }} title="Rename session" initialFocus={field}>
      <form className="flex w-full flex-col gap-2" onSubmit={submit}>
        <Input ref={field} name="session-name" aria-label="Name" value={typed} maxLength={MAX_SESSION_NAME} disabled={busy} onFocus={event => event.target.select()} onChange={event => setTyped(event.target.value)} />
        {error && <p role="alert" className="text-xs text-danger"><CodeWords text={error} /></p>}
        <div className="mt-2 flex justify-end gap-2 max-md:[&_button]:h-11">
          <Button type="button" variant="secondary" disabled={busy} onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={next === '' || same || down}>
            {busy ? 'Renaming…' : 'Rename'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
