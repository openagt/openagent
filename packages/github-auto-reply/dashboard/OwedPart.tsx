import { Check, MessageSquare } from 'lucide-react'
import { HoverDetails, rpcClient, useModuleHost, usePolled } from '@openagt/ui/module'
import { ActivityPart, EnvironmentRow, type UiSessionProps } from '@openagt/sessions/parts'
import type { OwedLine } from '../src/server.js'

// What the session owes on GitHub, in its Activity panel (`chat.part` at `activity`): each comment
// OpenAgent handed it, open or answered, oldest first, each opening the comment on GitHub. Nothing
// when it was handed none.

/** How often the list is read while the session works: a comment is handed, or the agent clears one. At rest, the check still clears what the session's account answered. */
export const WORKING_MS = 5_000
export const RESTING_MS = 30_000

export function OwedPart({ projectId, sessionId, working }: UiSessionProps) {
  const host = useModuleHost()
  const lines =
    usePolled<OwedLine[]>(
      () => rpcClient<typeof import('../src/server.js')>(host).owed(projectId, { sessionId }),
      [],
      working ? WORKING_MS : RESTING_MS,
      [projectId, sessionId, working],
      { remember: `github-auto-reply:owed:${projectId}:${sessionId}` },
    ).value ?? []
  if (lines.length === 0) return null
  const open = lines.filter(line => line.done === undefined).length
  return (
    <ActivityPart name="GitHub comments">
      {lines.map(line => (
        <EnvironmentRow
          key={line.url}
          icon={line.done === undefined ? MessageSquare : Check}
          details={<HoverDetails text={line.said} details={[{ name: 'Answered', value: line.done === undefined ? 'Not yet' : line.done.how }]} />}
          end={<span className="shrink-0 text-xs text-muted-foreground">{line.done === undefined ? 'open' : 'answered'}</span>}
        >
          <a href={line.url} target="_blank" rel="noreferrer" className={line.done === undefined ? undefined : 'text-muted-foreground'}>
            {line.said}
          </a>
        </EnvironmentRow>
      ))}
      <p className="text-xs text-muted-foreground">{open === 0 ? 'All answered.' : `${open} open`}</p>
    </ActivityPart>
  )
}
