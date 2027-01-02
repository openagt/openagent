import { memo, useRef, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { Ellipsis, FilePen, Folder, GitBranch, Laptop } from 'lucide-react'
import {
  ClockedPersonMark,
  MENU_SURFACE_CLASS,
  MENU_TRIGGER_OPEN_CLASS,
  PackageLogo,
  PersonMark,
  SchedulerMark,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  buttonVariants,
  capitalized,
  cn,
  inPlace,
  personName,
  type WaitingItem,
} from '@openagt/ui/module'
import type { SessionMetaStatus } from '@openagt/sessions'
import { RevealedTitle, SessionMark, agentOf, sessionState, useAgents, type MenuAt, PR_MARKS, type SessionPr } from '@openagt/sessions/parts'
import { RanOn } from './RanOn.js'
import { unchanged } from './unchanged.js'

/** A row of the sidebar's lists, the navigation's row (ui/nav-row): 32 high (44 on a phone), corners 8, the picked one filled, the one under the pointer half filled. Placed, so one that travels is drawn over the rows it passes (`useGlide`). */
const railRowClass = (active: boolean): string =>
  cn(
    'focus-ring rail-row relative flex w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-foreground transition-colors md:h-8 max-md:h-11',
    active ? 'bg-foreground/8' : 'hover:bg-foreground/4 active:bg-foreground/8',
  )

/** The marks a row has just before its age, with the age: 4 from its word, so closer to it than to the name; the box as wide as the longest age ("59m", "23h", "now") at the least, its end on one x down the list. */
const AGE_WITH_MARKS = 'flex min-w-7 shrink-0 items-center justify-end gap-1'

/** A person's mark on a row, beside its smaller marks. */
const PERSON_MARK = 'size-5 text-xs font-medium'

/** A Log row's age word inside the box it shares with the marks before it, which keeps its width. */
const AGE_WORD = 'shrink-0 text-[11px] leading-4 text-muted-foreground tabular-nums'

/** What a row shows beside its name and its age, by the person's picks: whose session it is, and which agent provider ran it. */
export type Showing = { person: boolean; agent: boolean }

/**
 * A session's pull requests as marks: one glyph per state they stand in, in the git host's colours, and
 * how many stand in it at the glyph's top right corner once there are several (his pick,
 * 2026-11-24), so two merged requests are one mark and not two. A request whose state is not known
 * has no mark (`PR_MARKS`).
 */
function PrMarks({ prs }: { prs: readonly SessionPr[] }) {
  const states = [...new Set(prs.flatMap(pr => (pr.state ? [pr.state] : [])))]
  return states.map(state => {
    const { Icon, tone } = PR_MARKS[state]
    const count = prs.filter(pr => pr.state === state).length
    return (
      // A count hangs past the glyph's corner: the room it takes is kept, so what follows (the age) stands clear of it (his ask, 2026-11-26).
      <span key={state} data-pr={state} className={cn('relative flex shrink-0 items-center', tone, count > 1 && 'mr-2')}>
        <Icon className="size-3" aria-hidden />
        {/* The smallest type step, drawn at three quarters: a count at a 14 glyph's corner. */}
        {count > 1 && <span className="absolute -top-2 -right-2 scale-75 rounded-full bg-sidebar px-0.5 text-xs leading-none font-bold tabular-nums">{count}</span>}
      </span>
    )
  })
}

// One session's row, one line: the state's mark, the session's name and how long ago it started, as
// Claude Code on the web lists its sessions. The name comes first (his pick, 2026-11-24): the row
// used to carry the project, the person and the agent provider's logo too, wherever the rows of a
// list differed in them, and at the rail's usual width that left the name three letters. What a
// row has beyond its name is now its pull requests and the work it left on the computer, just
// before its age, and whose session it is and which agent ran it once the person asks for them; all
// of it, and the project, is said when the row is pointed at.
/**
 * A row's ⋯, over its end: shown while the row is under the pointer or the keyboard is on it, when what
 * the row ends on (its marks, its age) is hidden. The row has no room for both. A finger has no hover:
 * there the open session's row shows it, beside its page on a tablet. A phone has no sidebar beside a
 * session: there the menu is its name's in its page's top bar.
 */
const ROW_MENU_SHOWN = {
  end: 'group-hover/menu-item:invisible group-has-focus-visible/menu-item:invisible',
  button: 'pointer-events-none opacity-0 group-hover/menu-item:pointer-events-auto group-hover/menu-item:opacity-100 group-has-focus-visible/menu-item:pointer-events-auto group-has-focus-visible/menu-item:opacity-100',
}

export const SessionRow = memo(DrawnRow, unchanged)

function DrawnRow({
  status,
  show,
  glide,
  part = 'log',
  menu,
  onMenu,
  onMenuNear,
  intent,
  naming = false,
  project,
  subtitle,
  age,
  active,
  href,
  onClick,
  onNear,
  driver,
  model,
  effort,
  base,
  standIn = false,
  saving = false,
  backgroundSince,
  now,
  startedOn,
  prs = [],
  need,
  person,
  said: personSays,
  name,
  picture,
  scheduled,
  startedBy,
  codingAccount,
}: {
  status: SessionMetaStatus
  /** Which of the marks that tell sessions apart the person asked for; the row's hover and its name say them all. */
  show: Showing
  /** What the row is known by as it travels between the Log and "Pinned"; none for a stand-in. */
  glide?: string | undefined
  /** Which of the sidebar's lists it is in. */
  part?: 'pinned' | 'log'
  /** Its session's menu, by the session's id, and whether it is open on this row; a stand-in has none. */
  menu?: { id: string; open: boolean } | undefined
  /** Opens that menu, under the ⋯ or at the pointer. */
  onMenu?: ((at: MenuAt) => void) | undefined
  /** The pointer or the keyboard reached the ⋯, before any press. */
  onMenuNear?: (() => void) | undefined
  intent: string | undefined
  /** The session's name is on its way: the row shows where it will go, not the prompt it would replace. */
  naming?: boolean
  /** When the sessions come from several projects, which one this is: the row's hover says it. */
  project?: string | undefined
  subtitle: string
  /** How long ago the date the list is ordered by was, its last prompt by default, in a word ("2m"), at the row's end. */
  age: string
  /** The agent that ran it, so the row can show whose session it was. */
  driver?: string | undefined
  /** The model it ran on, by the name its agent provider gives it: said with the agent. */
  model?: string | undefined
  /** How hard that model was told to think, by the agent provider's own word; none when it thought as it does by default. */
  effort?: string | undefined
  /** The branch it was told to start from; none for a session started from the default branch. */
  base?: string | undefined
  active: boolean
  /** The session's page; the stand-in for a session not listed yet has none, and is a button. */
  href?: string | undefined
  onClick: () => void
  /** The pointer or the keyboard reached the row, before any click. */
  onNear?: (() => void) | undefined
  /** The row stands in for a session just started, until that session's own row lands. */
  standIn?: boolean
  /** Ended clean, its process still saving its record and cleaning up its copy (#1455): the row must
   *  not say "done" while the session's own pill says "saving…". */
  saving?: boolean
  /** Running, since when its agent's turn is over and it waits, idle, on commands in the background: "In background", not working. */
  backgroundSince?: string | undefined
  /** The time it is read at, to the minute, which that wait counts to: given with it alone, so no other row is drawn again each minute. */
  now?: number | undefined
  /** The computer whose OpenAgent started the session, when that is another computer (#1648): a glyph names it. */
  startedOn?: string | undefined
  /** The session's pull requests, each with how it stands when the git host said: glyphs before the age. */
  prs?: readonly SessionPr[]
  /** What waits on the person for it, the Overview's "Waiting on human" item of it: the row waits, in its words. */
  need?: WaitingItem | undefined
  /** Whose session it is, by the email its record is kept under. */
  person?: string | undefined
  /** Who their mark says it is, and for a session an agent's account started, that account. */
  said?: string | undefined
  /** Their name, for their mark's letters: the person's own, for their own sessions. */
  name?: string | undefined
  /** Their picture: the git host's, else the person's own, for their own sessions. */
  picture?: string | undefined
  /** The scheduler's command that started it on its own, nobody asking: its clock stands for a person, and says the command. */
  scheduled?: string | undefined
  /** The agent's account that started it, no person asking: a small clock goes on the person's picture. */
  startedBy?: string | undefined
  /** The agent provider's account it ran on, as its record last said: a scheduled session's hover says it. */
  codingAccount?: string | undefined
}) {
  const ran = agentOf(useAgents(), driver)
  const titleText = naming ? '' : intent || 'New agent session'
  // A name that comes to a row that waited for it comes in as a new session's does.
  const waitedForName = useRef(false)
  if (naming) waitedForName.current = true
  // The mark: the state's hexagon, by the rule every row of a session reads (`sessionState`, the Logs page's
  // too), and the word that names it. What merged is said by its requests' own marks, beside it.
  const { state: marked, word } = sessionState({ status, saving, backgroundSince, prs }, need, now)
  const prWords = prs.map(pr => `#${pr.number}${pr.state ? ` ${PR_MARKS[pr.state].word}` : ''}`)
  const prSaid = prs.length > 0 ? `${prs.length === 1 ? 'PR' : 'PRs'} ${prWords.join(', ')}` : undefined
  // Work that never left the computer, in the words and icon of "Waiting on human", gray (his pick).
  const left = need?.mark === 'changes' || need?.mark === 'branch' ? { Icon: need.mark === 'changes' ? FilePen : GitBranch, said: [need.words, need.detail].filter(Boolean).join(' · ') } : undefined
  // A session the scheduler started on its own is nobody's: its clock says the command and the agent provider's account it ran on.
  const schedulerWords = scheduled !== undefined ? ['Scheduler', `/${scheduled}`, ...(codingAccount !== undefined ? [codingAccount] : [])].join(' · ') : undefined
  const personWords = schedulerWords ?? (person ? personSays : undefined)
  const Mark = startedBy !== undefined ? ClockedPersonMark : PersonMark
  const agentSaid = ran ? [ran.label, ...(model ? [model] : [])].join(' · ') : undefined
  // Everything about the session in one sentence, the row's name for a reader that cannot see its
  // marks or point at it: the word, where the session is and when it started, whose it is, which
  // agent provider ran it, and the computer it ran on.
  const said = [
    word,
    ...(project ? [project] : []),
    subtitle,
    ...(personWords ? [personWords] : []),
    ...(ran ? [ran.label] : []),
    ...(startedOn ? [`started on ${startedOn}`] : []),
    ...(prSaid ? [prSaid] : []),
    ...(left ? [left.said] : []),
  ].join(' · ')
  // The same, pointed at (his pick of three): the work on top, its name whole, how it stands and
  // since when, then what is known of where it is as a chip each; under a rule, who started it at
  // the left, their picture, name and address, and what ran it at the right, the model by its
  // maker's logo with how hard it thought. The logo says the agent provider: its name is not written.
  const chips: { fact: string; said: string; node: ReactNode }[] = [
    ...(project ? [{ fact: 'Project', said: [project, base].filter(Boolean).join(' · '), node: <Folder className="size-3 shrink-0" aria-hidden /> }] : []),
    ...prs.map(pr => {
      const mark = pr.state ? PR_MARKS[pr.state] : undefined
      return { fact: 'PR', said: `#${pr.number}${mark ? ` · ${capitalized(mark.word)}` : ''}`, node: mark ? <mark.Icon className={cn('size-3 shrink-0', mark.tone)} aria-hidden /> : null }
    }),
    ...(left ? [{ fact: 'Work', said: left.said, node: <left.Icon className="size-3 shrink-0" aria-hidden /> }] : []),
    ...(startedOn ? [{ fact: 'Started on', said: startedOn, node: <Laptop className="size-3 shrink-0" aria-hidden /> }] : []),
  ]
  // The ⋯ takes the place of what is at the row's end, which keeps its room, so the name stays cut where it was.
  const hidden = menu && cn(ROW_MENU_SHOWN.end, active && 'pointer-coarse:invisible', menu.open && 'invisible')
  const marks = (
    <>
      {/* The mark stands where a status word would, and carries that word for a reader who
          cannot see a colour. */}
      <span data-glide-new className="flex size-4 shrink-0 items-center justify-center">
        <SessionMark status={marked} label={word} />
      </span>
      <span className="rail-title min-w-0 flex-1 truncate text-sm font-normal">
        {/* Nothing yet, and something coming: a bar where the name goes, rather than a blank row or
            the prompt it is about to replace. */}
        {naming ? <span aria-hidden className="block h-3.5 w-2/3 animate-pulse rounded-sm bg-muted-foreground/20" /> : <RevealedTitle text={titleText} start={standIn || waitedForName.current} />}
      </span>
      {/* Just before its age: what is unusual about where the session is, one small glyph (another
          computer; rare, so the row stays a mark and a name nearly always), then its pull
          requests and the work it left on the computer. */}
      {/* With its age, in one box set to the right and at least as wide as the age's own: the
          ages still end on one x down the list, and the marks stand 4 from the age's word, not
          from its box's edge (his ask, 2026-11-26: the laptop stood far from a short "2d"). */}
      <span className={cn(AGE_WITH_MARKS, hidden)}>
          {startedOn && (
            <RowMark said={`Started on ${startedOn}`}>
              <Laptop className="size-3 text-muted-foreground" />
            </RowMark>
          )}
          {prSaid && prs.some(pr => pr.state) && (
            <RowMark said={prSaid}>
              <PrMarks prs={prs} />
            </RowMark>
          )}
          {left && (
            <RowMark said={left.said}>
              <left.Icon className="size-3 text-muted-foreground" />
            </RowMark>
          )}
        {/* How long ago the date the list is ordered by was, in a word, read down the rows' end. */}
        <span aria-hidden className={AGE_WORD}>
          {age}
        </span>
      </span>
      {/* Whose session it is and which agent provider ran it, once the person asks for them (the menu
          beside "Log"). With both, the agent's logo rides on the person's picture, one mark for
          the two, so the name keeps its room. The row of a session just started holds the picture's
          place with an empty circle, so its title has the same room when the session's own row lands. */}
      {show.person && (personWords || standIn) && (
        <span className={cn('relative flex shrink-0', hidden)}>
          {personWords ? (
            <RowMark said={personWords}>{scheduled !== undefined ? <SchedulerMark className={PERSON_MARK} /> : <Mark email={person} name={name} picture={picture} className={PERSON_MARK} />}</RowMark>
          ) : (
            <PersonMark className={PERSON_MARK} />
          )}
          {show.agent && ran && agentSaid && (
            <span className="absolute -right-1.5 -bottom-1 flex size-3 items-center justify-center rounded-full bg-sidebar">
              <RowMark said={agentSaid}>
                <PackageLogo svg={ran.logo} className="size-2.5 text-muted-foreground" />
              </RowMark>
            </span>
          )}
        </span>
      )}
      {show.agent && !(show.person && (personWords || standIn)) && ran && agentSaid && (
        <span className={cn('flex shrink-0', hidden)}>
          <RowMark said={agentSaid}>
            <PackageLogo svg={ran.logo} className="size-3 text-muted-foreground" />
          </RowMark>
        </span>
      )}
    </>
  )
  const row = {
    'aria-label': `${naming ? 'Naming this session' : titleText} · ${said}`,
    'aria-current': active ? ('page' as const) : undefined,
    className: railRowClass(active),
    ...(standIn ? { 'data-stand-in': '' } : {}),
    ...(glide !== undefined ? { 'data-glide': glide, 'data-glide-part': part } : {}),
    onPointerEnter: onNear,
    onFocus: onNear,
    ...(onMenu
      ? {
          onContextMenu: (event: ReactMouseEvent) => {
            event.preventDefault()
            onMenu({ box: new DOMRect(event.clientX, event.clientY), align: 'start' })
          },
        }
      : {}),
  }
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={href !== undefined ? <a href={href} {...row} onClick={inPlace(onClick)} /> : <button type="button" {...row} onClick={onClick} />}>{marks}</TooltipTrigger>
        {/* Pointed at, the row says all of it beside itself. One width for every row, so the card
            never changes size as the pointer goes down the list, and a long name or address wraps
            or is cut inside it. On the surface of the side panel's hover cards (HoverCardContent):
            filled, with no border, their corners (his pick, 12-12). */}
        <TooltipContent side="right" align="start" className={cn(MENU_SURFACE_CLASS, 'w-75 max-w-[calc(100vw-2rem)] border-0 p-0')}>
          <span className="block space-y-2 px-3 py-3">
            <span data-card="name" className="block text-sm font-medium whitespace-pre-wrap break-words">
              {titleText}
            </span>
            <span data-card="state" className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <SessionMark status={marked} />
              {capitalized(word)} · {subtitle}
            </span>
            {/* What it needs is about, whole: the question, the request to merge. Work left on this computer is a chip below. */}
            {need?.detail !== undefined && !left && (
              <span data-card="need" className="block text-xs text-muted-foreground break-words">
                {need.detail}
              </span>
            )}
            {chips.length > 0 && (
              <span role="list" className="flex flex-wrap gap-1.5 pt-0.5">
                {chips.map(chip => (
                  <span key={`${chip.fact} ${chip.said}`} role="listitem" aria-label={`${chip.fact}: ${chip.said}`} className="inline-flex max-w-full items-center gap-1 rounded-full bg-accent px-2 py-px text-xs text-muted-foreground">
                    {chip.node}
                    <span className="truncate">{chip.said}</span>
                  </span>
                ))}
              </span>
            )}
          </span>
          {(scheduled !== undefined || person || ran) && (
            <span data-card="foot" className="flex items-center gap-3 border-t border-border px-3 py-2">
              {scheduled !== undefined ? (
                <>
                  <SchedulerMark className="size-7" />
                  <span className="flex min-w-0 flex-1 flex-col leading-tight">
                    <span className="truncate text-sm">Scheduler · /{scheduled}</span>
                    {codingAccount !== undefined && <span className="truncate text-xs text-muted-foreground">{codingAccount}</span>}
                  </span>
                </>
              ) : person && (
                <>
                  <Mark email={person} name={name} picture={picture} className="size-7" />
                  <span className="flex min-w-0 flex-1 flex-col leading-tight">
                    {/* By their first name, as the sidebar's foot calls them: the foot shares its line with the model. */}
                    <span className="truncate text-sm">{personName(person, name).split(/\s+/)[0]}</span>
                    <span className="truncate text-xs text-muted-foreground">{startedBy !== undefined ? `Started by ${startedBy}` : person}</span>
                  </span>
                </>
              )}
              {ran && <RanOn ran={ran} model={model} effort={effort} className={cn(!person && scheduled === undefined && 'flex-1')} />}
            </span>
          )}
        </TooltipContent>
      </Tooltip>
      {menu && onMenu && (
        <button
          type="button"
          aria-label={`${titleText || 'This session'}, session actions`}
          aria-haspopup="menu"
          aria-expanded={menu.open}
          data-popup-open={menu.open ? '' : undefined}
          data-row-menu={menu.id}
          onPointerEnter={onMenuNear}
          onFocus={onMenuNear}
          onClick={event => onMenu({ box: event.currentTarget.getBoundingClientRect(), align: 'end' })}
          className={cn(
            buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
            MENU_TRIGGER_OPEN_CLASS,
            'absolute top-1/2 right-1 size-6 -translate-y-1/2 text-muted-foreground max-md:after:absolute max-md:after:-inset-2.5',
            ROW_MENU_SHOWN.button,
            active && 'pointer-coarse:pointer-events-auto pointer-coarse:opacity-100',
            menu.open && 'pointer-events-auto opacity-100',
          )}
        >
          <Ellipsis className="size-4 shrink-0" aria-hidden />
        </button>
      )}
    </>
  )
}

/** One small mark on a row, named for a reader that cannot see it; the row's hover says it in words. */
function RowMark({ said, children }: { said: string; children: ReactNode }) {
  return (
    <span role="img" aria-label={said} className="flex shrink-0 items-center gap-1">
      {children}
    </span>
  )
}
