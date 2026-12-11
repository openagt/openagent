import { useState } from 'react'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import {
  Badge,
  Button,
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
  type UiPaneProps,
} from '@openagt/ui/module'
import { statusWords, type DesignFrom, type ListedDesign } from '../src/design.js'
import { DesignCanvas } from './DesignCanvas.js'
import { designsClient } from './lib/client.js'
import { designPath } from './lib/route.js'
import { useWorking } from './lib/session.js'
import { statusTone, writingBoard } from './lib/words.js'

// The Designs tab beside a session's chat: the designs the session made, live as its agent writes
// them, the newest shown, on the same canvas as Designs has, a board being written ringed; the
// others a pick away in the title; and "Open in Designs". On a project's own page, the way to the
// Designs page.

/** How often the session's designs are read again: often, so each board shows as it is written. */
const READ_EVERY_MS = 2_000

export function DesignsPane({ projectId, agentId, activity }: UiPaneProps) {
  const host = useModuleHost()
  if (agentId === undefined)
    return (
      <PaneNote action={<Button variant="outline" size="sm" onClick={() => host.openPage('designs', [], projectId)}>Open Designs</Button>}>
        A session’s designs show here as its agent writes them.
      </PaneNote>
    )
  return <SessionDesigns projectId={projectId} agentId={agentId} activity={activity} />
}

function SessionDesigns({ projectId, agentId, activity }: { projectId: string; agentId: string; activity: number | undefined }) {
  const host = useModuleHost()
  const working = useWorking(host, projectId, agentId)
  const { value, state } = usePolled<{ from: DesignFrom | 'gone'; designs: ListedDesign[] }>(
    () => designsClient(host).session(projectId, { agentId }),
    { from: 'gone', designs: [] },
    working ? READ_EVERY_MS : 15_000,
    [projectId, agentId, activity],
    { remember: `designs:pane:${projectId}:${agentId}` },
  )
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const shown = value.designs.find(design => design.folder === picked) ?? value.designs[0]

  if (state === 'unknown') return <Waiting shape={<RowShapes rows={2} />} />
  if (!shown) return <PaneNote>{value.from === 'gone' ? 'This session’s files are not on this computer.' : 'This session has made no design yet. Ask its agent for a mock.'}</PaneNote>
  const made = shown.design
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PaneTitle>
        <DesignPicker designs={value.designs} shown={shown} onPick={setPicked} />
      </PaneTitle>
      <PaneActions>
        <a
          href={host.pageHref('designs', designPath(shown.folder, agentId), projectId)}
          onClick={event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey) return
            event.preventDefault()
            host.openPage('designs', designPath(shown.folder, agentId), projectId)
          }}
          className="focus-ring flex shrink-0 items-center gap-0.5 rounded-sm px-1 text-xs whitespace-nowrap text-primary hover:underline"
        >
          Open in Designs
          <ArrowUpRight aria-hidden className="size-3.5" />
        </a>
      </PaneActions>
      {made ? (
        <DesignCanvas
          design={made}
          written={shown.written}
          at={{ projectId, session: agentId, folder: shown.folder }}
          writing={working ? writingBoard(shown)?.file : undefined}
          fitKey={shown.folder}
          className="flex-1"
        />
      ) : (
        <PaneNote>{shown.error}</PaneNote>
      )}
    </div>
  )
}

/** The design shown, by its title and where it stands; with several, a menu of the others. */
function DesignPicker({ designs, shown, onPick }: { designs: ListedDesign[]; shown: ListedDesign; onPick: (folder: string) => void }) {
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
