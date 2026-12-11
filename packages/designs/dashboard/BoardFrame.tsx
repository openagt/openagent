import { Loader2 } from 'lucide-react'
import { cn, useModuleHost } from '@openagt/ui/module'
import type { Board } from '../src/design.js'
import { useBoardHtml, type BoardAt } from './lib/client.js'

/**
 * One board's HTML, drawn at its own size in a sandboxed frame: an agent wrote it, so it runs as a
 * page of no origin (`allow-scripts` alone, never `allow-same-origin`), and reaches neither the
 * dashboard nor its cookies. A board not written yet is its place, saying so, or that it is being
 * written.
 */
export function BoardFrame({ board, at, writing = false, className }: { board: Board; at: BoardAt; /** Its session is writing it now. */ writing?: boolean; className?: string }) {
  const host = useModuleHost()
  const html = useBoardHtml(host, at)
  const style = { width: board.w, height: board.h }
  if (html === undefined || html === null)
    return (
      <div style={style} className={cn('flex items-center justify-center bg-card text-muted-foreground', className)}>
        {at.stamp === undefined && (
          <span className="flex items-center gap-2" style={{ fontSize: Math.max(14, board.w / 40) }}>
            {writing && <Loader2 aria-hidden className="animate-spin" style={{ width: '1em', height: '1em' }} />}
            {writing ? 'Writing…' : 'Not written yet'}
          </span>
        )}
      </div>
    )
  return <iframe title={board.title} sandbox="allow-scripts" srcDoc={html} loading="lazy" style={style} className={cn('block border-0 bg-white', className)} />
}
