import { createPortal } from 'react-dom'
import { Square } from 'lucide-react'
import { OWN } from './capture.js'
import { clock, RECORD_MAX_S } from './record.js'

// What stays over the page while a video is recorded: how long it has run, and Stop. Small, at the
// foot beside the rail, where the report's panel was: the page under it is what is recorded, and
// the person goes on using it. In its last ten seconds it counts down what is left.

/** How many seconds before the longest length the bar counts down. */
const LAST_S = 10

export function RecordBar({ seconds, onStop }: { seconds: number; onStop: () => void }) {
  const left = RECORD_MAX_S - seconds
  return createPortal(
    <div {...{ [OWN]: '' }} role="status" aria-label="Recording" className="report-bug-bar report-bug-recording fixed bottom-3 left-18 flex items-center gap-2 rounded-lg py-1.5 pr-1.5 pl-3 text-sm">
      <span aria-hidden className="report-bug-recording-dot size-2 rounded-full" />
      <span className="font-medium tabular-nums">{left <= LAST_S ? `${clock(Math.max(left, 0))} left` : clock(seconds)}</span>
      <button type="button" className="report-bug-bar-go focus-ring flex h-7 items-center gap-1.5 rounded-md px-2 text-sm font-medium" onClick={onStop}>
        <Square className="size-3 fill-current" aria-hidden />
        Stop
      </button>
    </div>,
    document.body,
  )
}
