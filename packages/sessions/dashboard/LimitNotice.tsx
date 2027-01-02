import { useEffect, useState } from 'react'
import { Hourglass } from 'lucide-react'
import { limitWindowWords } from '../src/browser.js'
import { CodeWords, Button, formatResetMoment, usePolled } from '@openagt/ui/module'
import type { UiChatPartProps } from '@openagt/sessions/parts'
import { projectSessions } from './parts/server.js'

// The strip above the chat of a session its agent provider's usage limit stopped: which limit, when
// it resets, and one press that has the session go on from where it stopped, once it can — at the
// reset, or at once on another account of the computer's with room. Before it, the session read
// "claude-code exited (1)" and nothing else, and sat there until the person thought to write
// "the limit has reset, continue" (sessions' `limit-stop.ts`).

/** How often the strip reads again while it shows: an account freeing up, or one added, is room. */
const EVERY_MS = 60_000

/** How often the clock it says the reset against moves on: the press is offered the minute the limit resets. */
const TICK_MS = 15_000

/** How long until `until`, in a few words. */
function inWords(until: number, now: number): string {
  const minutes = Math.ceil((until - now) / 60_000)
  if (minutes < 60) return `${Math.max(minutes, 1)} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours >= 48) return `${Math.round(hours / 24)} days`
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/** The strip, on a session that has ended; nothing on one at work. */
export function LimitNotice({ ended, projectId, sessionId }: Pick<UiChatPartProps, 'ended' | 'projectId' | 'sessionId'>) {
  return ended ? <Stopped projectId={projectId} sessionId={sessionId} /> : null
}

function Stopped({ projectId, sessionId }: Pick<UiChatPartProps, 'projectId' | 'sessionId'>) {
  const { value: stop, reload } = usePolled(() => projectSessions.limitStop(projectId, { sessionId }).catch(() => null), null, EVERY_MS, [projectId, sessionId])
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const [going, setGoing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!stop) return null

  const agent = stop.agent ?? 'The agent provider'
  const limit = `${agent}'s ${limitWindowWords(stop.window)} usage limit`
  const reset = stop.resetsAt <= now
  const said = reset
    ? `Stopped at ${limit}. The limit has reset, so you can continue the session.`
    : `Stopped at ${limit}. It resets ${formatResetMoment(stop.resetsAt)}, in ${inWords(stop.resetsAt, now)}. ${stop.roomOn !== undefined ? `${stop.roomOn} has usage left, so you can continue now.` : 'You can continue the session then.'}`
  const press = reset ? 'Continue' : stop.roomOn !== undefined ? `Continue on ${stop.roomOn}` : undefined

  const goOn = async () => {
    setGoing(true)
    setError(null)
    const result = await projectSessions.goOn(projectId, { sessionId }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    setGoing(false)
    if (!result.ok) setError(result.error)
    else reload()
  }

  return (
    // The banners' strip: a tinted fill with no edge, its press at the right.
    <div role="status" className="flex flex-wrap items-center gap-2 bg-muted px-4 py-2 text-sm text-muted-foreground">
      <Hourglass className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        {said}
        {error && <span role="alert" className="block text-danger"><CodeWords text={error} /></span>}
      </span>
      {press && (
        <Button size="sm" disabled={going} onClick={() => void goOn()}>
          {going ? 'Continuing…' : press}
        </Button>
      )}
    </div>
  )
}
