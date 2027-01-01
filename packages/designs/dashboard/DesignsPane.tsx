import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import {
  Badge,
  Button,
  ButtonLink,
  inPlace,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MenuTick,
  PaneActions,
  PaneNote,
  PaneTitle,
  RowShapes,
  Waiting,
  cn,
  usePolled,
  useModuleHost,
} from '@openagt/ui/module'
import type { UiPaneProps } from '@openagt/sessions/parts'
import { boardsOn, pageOf, pagesIn, statusWords, type Design, type DesignRead } from '../src/design.js'
import { CommentsList, CommentsMenu, keeps, type Shown } from './Comments.js'
import { useComments } from './lib/comments.js'
import { PANEL_ROOM, staysBeside } from './lib/panel.js'
import { usePeople } from './lib/people.js'
import { useDesignRoom } from './lib/live.js'
import { useReach } from './lib/reach.js'
import { DesignCanvas } from './DesignCanvas.js'
import { boardActs } from './lib/boards.js'
import { pinnedOn } from './lib/pages.js'
import { PagesMenu } from './Pages.js'
import { designsClient } from './lib/client.js'
import { designPath } from './lib/route.js'
import { useWorking } from './lib/session.js'
import { showDesign, useShownDesign } from './lib/shown.js'
import { NoDesignYet } from './Unwritten.js'
import { statusTone, writingBoard } from './lib/words.js'

// The Designs tab beside a session's chat: the designs the session made, live as its agent writes
// them, the newest shown (or the one whose card in the chat was clicked), on the same canvas as Designs has, a board being written ringed; the
// others a pick away in the title; and "Open in Designs". A design of several pages shows one, the others a pick away too. With no design yet and its agent at work,
// a grey board saying one shows here as it is written. On a project's own page, the way to the
// Designs page.

/** How often the session's designs are read again: often, so each board shows as it is written. */
const READ_EVERY_MS = 2_000

export function DesignsPane({ projectId, sessionId, activity }: UiPaneProps) {
  const host = useModuleHost()
  if (sessionId === undefined)
    return (
      <PaneNote action={<ButtonLink variant="outline" size="sm" href={host.pageHref('designs', [], projectId)} onGo={() => host.openPage('designs', [], projectId)}>Open Designs</ButtonLink>}>
        A session’s designs show here as its agent writes them.
      </PaneNote>
    )
  return <SessionDesigns projectId={projectId} sessionId={sessionId} activity={activity} />
}

function SessionDesigns({ projectId, sessionId, activity }: { projectId: string; sessionId: string; activity: number | undefined }) {
  const host = useModuleHost()
  const working = useWorking(host, projectId, sessionId)
  const { value: designs, state, reload } = usePolled<DesignRead[]>(
    () => designsClient(host).session(projectId, { sessionId }),
    [],
    working ? READ_EVERY_MS : 15_000,
    [projectId, sessionId, activity],
    { remember: `designs:pane:${projectId}:${sessionId}` },
  )
  const picked = useShownDesign(projectId, sessionId)
  const shown = designs.find(design => design.folder === picked) ?? designs[0]

  if (state === 'unknown') return <Waiting shape={<RowShapes rows={2} />} />
  // Its agent at work, a design may be on its way: a grey board says it shows here, not a note that reads as the end.
  if (!shown) return working ? <NoDesignYet /> : <PaneNote>This session has made no design yet. Ask its agent for a mock.</PaneNote>
  const made = shown.design
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneTitle>
        <DesignPicker designs={designs} shown={shown} onPick={folder => showDesign(projectId, sessionId, folder)} />
      </PaneTitle>
      <PaneActions>
        <a
          href={host.pageHref('designs', designPath(shown.folder), projectId)}
          onClick={inPlace(() => host.openPage('designs', designPath(shown.folder), projectId))}
          className="focus-ring flex shrink-0 items-center gap-0.5 rounded-sm px-1 text-xs whitespace-nowrap text-primary hover:underline"
        >
          Open in Designs
          <ArrowUpRight aria-hidden className="size-3.5" />
        </a>
      </PaneActions>
      {made ? <PaneCanvas key={shown.folder} projectId={projectId} read={shown} design={made} working={working} reload={reload} /> : <PaneNote>{shown.error}</PaneNote>}
    </div>
  )
}

/** The design shown, on its canvas with its tools; a comment opened from its pin, or from the list of comments, shows its thread beside its pin. */
function PaneCanvas({ projectId, read, design, working, reload }: { projectId: string; read: DesignRead; design: Design; working: boolean; reload: () => unknown }) {
  const host = useModuleHost()
  const boards = useMemo(() => boardActs(host, projectId, read.folder, reload), [host, projectId, read.folder, reload])
  const thread = useComments(host, projectId, read.folder)
  const { reach, work } = useReach(host, projectId, design, thread.comments)
  const people = usePeople(host, projectId, thread.comments, design.session)
  const room = useDesignRoom(host, projectId, read.folder)
  const [states, setStates] = useState<Record<string, string>>({})
  const [focused, setFocused] = useState<string | undefined>(undefined)
  const open = thread.comments.find(comment => comment.id === focused)
  // The list of comments open over the canvas, which it lists and the canvas pins, and whether it pins any.
  const [listed, setListed] = useState(false)
  const [shown, setShown] = useState<Shown>('open')
  const [pins, setPins] = useState(true)
  const canvas = useRef<HTMLDivElement>(null)
  // The page shown, of a design of several: the first, until another is picked. The canvas draws its boards alone.
  const pages = pagesIn(design)
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const page = pages.find(each => each.id === picked) ?? pages[0]!
  const onPage = useMemo(() => ({ ...design, boards: boardsOn(design, page.id) }), [design, page.id])
  // A comment opened is shown on its board's page.
  const openOn = design.boards.find(board => board.file === open?.board)
  const openPage = openOn ? pageOf(design, openOn).id : undefined
  useEffect(() => {
    if (openPage !== undefined) setPicked(openPage)
  }, [focused, openPage])
  const presses = (id: string) => ({ onResolve: (resolved: boolean) => thread.resolve(id, resolved), onEdit: (text: string) => thread.edit(id, text), onDelete: () => thread.remove(id), onUndo: (reply: number, undone: boolean) => thread.undo(id, reply, undone), onRethink: () => thread.rethink(id) })
  return (
    <div ref={canvas} className="relative flex min-h-0 flex-1">
      <DesignCanvas
        design={onPage}
        written={read.written}
        at={{ projectId, folder: read.folder }}
        writing={working ? writingBoard(read)?.file : undefined}
        fitKey={`${read.folder}/${page.id}`}
        comments={thread.comments}
        pins={pins ? thread.comments.filter(comment => keeps(shown, comment) && pinnedOn(pages, page.id, comment)).map(comment => comment.id) : []}
        people={people}
        focused={focused}
        onFocus={setFocused}
        aside={listed ? PANEL_ROOM : 0}
        read={thread.read}
        onReply={thread.reply}
        presses={presses}
        states={open?.board !== undefined && open.state !== undefined ? { ...states, [open.board]: open.state } : states}
        onState={(file, state) => setStates(was => (was[file] === state ? was : { ...was, [file]: state }))}
        onSend={comment => thread.send(comment.board === undefined && pages.length > 1 ? { ...comment, on: page.id } : comment)}
        onHand={thread.hand}
        onBoards={boards}
        work={work}
        reach={reach}
        room={room}
        className="flex-1"
      />
      <PaneActions>
        {pages.length > 1 && (
          <PagesMenu
            pages={pages}
            open={page.id}
            onOpen={id => {
              // A thread open on another page's board is closed.
              if (id !== page.id) setFocused(undefined)
              setPicked(id)
            }}
          />
        )}
        <CommentsMenu compact comments={thread.comments} pins={pins} onPins={setPins} onList={() => setListed(true)} onResolveAll={() => void thread.resolveAll()} />
      </PaneActions>
      {listed && (
        <CommentsList
          comments={thread.comments}
          design={design}
          people={people}
          open={focused}
          shown={shown}
          onShown={setShown}
          onOpen={id => {
            setFocused(id)
            // The list stays open beside the thread where the tab is wide enough for both.
            if (!staysBeside(canvas.current)) setListed(false)
          }}
          onResolve={thread.resolve}
          onClose={() => setListed(false)}
        />
      )}
    </div>
  )
}

/** The design shown, by its title and where it stands; with several, a menu of the others. */
function DesignPicker({ designs, shown, onPick }: { designs: DesignRead[]; shown: DesignRead; onPick: (folder: string) => void }) {
  const title = shown.design?.title ?? shown.folder
  const badge = shown.design && <Badge tone={statusTone(shown.design)}>{statusWords(shown.design)}</Badge>
  if (designs.length < 2)
    return (
      <div className="flex min-w-0 items-center gap-2 pl-2">
        <h2 className="truncate text-sm font-medium">{title}</h2>
        {badge}
      </div>
    )
  return (
    <div className="flex min-w-0 items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger className={cn('focus-ring flex min-w-0 items-center gap-1 rounded-md px-2 py-1 text-sm font-medium hover:bg-accent data-[popup-open]:bg-accent')}>
          <span className="truncate">{title}</span>
          <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuRadioGroup value={shown.folder} onValueChange={value => onPick(String(value))}>
            {designs.map(design => (
              <DropdownMenuRadioItem key={design.folder} value={design.folder}>
                <span className="min-w-0 flex-1 truncate">{design.design?.title ?? design.folder}</span>
                <MenuTick on={design.folder === shown.folder} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {badge}
    </div>
  )
}
