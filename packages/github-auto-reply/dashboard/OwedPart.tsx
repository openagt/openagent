import { Check, MessageSquare } from 'lucide-react'
import { ActivityPart, EnvironmentRow, formatAge, HoverDetails, rpcClient, useModuleHost, usePolled, type UiRunProps } from '@openagt/ui/module'
import type { OwedLine } from '../src/server.js'

// What the session's run owes on GitHub, in its Activity panel (`chat.activity`): each comment
// OpenAgent handed it, open or answered, oldest first, each opening the comment on GitHub. Nothing
// when it was handed none.

/** How often the list is read while the run works: a comment is handed, or the agent clears one. At rest, the check still clears what the run's account answered. */
export const WORKING_MS = 5_000
export const RESTING_MS = 30_000

export function OwedPart({ projectId, agentId, working }: UiRunProps) {
  const host = useModuleHost()
  const lines =
    usePolled<OwedLine[]>(
      () => rpcClient<typeof import('../src/server.js')>(host).owed(projectId, { agentId }),
      [],
      working ? WORKING_MS : RESTING_MS,
      [projectId, agentId, working],
      { remember: `github-auto-reply:owed:${projectId}:${agentId}` },
    ).value ?? []
  if (lines.length === 0) return null
  const open = lines.filter(line => line.done === undefined).length
  return (
    <ActivityPart name="Owed on GitHub">
      {lines.map(line => (
        <EnvironmentRow
          key={line.url}
          icon={line.done === undefined ? MessageSquare : Check}
          details={
            <HoverDetails
              title={line.said}
              state={
                line.done === undefined
                  ? { mark: <MessageSquare className="size-3.5 shrink-0" aria-hidden />, said: `Not answered yet · handed ${formatAge(line.handed)}` }
                  : { mark: <Check className="size-3.5 shrink-0 text-success" aria-hidden />, said: `Answered · ${formatAge(line.done.at)}` }
              }
              details={[line.done !== undefined && { name: 'Answer', value: line.done.how }]}
            />
          }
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
