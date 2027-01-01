import { useEffect } from 'react'
import { ChevronRight } from 'lucide-react'
import { useAskOn, usePolled, useModuleHost } from '@openagt/ui/module'
import type { UiCallProps } from '@openagt/sessions/parts'
import { DESIGN_FILE, firstPage, type DesignRead } from '../src/design.js'
import type { SessionPut } from '../src/puts.js'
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
//
// Which designs a step put is not read off its command: the page holds one line of it, cut short,
// and a put stands anywhere in a long one. The designs' server part says what the session put and
// when (`puts`), one read for all the rows of a chat, and a put is of the step that ran then.

/** The designs the steps put the design.json of while they ran, each once, in the order put; with `boards`, those they put any file of. */
export function designsPut(calls: UiCallProps['calls'], puts: readonly SessionPut[], boards = false): string[] {
  const spans = calls.map(call => [Date.parse(call.at), Date.parse(call.ended)] as const)
  const folders: string[] = []
  for (const put of puts) {
    if ((!boards && put.file !== DESIGN_FILE) || folders.includes(put.folder)) continue
    const at = Date.parse(put.at)
    if (spans.some(([from, to]) => from <= at && at <= to)) folders.push(put.folder)
  }
  return folders
}

/**
 * The designs that opened the Designs tab, by their session and folder: each opens it once in the page's
 * life, so a card drawn again (its turn folded) or the design's next board opens nothing, and a tab
 * the person closed stays closed.
 */
const opened = new Set<string>()

export function DesignCallCards({ projectId, sessionId, working, calls, live, answer }: UiCallProps) {
  const host = useModuleHost()
  // One read for every row of the chat, again every few seconds while the session works, and at once when a step of this row ends.
  const { value: puts, refresh } = usePolled<SessionPut[]>(() => designsClient(host).puts(projectId, { sessionId }), [], working ? 3_000 : null, [projectId, sessionId], { remember: `designs:puts:${projectId}:${sessionId}` })
  useAskOn(calls.length, refresh)
  const folders = designsPut(calls, puts, answer === true)
  // The turn going on put a file of a design: the Designs tab opens beside the chat, once for each design.
  const opens = live ? designsPut(calls, puts, true).map(folder => `${sessionId}:${folder}`).filter(key => !opened.has(key)).join('\n') : ''
  useEffect(() => {
    if (opens === '') return
    const keys = opens.split('\n')
    for (const key of keys) opened.add(key)
    showDesign(projectId, sessionId, keys.at(-1)!.slice(sessionId.length + 1))
    host.openPane(projectId, sessionId, 'designs')
  }, [opens, host, projectId, sessionId])
  if (folders.length === 0) return null
  return (
    <div className="mt-2 flex flex-col gap-2">
      {folders.map(folder => (
        <DesignCallCard key={folder} projectId={projectId} sessionId={sessionId} working={working} folder={folder} />
      ))}
    </div>
  )
}

function DesignCallCard({ projectId, sessionId, working, folder }: { projectId: string; sessionId: string; working: boolean; folder: string }) {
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
        showDesign(projectId, sessionId, folder)
        host.openPane(projectId, sessionId, 'designs')
      }}
      className="focus-ring group flex max-w-md items-center gap-3 rounded-lg bg-card p-2 font-sans shadow-sm ring-1 ring-hairline hover:ring-hairline-strong"
    >
      {made && read ? (
        <MiniDesign design={firstPage(made)} written={read.written} at={{ projectId, folder }} padding={6} className="h-16 w-24 shrink-0 rounded-md ring-1 ring-hairline" />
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
