import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, FileCode, FileImage, FileText, History, Link2, Loader2, Share2 } from 'lucide-react'
import { CodeWords,
  Badge,
  Button,
  inPlace,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MenuTick,
  RowShapes,
  SidebarCorner,
  Waiting,
  buttonVariants,
  cn,
  sessionsAgain,
  typedInto,
  useAction,
  usePolled,
  useModuleHost,
} from '@openagt/ui/module'
import { boardShort, boardsOn, choicesOf, pageOf, pagesIn, statusWords, type CanvasPage, type DesignRead } from '../src/design.js'
import { AsksCard } from './AsksCard.js'
import { DesignCanvas } from './DesignCanvas.js'
import { boardActs } from './lib/boards.js'
import { pageActs, pinnedOn } from './lib/pages.js'
import { PageDeleted, PagesMenu } from './Pages.js'
import { designsClient } from './lib/client.js'
import { EXPORTS, downloadDesign } from './lib/export.js'
import { CommentsList, CommentsMenu, keeps, type Shown } from './Comments.js'
import { designAsks } from './lib/asks.js'
import { BoardLinksContext } from './lib/boardlinks.js'
import { useComments } from './lib/comments.js'
import { PANEL_ROOM, staysBeside } from './lib/panel.js'
import { GONE_SESSION, sessionName, useSession } from './lib/list.js'
import { usePeople } from './lib/people.js'
import { useDesignRoom } from './lib/live.js'
import { PeopleHere } from './LivePeople.js'
import { AN_AGENT, useReach, workerNamed } from './lib/reach.js'
import { boardViewOf, pageIn, statesOf, withBoardView, withPage, withStates, type BoardView } from './lib/states.js'
import { designPath } from './lib/route.js'
import { boardsWords, statusTone, writingBoard } from './lib/words.js'

/** How often a design open is read again: often, so boards a session writes show as they come. */
const READ_EVERY_MS = 3_000

/**
 * A design open: the boards of one of its pages on the canvas, under a bar with the way back to
 * Designs, its title, the page open and the menu of its pages (`Pages.tsx`), where it stands, the
 * session that made it and how many boards it has, Comments, a Pick… of its options, and Share: Copy link, and the design as a PNG, a PDF or its HTML files. Comments' menu shows all the comments in a list over the canvas (which
 * says which it lists, and the canvas pins), hides their pins, or resolves them all; a comment opens
 * as its thread beside its pin, the canvas moved to it, the list staying open with its row marked. An answer of the agent's that comes while the page is open is said at
 * the canvas's foot, with Undo; the clock in the bar opens every ask so far under it, where the
 * list of comments opens too, each with its Undo. A
 * link to a comment opens the design on it. Read again every few seconds, so a design being written fills in, and the
 * agent's answers come. The boards' states are kept in the address, the page open, and the board shown alone or
 * selected, so Copy link opens the same view; an open comment shows its board in the state it was made on,
 * on its board's page. A page deleted is said over the canvas, and ⌘Z puts it back while that is
 * the last thing done here.
 */
export function DesignPage({ projectId, folder, comment }: { projectId: string; folder: string; /** The comment a link opens the design on. */ comment?: string | undefined }) {
  const host = useModuleHost()
  const { value: read, state, failing, reload } = usePolled<DesignRead | null | undefined>(
    () => designsClient(host).design(projectId, { folder }),
    undefined,
    READ_EVERY_MS,
    [projectId, folder],
    { remember: `designs:design:${projectId}:${folder}` },
  )
  const made = read?.design
  const maker = made?.session
  // Read every couple of seconds while it works, so "writing …" stops soon after it does.
  const [busy, setBusy] = useState(false)
  const session = useSession(host, projectId, maker, busy ? 2_000 : 15_000)
  const working = session?.status === 'running'
  useEffect(() => setBusy(working), [working])
  const back = () => host.backToPage('designs')
  const thread = useComments(host, projectId, folder)
  const { reach, work } = useReach(host, projectId, made, thread.comments)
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
  // A board named in an answer of the page's list of asks, pressed: the canvas goes to it.
  const [goTo, setGoTo] = useState<{ file: string; n: number } | undefined>(undefined)
  // What is open over the canvas's top right, under the bar's buttons: the list of comments, or every ask so far. One takes the other's place.
  const [panel, setPanel] = useState<'comments' | 'asks' | undefined>(undefined)
  // The comment whose row of the list is pointed at.
  const [lit, setLit] = useState<string | undefined>(undefined)
  const canvas = useRef<HTMLDivElement>(null)
  /** Open a comment from a panel: the panel stays open beside its thread, where the canvas is wide enough for both. */
  const openFrom = (id: string) => {
    setFocused(id)
    if (staysBeside(canvas.current)) return
    setPanel(undefined)
    setLit(undefined)
  }
  // Which comments the list holds and the canvas pins, and whether it pins any.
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
  // Every ask so far, listed from the clock in the bar.
  const asks = designAsks(thread.comments)
  const boards = useMemo(() => boardActs(host, projectId, folder, reload), [host, projectId, folder, reload])
  // The page open: the one picked from the menu, or the one the address names; else the one open so far, wherever it is
  // in their order now; else the page of the board the address shows; else the first.
  const [pageId, setPageId] = useState<string | undefined>(() => (typeof window === 'undefined' ? undefined : pageIn(window.location.search)))
  const pages = made ? pagesIn(made) : []
  const opened = useRef<string | undefined>(undefined)
  const page = made ? (pages.find(each => each.id === pageId) ?? pages.find(each => each.id === opened.current) ?? pageOf(made, made.boards.find(board => board.file === (boardView.board ?? boardView.selected)) ?? {})) : undefined
  opened.current = page?.id
  const several = pages.length > 1
  const showPage = (id: string) => {
    setPageId(id)
    host.adjustPage(undefined, withPage(window.location.search, id))
  }
  /** Open a page from its menu: a thread open on another page's board is closed. */
  const openPage = (id: string) => {
    if (id !== page?.id) setFocused(undefined)
    showPage(id)
  }
  // A comment opened, from a link or from beside the canvas, is shown on its board's page.
  const focusedOn = made?.boards.find(board => board.file === focusedComment?.board)
  const focusedPage = made && focusedOn ? pageOf(made, focusedOn).id : undefined
  useEffect(() => {
    if (focusedPage !== undefined && focusedPage !== page?.id) showPage(focusedPage)
    // Once per comment opened: the person may leave its page after.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, focusedPage])
  // A board named in an answer, pressed: its page opened, and the canvas goes to it.
  const goToBoard = useRef<(file: string) => void>(() => {})
  goToBoard.current = (file: string) => {
    const board = made?.boards.find(each => each.file === file)
    if (!made || !board) return
    const on = pageOf(made, board).id
    if (on !== page?.id) openPage(on)
    setGoTo(was => ({ file, n: (was?.n ?? 0) + 1 }))
  }
  const boardLinks = useMemo(() => ({ boards: made?.boards ?? [], go: (file: string) => goToBoard.current(file) }), [made?.boards])
  // The canvas draws the open page's boards alone.
  const onPage = useMemo(() => (made && page ? { ...made, boards: boardsOn(made, page.id) } : undefined), [made, page?.id])
  const pageDoes = useMemo(() => pageActs(host, projectId, folder, reload), [host, projectId, folder, reload])
  // The page deleted last, while its delete is the last thing done here: said over the canvas, and what ⌘Z puts back.
  const [deleted, setDeleted] = useState<CanvasPage | undefined>(undefined)
  const putBack = async (gone: CanvasPage) => {
    const done = await pageDoes.restore(gone.id)
    if (done.ok) {
      setDeleted(undefined)
      showPage(gone.id)
    }
    return done
  }
  useEffect(() => {
    if (!deleted) return
    // Before the canvas's own ⌘Z, which takes back the last thing done on it: one press, one thing taken back.
    const onKey = (event: KeyboardEvent) => {
      if (typedInto(event.target) || ['Meta', 'Control', 'Shift', 'Alt'].includes(event.key)) return
      // Any other key may do something on the canvas: the delete is the last thing done no more.
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== 'z') return setDeleted(undefined)
      event.preventDefault()
      event.stopImmediatePropagation()
      void putBack(deleted)
    }
    // So may a press on the canvas.
    const onPress = (event: PointerEvent) => {
      const on = event.target instanceof Element ? event.target : null
      if (on && canvas.current?.contains(on) && !on.closest('[data-page-deleted]')) setDeleted(undefined)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPress, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPress, true)
    }
    // `putBack` is the same for the page's life in all that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deleted])
  const undo = (id: string, reply: number, undone: boolean) => thread.undo(id, reply, undone).then(done => (void reload(), done))
  const presses = (id: string) => ({ onResolve: (resolved: boolean) => thread.resolve(id, resolved), onEdit: (text: string) => thread.edit(id, text), onDelete: () => thread.remove(id), onUndo: (reply: number, undone: boolean) => undo(id, reply, undone), onRethink: () => thread.rethink(id) })

  if (read === null || (read === undefined && state !== 'unknown'))
    return (
      <Frame bar={<Crumb onBack={back} title={folder} />}>
        <p className="p-8 text-sm text-muted-foreground">Could not find this design in this project.</p>
      </Frame>
    )
  if (read === undefined)
    return (
      <Frame bar={<Crumb onBack={back} title={folder} />}>
        <div className="flex-1 p-8 text-sm">{failing ? <p role="alert" className="text-danger">Could not read this design. Trying again…</p> : <Waiting shape={<RowShapes rows={2} />} />}</div>
      </Frame>
    )
  const designHref = new URL(host.pageHref('designs', designPath(folder), projectId), window.location.href).href

  return (
    <Frame
      bar={
        <>
          <Crumb onBack={back} title={made?.title ?? folder}>
            {page && (
              <>
                <span aria-hidden className="text-faint-foreground">
                  /
                </span>
                <PagesMenu pages={pages} open={page.id} onOpen={openPage} acts={pageDoes} link={id => `${designHref}?${withPage('', id)}`} onChanged={() => setDeleted(undefined)} onDeleted={setDeleted} />
              </>
            )}
            {made && <Badge tone={statusTone(made)}>{statusWords(made)}</Badge>}
            <span className="min-w-0 truncate text-xs text-muted-foreground max-md:hidden">
              {/* Its session by its name, never its id: nothing until the name is read; one that is gone said so, with no link. */}
              {maker !== undefined && session !== undefined && (
                <>
                  {session ? (
                    <>
                      from the session{' '}
                      <a
                        href={host.sessionHref(projectId, maker)}
                        onClick={inPlace(() => host.openSession(projectId, maker))}
                        className="text-foreground underline underline-offset-2 hover:text-primary"
                      >
                        {sessionName(session)}
                      </a>
                    </>
                  ) : (
                    `from ${GONE_SESSION}`
                  )}
                  {' · '}
                </>
              )}
              {boardsWords(read, working)}
            </span>
          </Crumb>
          <div className="ml-auto flex shrink-0 items-center gap-2 max-sm:gap-1">
            {made && <CommentsMenu comments={thread.comments} pins={pins} onPins={setPins} onList={() => setPanel('comments')} onResolveAll={() => void thread.resolveAll()} />}
            {made && asks.length > 0 && (
              <Button variant="outline" size="sm" aria-label="Earlier requests" aria-pressed={panel === 'asks'} onClick={() => setPanel(panel === 'asks' ? undefined : 'asks')} className={cn('px-2', panel === 'asks' && 'bg-accent')}>
                <History aria-hidden className="size-3.5" />
              </Button>
            )}
            <PeopleHere others={room.others} />
            {made && <PickMenu design={read} projectId={projectId} onPicked={reload} />}
            <ShareMenu href={`${designHref}${linkQuery(boardView, states, several ? page?.id : undefined)}`} at={made ? { projectId, folder } : undefined} states={shownStates} page={several ? page?.id : undefined} />
          </div>
        </>
      }
    >
      {onPage && page ? (
        <BoardLinksContext.Provider value={boardLinks}>
          <div ref={canvas} className="relative flex min-w-0 flex-1">
            <DesignCanvas
              design={onPage}
              written={read.written}
              at={{ projectId, folder }}
              writing={working ? writingBoard(read)?.file : undefined}
              fitKey={`${projectId}/${folder}/${page.id}`}
              comments={thread.comments}
              pins={pins ? thread.comments.filter(comment => keeps(shown, comment) && pinnedOn(pages, page.id, comment)).map(comment => comment.id) : []}
              people={people}
              focused={focused}
              lit={lit}
              onFocus={setFocused}
              aside={panel !== undefined ? PANEL_ROOM : 0}
              read={thread.read}
              onReply={thread.reply}
              presses={presses}
              states={shownStates}
              onState={onState}
              onSend={comment => thread.send(comment.board === undefined && several ? { ...comment, on: page.id } : comment)}
              onHand={(file, element, edit) => thread.hand(file, element, edit).then(done => (void reload(), done))}
              onBoards={boards}
              onFirstBoard={kind => designsClient(host).addBoard(projectId, { folder, kind, ...(several ? { on: page.id } : {}) }).then(async done => (done.ok ? (await reload(), { ok: true as const }) : done))}
              work={work}
              reach={reach}
              room={room}
              start={boardView}
              goTo={goTo}
              followed={work ? (work.name === AN_AGENT ? 'the agent' : workerNamed(work.name)) : working && session ? workerNamed(sessionName(session)) : undefined}
              onView={onView}
              className="flex-1"
            />
            {deleted && <PageDeleted page={deleted} onUndo={() => putBack(deleted)} onGone={() => setDeleted(undefined)} />}
            {panel === 'asks' && <AsksCard asks={asks} work={work} onAgain={(id, text) => void thread.reply(id, text)} onOpen={openFrom} onClose={() => setPanel(undefined)} presses={presses} />}
            {panel === 'comments' && (
              <CommentsList
                comments={thread.comments}
                design={made}
                people={people}
                open={focused}
                shown={shown}
                onShown={setShown}
                onOpen={openFrom}
                onResolve={thread.resolve}
                onPointed={setLit}
                onClose={() => setPanel(undefined)}
              />
            )}
          </div>
        </BoardLinksContext.Provider>
      ) : (
        <p className="p-8 text-sm text-muted-foreground">{read.error}</p>
      )}
    </Frame>
  )
}

/** What Copy link adds to the design's address: the page open, in a design of several; the board shown alone or selected; and the boards' views. */
function linkQuery(view: BoardView, states: Readonly<Record<string, string>>, page: string | undefined): string {
  const query = withStates(withBoardView(withPage('', page), view), states)
  return query === '' ? '' : `?${query}`
}

/** The page: its bar, and the canvas filling the rest of the window. */
function Frame({ bar, children }: { bar: ReactNode; children: ReactNode }) {
  return (
    // The window's height, less the banner over the page when OpenAgent is not answering, and on a phone its bars, at the top and at the foot.
    <div className="relative flex h-[calc(100dvh-var(--top-banner,0px))] flex-col max-md:h-[calc(100dvh-3rem-var(--pages-bar,0px)-var(--top-banner,0px))]">
      <SidebarCorner />
      {/* As high as the sidebar's head, its line the same colour: the two lines are one. On a phone, where one line has no
          room for both, where the design is stands over its presses. */}
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border px-4 max-md:h-auto max-md:flex-wrap max-md:gap-y-1 max-md:py-2">{bar}</header>
      <div className="flex min-h-0 flex-1">{children}</div>
    </div>
  )
}

/** The way back, and where the design is: Designs / its title, and what follows it. */
function Crumb({ onBack, title, children }: { onBack: () => void; title: string; children?: ReactNode }) {
  return (
    <nav aria-label="Where you are" className="flex min-w-0 items-center gap-2 text-sm max-md:w-full">
      {/* On a phone the bar over the page says it, with its own arrow: the room is the title's. */}
      <button type="button" onClick={onBack} className="focus-ring flex shrink-0 items-center gap-0.5 rounded-sm text-muted-foreground hover:text-foreground max-md:hidden">
        <ChevronLeft aria-hidden className="size-4" />
        Designs
      </button>
      <span aria-hidden className="text-faint-foreground max-md:hidden">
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
          <CodeWords text={error} />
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

const EXPORT_ICONS = { png: FileImage, pdf: FileText, html: FileCode } as const

/**
 * Share: Copy link first, the design's address, for a teammate to open; then the design as a file
 * to keep or to hand to somebody without OpenAgent: a PNG, one picture of every board as on the
 * canvas; a PDF, a page per board; HTML, a zip of the design's files. Each has the boards in the
 * views the page shows them in; of a design of several pages, a PNG has the boards of the page open, the others every page's. The server makes the file, which takes a moment: the button says so.
 */
function ShareMenu({ href, at, states, page }: { href: string; /** The design to download; none while it is not read, or broken: the link alone. */ at: { projectId: string; folder: string } | undefined; states: Readonly<Record<string, string>>; /** The page open, in a design of several: a PNG has its boards. */ page: string | undefined }) {
  const host = useModuleHost()
  const [copied, setCopied] = useState(false)
  const { busy, error, run } = useAction()
  const copy = () =>
    void navigator.clipboard?.writeText(href).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  return (
    <>
      {error && (
        <span role="alert" className="truncate text-xs text-danger max-md:hidden">
          <CodeWords text={error} />
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger disabled={busy} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'data-[popup-open]:bg-accent')}>
          {busy ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : copied ? <Check aria-hidden className="size-3.5 text-success" /> : <Share2 aria-hidden className="size-3.5" />}
          <span className="max-sm:sr-only">{busy ? 'Making the file…' : copied ? 'Link copied' : 'Share'}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem onClick={copy}>
            <Link2 aria-hidden className="size-4" />
            Copy link
          </DropdownMenuItem>
          {at && <DropdownMenuSeparator />}
          {at &&
            EXPORTS.map(each => {
              const Icon = EXPORT_ICONS[each.as]
              return (
                <DropdownMenuItem
                  key={each.as}
                  onClick={() =>
                    void run(
                      () =>
                        downloadDesign(host, at, each.as, states, page).then(
                          () => ({ ok: true as const }),
                          (err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }),
                        ),
                      'Could not make the file',
                    )
                  }
                >
                  <Icon aria-hidden className="size-4" />
                  <span className="flex-1">{each.label}</span>
                  <span className="text-xs text-muted-foreground">{each.gives}</span>
                </DropdownMenuItem>
              )
            })}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
