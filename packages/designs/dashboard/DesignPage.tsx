import { useState, type ReactNode } from 'react'
import { Check, ChevronLeft, Link2 } from 'lucide-react'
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  buttonVariants,
  cn,
  runsAgain,
  useAction,
  usePolled,
  useModuleHost,
  type ModuleAgent,
} from '@openagt/ui/module'
import { boardShort, statusWords, type ListedDesign } from '../src/design.js'
import { DesignCanvas } from './DesignCanvas.js'
import { designsClient } from './lib/client.js'
import { sessionName } from './lib/list.js'
import { designPath } from './lib/route.js'
import { boardsWords, statusTone, writingBoard } from './lib/words.js'

/** How often a design open is read again: often, so boards a session writes show as they come. */
const READ_EVERY_MS = 3_000

/**
 * A design open: its boards on the canvas, under a bar with the way back to Designs, its title and
 * where it stands, the session that made it and how many boards it has, a Pick… of its boards, and
 * Copy link. Read from the project's folder, or from the session that holds it (`session`), again
 * every few seconds, so a design being written fills in.
 */
export function DesignPage({ projectId, folder, session }: { projectId: string; folder: string; session?: string | undefined }) {
  const host = useModuleHost()
  const { value: read, state, reload } = usePolled<ListedDesign | null | undefined>(
    () => designsClient(host).design(projectId, { folder, ...(session !== undefined ? { session } : {}) }),
    undefined,
    READ_EVERY_MS,
    [projectId, folder, session],
    { remember: `designs:design:${projectId}:${session ?? ''}:${folder}` },
  )
  const made = read?.design
  const maker = made?.session ?? session
  const { value: agent } = usePolled<ModuleAgent | undefined>(
    maker === undefined ? null : async () => (await host.agents(projectId, { ids: [maker] }))[0],
    undefined,
    15_000,
    [projectId, maker],
    'previous',
    runsAgain(projectId),
  )
  const working = agent?.status === 'running'
  const back = () => host.backToPage('designs')

  if (read === null || (read === undefined && state !== 'unknown'))
    return (
      <Frame bar={<Crumb onBack={back} title={folder} />}>
        <p className="p-8 text-sm text-muted-foreground">No such design here: {session !== undefined ? 'its session holds no such folder.' : 'the project’s designs/ folder has no such folder.'}</p>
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
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {made && <PickMenu design={read} projectId={projectId} session={session} onPicked={reload} />}
            <CopyLink href={new URL(host.pageHref('designs', designPath(folder, session), projectId), window.location.href).href} />
          </div>
        </>
      }
    >
      {made ? (
        <DesignCanvas
          design={made}
          written={read.written}
          at={{ projectId, session: read.session, folder }}
          writing={working ? writingBoard(read)?.file : undefined}
          fitKey={`${projectId}/${session ?? ''}/${folder}`}
          className="flex-1"
        />
      ) : (
        <p className="p-8 text-sm text-muted-foreground">{read.error}</p>
      )}
    </Frame>
  )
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

/** Pick…: the design's boards, the one picked ticked; a pick is written in its design.json, where the design was read from. */
function PickMenu({ design, projectId, session, onPicked }: { design: ListedDesign; projectId: string; session: string | undefined; onPicked: () => Promise<void> }) {
  const host = useModuleHost()
  const { busy, error, run } = useAction()
  const made = design.design!
  const onBranch = design.from === 'branch'
  const pick = (file: string) =>
    run(async () => {
      const picked = await designsClient(host).pick(projectId, { folder: design.folder, board: file, ...(session !== undefined ? { session } : {}) })
      if (!picked.ok) return picked
      await onPicked()
      return { ok: true as const }
    }, 'Could not pick the board')
  const press = (
    <DropdownMenuTrigger disabled={onBranch || busy} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'data-[popup-open]:bg-accent')}>
      Pick…
    </DropdownMenuTrigger>
  )
  return (
    <>
      {error && (
        <span role="alert" className="truncate text-xs text-danger max-md:hidden">
          {error}
        </span>
      )}
      <DropdownMenu>
        {onBranch ? (
          <Tooltip>
            <TooltipTrigger render={<span />}>{press}</TooltipTrigger>
            <TooltipContent>Its session has ended: the design is read from its branch, which a pick does not change.</TooltipContent>
          </Tooltip>
        ) : (
          press
        )}
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={made.picked ?? ''} onValueChange={value => void pick(String(value))}>
            {made.boards.map(board => (
              <DropdownMenuRadioItem key={board.file} value={board.file}>
                <span className="min-w-0 flex-1 truncate">{board.title}</span>
                <MenuTick on={made.picked === board.file} />
                <span className="sr-only">{boardShort(board)}</span>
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
      {copied ? 'Copied' : 'Copy link'}
    </Button>
  )
}
