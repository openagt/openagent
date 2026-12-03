import { RefreshCw } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { Button } from './ui/button.js'

/**
 * The line a page shows when OpenAgent was updated under it and a reload would lose something (what
 * is typed, a dialog open): its code is the old build's, so it says so, with the Reload press
 * (`lib/build-watch.ts`). One line high, as the daemon's banner (`--top-banner`).
 */
export function OutdatedPage({ pinned, reload = () => location.reload() }: { pinned: boolean; reload?: () => void }) {
  return (
    <div role="status" className={cn('h-(--top-banner) shrink-0 bg-background', pinned && 'sticky top-0 z-30')}>
      <div className="flex h-full items-center gap-2 bg-info/10 px-4 text-sm">
        <RefreshCw className="size-4 shrink-0 text-info" aria-hidden />
        <span className="min-w-0 truncate">
          OpenAgent was updated: reload this page to use the new version.
        </span>
        <Button variant="link" size="sm" className="shrink-0" onClick={reload}>
          Reload
        </Button>
      </div>
    </div>
  )
}
