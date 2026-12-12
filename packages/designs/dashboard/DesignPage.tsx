import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, History, Link2, MessageCircle } from 'lucide-react'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MenuTick,
  SidebarCorner,
  buttonVariants,
  cn,
  runsAgain,
  useAction,
  usePolled,
  useModuleHost,
  type ModuleAgent,
} from '@openagt/ui/module'
import { boardShort, choicesOf, statusWords, type DesignRead } from '../src/design.js'
import { owed } from '../src/thread.js'
import { AsksCard } from './AsksCard.js'
import { DesignCanvas } from './DesignCanvas.js'
import { designsClient } from './lib/client.js'
import { CommentsPanel, keeps, type Shown } from './CommentsPanel.js'
import { designAsks } from './lib/asks.js'
import { useComments } from './lib/comments.js'
import { sessionName, useAgent } from './lib/list.js'
import { usePeople } from './lib/people.js'
import { useDesignRoom } from './lib/live.js'
import { PeopleHere } from './LivePeople.js'
import { useReach } from './lib/reach.js'
import { boardViewOf, statesOf, withBoardView, withStates, type BoardView } from './lib/states.js'
import { designPath } from './lib/route.js'
import { boardsWords, statusTone, writingBoard } from './lib/words.js'

/** How often a design open is read again: often, so boards a session writes show as they come. */
const READ_EVERY_MS = 3_000

/**
 * A design open: its boards on the canvas, under a bar with the way back to Designs, its title and
 * where it stands, the session that made it and how many boards it has, Comments, a Pick… of its
 * options, and Copy link. Comments opens the panel of its threads, whose menu says which are listed
 * and pinned on the canvas. An answer of the agent's that comes while the page is open shows in one
 * line at the canvas's corner, with Undo and "Rethink this"; the clock in the bar opens every ask
 * so far, each with its Undo. A link to a comment opens the design on it. Read again every few seconds, so a design being written fills in, and the
 * agent's answers come. The boards' states are kept in the address, and the board shown alone or
 * selected, so Copy link opens the same view; an open comment shows its board in the state it was made on.
 */
export function DesignPage({ projectId, folder, comment }: { projectId: string; folder: string; /** The comment a link opens the design on. */ comment?: string | undefined }) {
  const host = useModuleHost()
  const { value: read, state, reload } = usePolled<DesignRead | null | undefined>(
    () => designsClient(host).design(projectId, { folder }),
    undefined,
    READ_EVERY_MS,
    [projectId, folder],
    { remember: `designs:design:${projectId}:${folder}` },
  )
  const made = read?.design
  const maker = made?.session
  const agent = useAgent(host, projectId, maker, 15_000)
  const working = agent?.status === 'running'
  const back = () => host.backToPage('designs')
  const thread = useComments(host, projectId, folder)
  const { reach } = useReach(host, projectId, made, thread.comments)
  const people = usePeople(host, projectId, thread.comments, maker)
  const room = useDesignRoom(host, projectId, folder)
  const [states, setStates] = useState<Record<string, string>>(() => (typeof window === 'undefined' ? {} : statesOf(window.location.search)))
  // The board the address shows, alone or selected: where the canvas starts, and what it says since.
  const [boardView, setBoardView] = useState<BoardView>(() => (typeof window === 'undefined' ? {} : boardViewOf(window.location.search)))
  const onView = (view: BoardView) => {
    if (withBoardView('', view) === withBoardView('', boardView)) return
    setBoardView(view)
    host.adjustPage(undefined, withBoardView(window.location.search, view))
  }
  const [focused, setFocused] = useState<string | undefined>(comment)
  const [panel, setPanel] = useState(comment !== undefined)
  const [lit, setLit] = useState<string | undefined>(undefined)
  // Which comments the panel lists and the canvas pins, and whether it pins any.
  const [shown, setShown] = useState<Shown>('open')
  const [pins, setPins] = useState(true)
  const focusedComment = thread.comments.find(comment => comment.id === focused)
  // An open comment shows its board as it was when the comment was made.
  const shownStates = focusedComment?.board !== undefined && focusedComment.state !== undefined ? { ...states, [focusedComment.board]: focusedComment.state } : states
  const onState = (file: string, said: string) => {
    if (states[file] === said) return
    const next = { ...states, [file]: said }
    setStates(next)
    host.adjustPage(undefined, withStates(window.location.search, next))
  }
  const focus = (id: string | undefined) => {
    setFocused(id)
    if (id !== undefined) setPanel(true)
  }
  const owedCount = thread.comments.filter(owed).length
  // The asks so far, and whether they show: only the last one, in a line, or all of them. An
  // answer that comes while the page is open shows by itself; one from before waits to be opened.
  const asks = designAsks(thread.comments)
  const [asksShown, setAsksShown] = useState<'no' | 'last' | 'all'>('no')
  const lastAnswer = asks.find(ask => ask.answer)?.answer?.reply.at
  // The last answer there was when the comments were last read; null until they are read once.
  const seenAnswer = useRef<string | null>(null)
  useEffect(() => {
    if (!thread.read) return
    if (seenAnswer.current !== null && lastAnswer !== undefined && lastAnswer > seenAnswer.current) setAsksShown(was => (was === 'no' ? 'last' : was))
    seenAnswer.current = lastAnswer ?? ''
  }, [thread.read, lastAnswer])

  if (read === null || (read === undefined && state !== 'unknown'))
    return (
      <Frame bar={<Crumb onBack={back} title={folder} />}>
        <p className="p-8 text-sm text-muted-foreground">No such design in this project on this OpenAgent.</p>
      </Frame>
    )
  if (read === undefined) return <Frame bar={<Crumb onBack={back} title={folder} />}>{null}</Frame>

  return (
    <Frame
      bar={
        <>
          <Crumb onBack={back} title={made?.title ?? folder}>
            {made && <Badge tone={statusTone(made)}>{statusWords(made)}</Badge>}
            <span className="min-w-0 truncate text-xs text-muted-foreground max-md:hidden">
              {maker !== undefined && (
                <>
                  from the session{' '}
                  <a
                    href={host.agentHref(projectId, maker)}
                    onClick={event => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey) return
                      event.preventDefault()
                      host.openAgent(projectId, maker)
                    }}
                    className="text-foreground underline underline-offset-2 hover:text-primary"
                  >
                    {agent ? sessionName(agent) : maker}
                  </a>
                  {' · '}
                </>
              )}
              {boardsWords(read, working)}
            </span>
          </Crumb>
          <div className="ml-auto flex shrink-0 items-center gap-2 max-sm:gap-1">
            {made && (
              <Button variant="outline" size="sm" aria-pressed={panel} onClick={() => setPanel(!panel)} className={cn(panel && 'bg-accent')}>
                <MessageCircle aria-hidden className="size-3.5" />
                <span className="max-sm:sr-only">Comments</span>
                {owedCount > 0 ? <span className="rounded-full bg-warning/15 px-1.5 text-[11px] font-semibold text-warning">{owedCount} owed</span> : thread.comments.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">{thread.comments.length}</span>}
              </Button>
            )}
            {made && asks.length > 0 && (
              <Button variant="outline" size="sm" aria-label="The agent's answers" aria-pressed={asksShown !== 'no'} onClick={() => setAsksShown(asksShown === 'no' ? 'all' : 'no')} className={cn('px-2', asksShown !== 'no' && 'bg-accent')}>
                <History aria-hidden className="size-3.5" />
              </Button>
            )}
            <PeopleHere others={room.others} />
            {made && <PickMenu design={read} projectId={projectId} onPicked={reload} />}
            <CopyLink href={`${new URL(host.pageHref('designs', designPath(folder), projectId), window.location.href).href}${linkQuery(boardView, states)}`} />
          </div>
        </>
      }
    >
      {made ? (
        <div className="relative flex min-w-0 flex-1">
          <DesignCanvas
            design={made}
            written={read.written}
            at={{ projectId, folder }}
            writing={working ? writingBoard(read)?.file : undefined}
            fitKey={`${projectId}/${folder}`}
            comments={thread.comments}
            pins={pins ? thread.comments.filter(comment => keeps(shown, comment)).map(comment => comment.id) : []}
            people={people}
            focused={focused}
            lit={lit}
            onFocus={focus}
            states={shownStates}
            onState={onState}
            onSend={thread.send}
            onHand={(file, element, edit) => thread.hand(file, element, edit).then(done => (void reload(), done))}
            reach={reach}
            room={room}
            start={boardView}
            onView={onView}
            className="flex-1"
          />
          {asksShown !== 'no' && (
            <AsksCard
              asks={asks}
              list={asksShown === 'all'}
              onList={list => setAsksShown(list ? 'all' : 'last')}
              onOpen={focus}
              onClose={() => setAsksShown('no')}
              presses={id => ({ onUndo: (reply, undone) => thread.undo(id, reply, undone).then(done => (void reload(), done)), onRethink: () => thread.rethink(id) })}
            />
          )}
        </div>
      ) : (
        <p className="p-8 text-sm text-muted-foreground">{read.error}</p>
      )}
      {made && panel && (
        <CommentsPanel
          comments={thread.comments}
          design={made}
          people={people}
          open={focused}
          onOpen={setFocused}
          onReply={thread.reply}
          onPointed={setLit}
          onClose={() => setPanel(false)}
          shown={shown}
          onShown={setShown}
          pins={pins}
          onPins={setPins}
          onResolve={thread.resolve}
          onEdit={thread.edit}
          onDelete={thread.remove}
          onUndo={(id, reply, undone) => thread.undo(id, reply, undone).then(done => (void reload(), done))}
          onRethink={thread.rethink}
        />
      )}
    </Frame>
  )
}

/** What Copy link adds to the design's address: the board shown alone or selected, and the boards' views. */
function linkQuery(view: BoardView, states: Readonly<Record<string, string>>): string {
  const query = withStates(withBoardView('', view), states)
  return query === '' ? '' : `?${query}`
}

/** The page: its bar, and the canvas filling the rest of the window. */
function Frame({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  return (
    // The window's height, less the banner over the page when OpenAgent is not answering, and on a phone its bars, at the top and at the foot.
    <div className="relative flex h-[calc(100dvh-var(--top-banner,0px))] flex-col max-md:h-[calc(100dvh-3rem-var(--pages-bar,0px)-var(--top-banner,0px))]">
      <SidebarCorner />
      {/* As high as the sidebar's head, its line the same colour: the two lines are one. */}
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-4">{bar}</header>
      <div className="flex min-h-0 flex-1">{children}</div>
    </div>
  )
}

/** The way back, and where the design is: Designs / its title, and what follows it. */
function Crumb({ onBack, title, children }: { onBack: () => void; title: string; children?: ReactNode }) {
  return (
    <nav aria-label="Where you are" className="flex min-w-0 items-center gap-2 text-sm">
      <button type="button" onClick={onBack} className="focus-ring flex shrink-0 items-center gap-0.5 rounded-sm text-muted-foreground hover:text-foreground">
        <ChevronLeft aria-hidden className="size-4" />
        Designs
      </button>
      <span aria-hidden className="text-faint-foreground">
        /
      </span>
      <h1 className="min-w-0 truncate font-semibold">{title}</h1>
      {children}
    </nav>
  )
}

/** Pick…: the design's boards, the one picked ticked; a pick is written in its design.json. */
function PickMenu({ design, projectId, onPicked }: { design: DesignRead; projectId: string; onPicked: () => Promise<void> }) {
  const host = useModuleHost()
  const { busy, error, run } = useAction()
  const made = design.design!
  const pick = (file: string) =>
    run(async () => {
      const picked = await designsClient(host).pick(projectId, { folder: design.folder, board: file })
      if (!picked.ok) return picked
      await onPicked()
      return { ok: true as const }
    }, 'Could not pick the board')
  return (
    <>
      {error && (
        <span role="alert" className="truncate text-xs text-danger max-md:hidden">
          {error}
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger disabled={busy} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'data-[popup-open]:bg-accent')}>
          Pick…
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={made.picked ?? ''} onValueChange={value => void pick(String(value))}>
            {choicesOf(made).map(option => (
              <DropdownMenuRadioItem key={option.id} value={option.id}>
                <span className="min-w-0 flex-1 truncate">{option.title}</span>
                <MenuTick on={made.picked === option.id} />
                <span className="sr-only">{boardShort(option)}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

/** Copy link: the design's address, for a teammate to open. */
function CopyLink({ href }: { href: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    void navigator.clipboard?.writeText(href).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  return (
    <Button variant="outline" size="sm" onClick={copy}>
      {copied ? <Check aria-hidden className="size-3.5 text-success" /> : <Link2 aria-hidden className="size-3.5" />}
      <span className="max-sm:sr-only">{copied ? 'Copied' : 'Copy link'}</span>
    </Button>
  )
}
