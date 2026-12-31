import { useRef } from 'react'
import { ChevronDown } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, HEADING_PRESS_CLASS, MenuTick, NO_PROJECT, PageLink, Panel, PanelGroup, PanelShape, PersonMark, Slot, TEAM_SETTINGS, Tooltip, TooltipContent, TooltipTrigger, cn, formatAge, rpcClient, useModuleHost, usePolled, useProjects, type UiCardProps } from '@openagt/ui/module'
import type { Member } from '../src/members.js'
import { askAnywhere } from './sessions.js'
import { TIMESPANS, useTimespan } from './timespan.js'

// The Overview's Members card, on a computer shared by a team (Team mode) alone: who uses how much
// (#3380). The people in Settings › Team, and nobody else (#3180), but for whoever never signed in and
// has no session to show (#3379), each with their share of what the sessions of all of them cost, in
// the project shown, or everywhere: those they started in the timespan picked beside the title. A bar
// under the name is as long as the share: the longest is first and as wide as there is room, and none
// has a track, which read as progress towards something. When a member started their last session is
// under the pointer. With Team mode off, no card.

/** What the pointer over a member's row says: who they are on their git host, and when they last started a session. */
function saidOf({ login, sessions, cost, lastAt }: Member): string {
  return [`@${login}`, lastAt !== undefined && `last session started ${formatAge(lastAt)}`, sessions > 0 && cost === 0 && 'their coding agent has not said what the sessions cost'].filter(Boolean).join(' · ')
}

/** A share of the whole, 0 to 1, in words. */
const percent = (share: number): string => (share < 0.005 ? '<1%' : `${Math.round(100 * share)}%`)

/** The members, as the server part sorted them: whose cost the most first. */
function Bars({ members }: { members: readonly Member[] }) {
  const total = members.reduce((sum, { cost }) => sum + cost, 0)
  const most = Math.max(...members.map(({ cost }) => cost))
  return (
    <Panel>
      {members.map(member => (
        <Tooltip key={member.login}>
          {/* The panel's own columns: the shares take one width in every row, so the bars beside them have one scale. */}
          <TooltipTrigger render={<li aria-label={member.name ?? member.login} className="relative grid grid-cols-subgrid items-center px-4 py-2 before:absolute before:top-0 before:right-4 before:left-4 before:h-px not-first:before:bg-hairline" />}>
            <div className="flex min-w-0 items-center gap-3">
              <PersonMark email={member.login} name={member.name} picture={member.avatar} you={member.you} />
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5 text-sm">
                  <span className="min-w-0 truncate font-medium">{member.name ?? member.login}</span>
                  {member.you && <span className="shrink-0 text-xs text-faint-foreground">you</span>}
                </p>
                {member.cost > 0 && <div data-bar aria-hidden className="mt-1.5 h-2.5 min-w-0.5 rounded-[2px] bg-muted-foreground" style={{ width: `${(100 * member.cost) / most}%` }} />}
              </div>
            </div>
            <div className="col-span-2 pl-4 text-right text-xs text-faint-foreground tabular-nums">
              {member.cost > 0 && (
                <p className="text-muted-foreground">
                  <span className="text-sm font-semibold text-foreground">{percent(member.cost / total)}</span> usage
                </p>
              )}
              <p>{member.sessions === 0 ? 'No sessions' : member.sessions === 1 ? '1 session' : `${member.sessions} sessions`}</p>
            </div>
          </TooltipTrigger>
          <TooltipContent>{saidOf(member)}</TooltipContent>
        </Tooltip>
      ))}
    </Panel>
  )
}

export function MembersCard({ projects }: UiCardProps) {
  const host = useModuleHost()
  const [timespan, pick] = useTimespan()
  const everywhere = projects.length === useProjects().length
  const ids = projects.map(project => project.id)
  // Everywhere: the sessions with no project too.
  const asked = everywhere ? [NO_PROJECT, ...ids] : ids
  const key = `${timespan.id}:${asked.join(',')}`
  const { value: members, state } = usePolled<Member[] | null>(
    () => askAnywhere(asked, place => rpcClient<typeof import('../src/server.js')>(host).members(place, { projects: asked, ...(timespan.days !== undefined ? { days: timespan.days } : {}) })),
    null,
    // A glance, not a feed.
    60_000,
    [key],
    // Kept for the next visit: the page opens with the members as last read, faded until they are read again.
    { remember: `logs:team:${key}`, stored: true },
  )
  // Nothing before the first read either: with Team mode off, no card shows and goes. Once there, it
  // stays while another timespan is read.
  const there = useRef(false)
  if (members !== null || state !== 'unknown') there.current = members !== null
  if (!there.current) return null
  return (
    <PanelGroup
      bare
      title="Members"
      // Beside the title, not at the heading's end, whose presses show only under the pointer: a share says nothing without its timespan.
      badge={
        <DropdownMenu>
          <DropdownMenuTrigger className={cn(HEADING_PRESS_CLASS, '-ml-2 font-normal')} aria-label={`Timespan: ${timespan.label}`}>
            {timespan.label}
            <ChevronDown className="size-3.5" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-32">
            <DropdownMenuRadioGroup value={timespan.id} onValueChange={(id: string) => pick(id)}>
              {TIMESPANS.map(({ id, label }) => (
                <DropdownMenuRadioItem key={id} value={id}>
                  <span className="flex-1">{label}</span>
                  <MenuTick on={id === timespan.id} />
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      }
      action={
        <PageLink href={host.settingsHref(TEAM_SETTINGS)} onOpen={() => host.openSettings(TEAM_SETTINGS)}>
          Team
        </PageLink>
      }
    >
      <Slot of={{ state, value: members ?? [] }} shape={<PanelShape />} hold>
        {read => <Bars members={read} />}
      </Slot>
    </PanelGroup>
  )
}
