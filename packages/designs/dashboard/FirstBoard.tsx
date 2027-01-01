import { FileText, Monitor, Smartphone, Square } from 'lucide-react'
import { CodeWords, useAction } from '@openagt/ui/module'
import { FIRST_BOARDS, type FirstBoard as Kind } from '../src/sizes.js'

// An empty canvas, as claude.ai's canvas says it: "Nothing here yet. Choose a first artboard."
// A blank board of the size picked is added; then the person asks the agent what goes on it.

const ICONS = { desktop: Monitor, phone: Smartphone, square: Square, letter: FileText } as const

export function FirstBoard({ onPick }: { onPick: (kind: Kind) => Promise<{ ok: true } | { ok: false; error: string }> }) {
  const { busy, error, run } = useAction()
  return (
    <div data-canvas-tools data-first-board className="absolute top-1/2 left-1/2 flex w-[min(30rem,calc(100%-2rem))] -translate-x-1/2 -translate-y-1/2 cursor-default flex-col items-center gap-4 text-center">
      <div>
        <p className="text-sm font-medium">Nothing here yet.</p>
        <p className="text-sm text-muted-foreground">Choose the size of the first board, then tell the agent what to put on it.</p>
      </div>
      <div role="group" aria-label="Size of the first board" className="grid w-full grid-cols-4 gap-2 max-sm:grid-cols-2">
        {(Object.keys(FIRST_BOARDS) as Kind[]).map(kind => {
          const Icon = ICONS[kind]
          const size = FIRST_BOARDS[kind]
          return (
            <button
              key={kind}
              type="button"
              disabled={busy}
              onClick={() => void run(() => onPick(kind), 'Could not add the board')}
              className="focus-ring flex flex-col items-center gap-1.5 rounded-lg bg-card px-2 py-3 text-sm shadow-sm ring-1 ring-hairline hover:bg-accent disabled:opacity-60"
            >
              <Icon aria-hidden className="size-5 text-muted-foreground" />
              {size.title}
              <span className="text-xs text-muted-foreground tabular-nums">
                {size.w} × {size.h}
              </span>
            </button>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          <CodeWords text={error} />
        </p>
      )}
    </div>
  )
}
