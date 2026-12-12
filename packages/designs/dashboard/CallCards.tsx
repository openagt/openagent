import { ChevronRight } from 'lucide-react'
import { usePolled, useModuleHost, type UiCallProps } from '@openagt/ui/module'
import { DESIGN_FILE, putsIn, type DesignRead } from '../src/design.js'
import { MiniDesign } from './MiniDesign.js'
import { designsClient } from './lib/client.js'
import { designPath } from './lib/route.js'
import { boardsWords } from './lib/words.js'

// A design's card in a session's chat, under the step that put its design.json: its boards drawn
// small, its title, how far it is written ("3 of 4 boards · writing D"), and Open in Designs. Read
// again every few seconds while the session works, so the card fills in with its boards. The
// pictures `designs look` draws are the agent's to look at: the chat leaves them out.

/** The designs a row of steps put the design.json of, each once, in the order put. */
export function designsPut(calls: UiCallProps['calls']): string[] {
  const folders: string[] = []
  for (const call of calls) {
    if (call.failed) continue
    for (const put of putsIn(call.command)) if (put.file === DESIGN_FILE && !folders.includes(put.folder)) folders.push(put.folder)
  }
  return folders
}

/** Whether an image file is a picture `designs look` drew for the agent to look at (`designs-look-<folder>-…/<board>.png`): the chat does not show it. */
export const isLookPicture = (path: string): boolean => /(?:^|\/)designs-look-\d{4}-\d{2}-\d{2}_[^/]+\/[^/]+\.png$/.test(path)

export function DesignCallCards({ projectId, working, calls }: UiCallProps) {
  const folders = designsPut(calls)
  if (folders.length === 0) return null
  return (
    <div className="mt-2 flex flex-col gap-2">
      {folders.map(folder => (
        <DesignCallCard key={folder} projectId={projectId} working={working} folder={folder} />
      ))}
    </div>
  )
}

function DesignCallCard({ projectId, working, folder }: { projectId: string; working: boolean; folder: string }) {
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
        event.preventDefault()
        host.openPage('designs', path, projectId)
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
          Open in Designs
          <ChevronRight aria-hidden className="size-3" />
        </span>
      </div>
    </a>
  )
}
