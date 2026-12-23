import { createContext, useEffect, useState } from 'react'
import type * as impl from '../../src/dashboard-rpc/projects.js'
import { isLoopbackHost } from '../../src/loopback-host.js'
import { heardSoFar, rpc, Unreachable } from './rpc.js'

/** How often the liveness probe asks, healthy or not. */
const PROBE_MS = 5000
/** How soon a refused probe is asked again before the page says so. */
const ASK_AGAIN_MS = 1000
/** A probe not answered by then counts as not answered: longer than the longest read that waits for a change (25 s), which the browser may queue the probe behind. */
const LONGER_THAN_A_WAITING_READ_MS = 30_000

// Is the daemon answering (#948)? A dead daemon is otherwise invisible: the live channel's
// transport retries silently without a channel-level verdict until a server answers, and the
// polled reads keep their last value on failure — so every surface just froze, indistinguishable
// from a quiet agent. One cheap read on a fixed cadence turns "unreachable" into a fact the
// shell can say out loud. Recovery needs no action here: the channels reconcile and the polls
// resume on their own once the daemon answers again. The first probe is one cadence after the page
// opened, which asks the daemon plenty on its own then; a tab not shown asks nothing.
export function useDaemonHealth(): Daemon {
  const [daemon, setDaemon] = useState<Daemon>('answering')

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    // The probe in flight, the one whose answer counts: one given up on is aborted, and its answer, late or not, changes nothing.
    let asking: AbortController | undefined
    // A refusal after an answer is asked again before it is said: a busy computer drops a probe now and then.
    let refusedOnce = false
    // How many times OpenAgent had answered the page when the last probe was set: one that answered since needs no probe.
    let heardAtLast = heardSoFar()
    const probe = () => {
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(probe, PROBE_MS)
        return
      }
      // Heard from since the last probe (a read's answer, a piece of a stream): it answers, and asking it again
      // would only cost it a read. A page with nothing on its way probes as before.
      if (!refusedOnce && heardSoFar() > heardAtLast) {
        heardAtLast = heardSoFar()
        setDaemon('answering')
        timer = setTimeout(probe, PROBE_MS)
        return
      }
      const ask = new AbortController()
      asking = ask
      const settle = (answered: Daemon) => {
        if (asking !== ask) return
        asking = undefined
        clearTimeout(timer)
        if (answered === 'answering') refusedOnce = false
        setDaemon(answered)
        heardAtLast = heardSoFar()
        timer = setTimeout(probe, PROBE_MS)
      }
      const refused = (err: unknown) => {
        if (asking !== ask || refusedOnce) return settle(whyRefused(err))
        refusedOnce = true
        asking = undefined
        clearTimeout(timer)
        timer = setTimeout(probe, ASK_AGAIN_MS)
      }
      const heardBefore = heardSoFar()
      // Not answered in time, while OpenAgent answered the page's other calls or streams meanwhile: the probe
      // waited in the browser's own line, which holds six requests to an address at a time, its streams among
      // them (a restart has every tab ask everything again at once). OpenAgent answers; nothing is blocked for it.
      timer = setTimeout(() => {
        settle(heardSoFar() > heardBefore ? 'answering' : isOffline() ? 'offline' : 'silent')
        ask.abort()
      }, LONGER_THAN_A_WAITING_READ_MS)
      rpc<typeof impl.onProjects>('onProjects', { signal: ask.signal })().then(() => settle('answering'), refused)
    }
    timer = setTimeout(probe, PROBE_MS)
    return () => {
      if (timer) clearTimeout(timer)
      const left = asking
      asking = undefined
      left?.abort()
    }
  }, [])

  return daemon
}

/**
 * OpenAgent answers; takes a probe and answers nothing in time (`silent`); has stopped (`stopped`);
 * this device has no network (`offline`); or a probe failed at once, and the page cannot tell which
 * of `stopped` and `offline` it is (`unreachable`).
 */
export type Daemon = 'answering' | 'silent' | 'stopped' | 'offline' | 'unreachable'

/**
 * Why a probe failed at once. The browser throws the same error for an address nothing serves as for
 * a network that is down, and `navigator.onLine` stays true on a Wi-Fi with no internet or with
 * Tailscale disconnected (#3046). So OpenAgent is said to have stopped only where the network is
 * known to be up: a gateway answered in its place, or the page is at this computer's own address.
 */
function whyRefused(err: unknown): Daemon {
  if ((err instanceof Unreachable && err.byGateway) || isLoopbackHost(location.hostname)) return 'stopped'
  return isOffline() ? 'offline' : 'unreachable'
}

/** Whether the browser says this device has no network, on a page that needs one. */
function isOffline(): boolean {
  return !navigator.onLine && !isLoopbackHost(location.hostname)
}

/** How an installed OpenAgent starts again, said the same wherever the page asks for a restart. */
export const INSTALLED_RESTARTS = 'an installed one restarts with the computer or with its installer\u2019s command'

/** OpenAgent is not answering ({@link useDaemonHealth}): what would ask it, Start, Send, Stop, an answer and a run's next step, is off until it does. */
export const DaemonDown = createContext(false)
