import { useEffect } from 'react'
import { ChevronRight } from 'lucide-react'
import { usePolled, useModuleHost, type UiCallProps } from '@openagt/ui/module'
import { DESIGN_FILE, putsIn, type DesignRead } from '../src/design.js'
import { MiniDesign } from './MiniDesign.js'
import { designsClient } from './lib/client.js'
import { designPath } from './lib/route.js'
import { showDesign } from './lib/shown.js'
import { boardsWords } from './lib/words.js'

// A design's card in a session's chat, under the step that put its design.json: its boards drawn
// small, its title, how far it is written ("3 of 4 boards · writing D"), and Open: it shows the design in
// the session's Designs tab beside the chat. Read
// again every few seconds while the session works, so the card fills in with its boards. Under a
// finished turn's answer, once its steps are folded, a card for each design the turn made or
// changed, a board alone too. A design the turn going on puts opens the session's Designs tab
// beside the chat, as claude.ai opens its canvas.

/** The designs a row of steps put the design.json of, each once, in the order put; with `boards`, those it put any file of. */
export function designsPut(calls: UiCallProps['calls'], boards = false): string[] {
  const folders: string[] = []
  for (const call of calls) {
    if (call.failed) continue
    for (const put of putsIn(call.command)) if ((boards || put.file === DESIGN_FILE) && !folders.includes(put.folder)) folders.push(put.folder)
  }
  return folders
}

/**
 * The designs that opened the Designs tab, by their run and folder: each opens it once in the page's
 * life, so a card drawn again (its turn folded) or the design's next board opens nothing, and a tab
 * the person closed stays closed.
 */
const opened = new Set<string>()

export function DesignCallCards({ projectId, agentId, working, calls, live, answer }: UiCallProps) {
  const host = useModuleHost()
  const folders = designsPut(calls, answer === true)
  // The turn going on put a file of a design: the Designs tab opens beside the chat, once for each design.
  const opens = live ? designsPut(calls, true).map(folder => `${agentId}:${folder}`).filter(key => !opened.has(key)).join('\n') : ''
  useEffect(() => {
    if (opens === '') return
    const keys = opens.split('\n')
    for (const key of keys) opened.add(key)
    showDesign(projectId, agentId, keys.at(-1)!.slice(agentId.length + 1))
    host.openPane(projectId, agentId, 'designs')
  }, [opens, host, projectId, agentId])
  if (folders.length === 0) return null
  return (
    <div className="mt-2 flex flex-col gap-2">
      {folders.map(folder => (
        <DesignCallCard key={folder} projectId={projectId} agentId={agentId} working={working} folder={folder} />
      ))}
    </div>
  )
}

function DesignCallCard({ projectId, agentId, working, folder }: { projectId: string; agentId: string; working: boolean; folder: string }) {
  const host = useModuleHost()
  const { value: read } = usePolled<DesignRead | null | undefined>(
    () => designsClient(host).design(projectId, { folder }),
    undefined,
    working ? 3_000 : null,
    [projectId, folder, working],
    { remember: `designs:card:${projectId}:${folder}` },
  )
  const path = designPath(folder)
  const made = read?.design
  return (
    <a
      href={host.pageHref('designs', path, projectId)}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return
        // Beside the chat, as claude.ai opens a card's canvas; the Designs page a ⌘-click or the tab's own link away.
        event.preventDefault()
        showDesign(projectId, agentId, folder)
        host.openPane(projectId, agentId, 'designs')
      }}
      className="focus-ring group flex max-w-md items-center gap-3 rounded-lg bg-card p-2 font-sans shadow-sm ring-1 ring-hairline hover:ring-hairline-strong"
    >
      {made && read ? (
        <MiniDesign design={made} written={read.written} at={{ projectId, folder }} padding={6} className="h-16 w-24 shrink-0 rounded-md ring-1 ring-hairline" />
      ) : (
        <div className="h-16 w-24 shrink-0 rounded-md bg-muted" />
      )}
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium text-foreground">{made?.title ?? folder}</span>
        <span className="truncate text-xs text-muted-foreground">{read ? (made ? `Design · ${boardsWords(read, working)}` : read.error) : 'Design'}</span>
        <span className="flex items-center text-xs text-primary group-hover:underline">
          Open
          <ChevronRight aria-hidden className="size-3" />
        </span>
      </div>
    </a>
  )
}
