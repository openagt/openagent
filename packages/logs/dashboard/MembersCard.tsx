import { Facts, NO_PROJECT, PageLink, Panel, PanelGroup, PanelShape, PersonMark, Slot, TEAM_SETTINGS, Tooltip, TooltipContent, TooltipTrigger, formatAge, formatDateTime, rpcClient, useModuleHost, usePolled, useProjects, type UiCardProps } from '@openagt/ui/module'
import { RunMark, runWord } from '@openagt/sessions/parts'
import type { Member } from '../src/members.js'
import { askAnywhere } from './sessions.js'

// The Overview's Members card, on a computer shared by a team (Team mode) alone: the people in
// Settings › Team, and nobody else (#3180), but for whoever never signed in and has no session to
// show (#3379). Each with the sessions they started in the last 30 days in the project shown, or
// everywhere, what those cost, whether one works or waits on an answer now, and when they started
// the last one. With Team mode off, no card.

/** How many days back the sessions count. */
const DAYS = 30

/** How many sessions of a member stand one way now, by their state's mark and word: "working", "needs answer", and counted "2 working", "2 need an answer". */
function Going({ status, count }: { status: 'running' | 'waiting'; count: number }) {
  return (
    <span className="flex items-center gap-1.5">
      <RunMark status={status} className="size-3" />
      {count === 1 ? runWord(status) : status === 'waiting' ? `${count} need an answer` : `${count} ${runWord(status)}`}
    </span>
  )
}

export function MembersCard({ projects }: UiCardProps) {
  const host = useModuleHost()
  const everywhere = projects.length === useProjects().length
  const ids = projects.map(project => project.id)
  // Everywhere: the sessions with no project too.
  const asked = everywhere ? [NO_PROJECT, ...ids] : ids
  const key = asked.join(',')
  const { value: members, state } = usePolled<Member[] | null>(
    () => askAnywhere(asked, place => rpcClient<typeof import('../src/server.js')>(host).members(place, { projects: asked, days: DAYS })),
    null,
    // A glance, not a feed.
    60_000,
    [key],
    // Kept for the next visit: the page opens with the members as last read, faded until they are read again.
    { remember: `logs:team:${key}`, stored: true },
  )
  // Nothing before the first read either: with Team mode off, no card shows and goes.
  if (members === null) return null
  return (
    <PanelGroup bare title="Members" action={<PageLink href={host.settingsHref(TEAM_SETTINGS)} onOpen={() => host.openSettings(TEAM_SETTINGS)}>Team</PageLink>}>
      <p className="-mt-2 mb-2 text-xs text-faint-foreground">{projects.length > 1 ? `Sessions of the last ${DAYS} days, all projects` : `Sessions of the last ${DAYS} days`}</p>
      <Slot of={{ state, value: members }} shape={<PanelShape />}>
        {() => (
          <Panel>
            {members.map(member => (
              <li key={member.login} aria-label={member.name ?? member.login} className="relative flex min-w-0 items-center gap-3 px-4 py-3 before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline">
                <PersonMark email={member.login} name={member.name} picture={member.avatar} you={member.you} />
                <div className="min-w-0 flex-1">
                  {/* The name, then how many of their sessions stand one way now at the line's end; where the card is too
                      narrow for both, those go under the name's line, so the name is cut only where it alone is wider. */}
                  <div className="flex flex-wrap items-center gap-x-3">
                    <p className="flex min-w-0 items-center gap-1.5 text-sm">
                      <span className="min-w-0 truncate font-medium" title={`@${member.login}`}>
                        {member.name ?? member.login}
                      </span>
                      {member.you && <span className="shrink-0 text-xs text-faint-foreground">you</span>}
                    </p>
                    {(member.working > 0 || member.waiting > 0) && (
                      <span className="ml-auto flex h-5 shrink-0 items-center gap-3 text-xs text-muted-foreground">
                        {member.working > 0 && <Going status="running" count={member.working} />}
                        {member.waiting > 0 && <Going status="waiting" count={member.waiting} />}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xs text-faint-foreground tabular-nums">
                    {member.sessions === 0 ? 'No sessions' : <Facts facts={[member.sessions === 1 ? '1 session' : `${member.sessions} sessions`, member.cost > 0 && `$${member.cost.toFixed(2)}`]} />}
                  </p>
                </div>
                {member.lastAt !== undefined && member.working === 0 && member.waiting === 0 && (
                  <Tooltip>
                    <TooltipTrigger render={<span className="shrink-0 text-xs text-faint-foreground tabular-nums" />}>{formatAge(member.lastAt)}</TooltipTrigger>
                    <TooltipContent>Last session started {formatDateTime(member.lastAt)}</TooltipContent>
                  </Tooltip>
                )}
              </li>
            ))}
          </Panel>
        )}
      </Slot>
    </PanelGroup>
  )
}
