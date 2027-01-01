import { StateCell } from '@openagt/ui/module'
import { sessionCell } from './session-words.js'

/**
 * A session's state as its mark: the one drawing of it, the look's hexagon in the state of work the session
 * is in, 14 square unless `className` sizes it. Given a `label`, the mark carries the word for a
 * reader who cannot see it.
 */
export function SessionMark({ status, label, className }: { status: string; label?: string | undefined; className?: string | undefined }) {
  const cell = <StateCell state={sessionCell(status)} className={className} />
  return label !== undefined ? (
    <span role="img" aria-label={label} data-state={sessionCell(status)} className="inline-flex shrink-0">
      {cell}
    </span>
  ) : (
    cell
  )
}
