import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, X } from 'lucide-react'

// The canvas's word of the boards that came while it is open and stand out of the view, as
// claude.ai's canvas says it: "→ 1 new", its arrow the way to them. A press goes to them; ✕ lets
// them be.

/** How a pill at the canvas's top looks: this one, and "More comments". */
export const PILL = 'flex items-center rounded-full bg-card text-xs shadow-md ring-1 ring-hairline'

const ARROWS = { left: ArrowLeft, right: ArrowRight, up: ArrowUp, down: ArrowDown } as const

export function NewBoardsPill({ count, way, onGo, onDismiss }: { /** How many boards came and are out of the view. */ count: number; /** Which way they are. */ way: keyof typeof ARROWS; onGo: () => void; onDismiss: () => void }) {
  const Arrow = ARROWS[way]
  return (
    <span data-new-boards role="status" className={PILL}>
      <button type="button" aria-label={count === 1 ? '1 new board: go to it' : `${count} new boards: go to them`} onClick={onGo} className="focus-ring flex items-center gap-1.5 rounded-l-full py-1 pr-1.5 pl-3 hover:bg-accent">
        <Arrow aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="tabular-nums">{count} new</span>
      </button>
      <button type="button" aria-label="Dismiss" onClick={onDismiss} className="focus-ring flex items-center rounded-r-full py-1 pr-2 pl-1 text-muted-foreground hover:bg-accent hover:text-foreground">
        <X aria-hidden className="size-3.5" />
      </button>
    </span>
  )
}
