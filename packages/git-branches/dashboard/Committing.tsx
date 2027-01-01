import { useModuleHost, usePolled } from '@openagt/ui/module'
import type { UiSessionProps } from '@openagt/sessions/parts'
import { server } from './calls.js'

// What the project's row above a session's message box says while the agent does what its Commit
// press asked (drawn while the session works): "Committing…", where the next step stands once the session
// has ended. Read from the server part, which keeps the ask, so a page opened meanwhile
// says it too.

/** How often a working session is asked about: its commit takes seconds. */
const EVERY_MS = 2_000

/** "Committing…" while the session works on a Commit press's ask; nothing otherwise. */
export function Committing({ projectId, sessionId, working }: UiSessionProps) {
  const host = useModuleHost()
  const { value: committing } = usePolled<boolean>(working ? () => server(host).committing(projectId, { sessionId }) : null, false, EVERY_MS, [projectId, sessionId, working])
  return working && committing ? (
    <span role="status" className="text-muted-foreground">
      Committing…
    </span>
  ) : null
}
